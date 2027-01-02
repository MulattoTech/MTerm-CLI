# SPDX-License-Identifier: MIT
# AI-Change: 2026-11-16-chat-continuity-nt-relative-open; 2026-11-16-chat-continuity-held-child-attributes (OpenAI / GPT-6; self-reported)
# Experimental read-only native interop, not a production security boundary.
param(
    [Parameter(Mandatory = $true)][string]$ParentDirectory,
    [Parameter(Mandatory = $true)][AllowEmptyString()][string]$ChildName
)
$denial = @{ relativeOpenVerified = $false; reason = 'unavailable'; authorizesMutation = $false }
function Deny { $denial | ConvertTo-Json -Compress; exit 0 }

if (-not [IO.Path]::IsPathFullyQualified($ParentDirectory)) { Deny }
if ($ChildName -notmatch '^[^\\/:*?"<>|.][^\\/:*?"<>|]*$' -or $ChildName -in @('.', '..') -or $ChildName.EndsWith('.')) { Deny }
try {
    $cursor = [IO.Path]::GetFullPath($ParentDirectory)
    for ($depth = 0; $depth -lt 256; $depth++) {
        $component = Get-Item -LiteralPath $cursor -Force -ErrorAction Stop
        if (-not ($component -is [IO.DirectoryInfo])) { Deny }
        if (($component.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { Deny }
        $parent = [IO.Directory]::GetParent($cursor)
        if ($null -eq $parent) { break }
        $cursor = $parent.FullName
    }
    if ($depth -ge 256) { Deny }
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
[StructLayout(LayoutKind.Sequential)]
public struct MTermRelativeUnicode {
    public ushort Length;
    public ushort MaximumLength;
    public IntPtr Buffer;
}
[StructLayout(LayoutKind.Sequential)]
public struct MTermRelativeObject {
    public int Length;
    public IntPtr RootDirectory;
    public IntPtr ObjectName;
    public uint Attributes;
    public IntPtr SecurityDescriptor;
    public IntPtr SecurityQualityOfService;
}
[StructLayout(LayoutKind.Sequential)]
public struct MTermRelativeIo {
    public IntPtr Status;
    public IntPtr Information;
}
[StructLayout(LayoutKind.Sequential)]
public struct MTermRelativeAttributeTag {
    public uint FileAttributes;
    public uint ReparseTag;
}
[StructLayout(LayoutKind.Sequential)]
public struct MTermRelativeId {
    public ulong VolumeSerialNumber;
    [MarshalAs(UnmanagedType.ByValArray, SizeConst = 16)]
    public byte[] FileId;
}
public static class MTermRelativeNative {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "CreateFileW")]
    public static extern SafeFileHandle OpenParent(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
    [DllImport("ntdll.dll", EntryPoint = "NtCreateFile")]
    public static extern int OpenChild(out SafeFileHandle handle, uint access, ref MTermRelativeObject attributes,
        out MTermRelativeIo status, IntPtr allocation, uint fileAttributes, uint share, uint disposition,
        uint options, IntPtr ea, uint eaLength);
    [DllImport("kernel32.dll", SetLastError = true, EntryPoint = "GetFileInformationByHandleEx")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool Info(SafeFileHandle handle, int infoClass, out MTermRelativeId info, uint size);
    [DllImport("kernel32.dll", SetLastError = true, EntryPoint = "GetFileInformationByHandleEx")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool AttributeInfo(SafeFileHandle handle, int infoClass, out MTermRelativeAttributeTag info, uint size);
}
'@ -ErrorAction Stop

    # ABI guard for this x64-only experimental interop contract.
    if ([IntPtr]::Size -ne 8) { Deny }
    if ([Runtime.InteropServices.Marshal]::SizeOf([type][MTermRelativeUnicode]) -ne 16) { Deny }
    if ([Runtime.InteropServices.Marshal]::SizeOf([type][MTermRelativeObject]) -ne 48) { Deny }
    if ([Runtime.InteropServices.Marshal]::SizeOf([type][MTermRelativeIo]) -ne 16) { Deny }
    if ([Runtime.InteropServices.Marshal]::SizeOf([type][MTermRelativeId]) -ne 24) { Deny }
    if ([Runtime.InteropServices.Marshal]::SizeOf([type][MTermRelativeAttributeTag]) -ne 8) { Deny }

    $parentHandle = [MTermRelativeNative]::OpenParent($ParentDirectory, 0, 7, [IntPtr]::Zero, 3, 0x02200000, [IntPtr]::Zero)
    if ($null -eq $parentHandle -or $parentHandle.IsInvalid) {
        if ($null -ne $parentHandle) { $parentHandle.Dispose() }
        Deny
    }
    try {
        $nameBuffer = [Runtime.InteropServices.Marshal]::StringToHGlobalUni($ChildName)
        $namePointer = [IntPtr]::Zero
        try {
            $unicode = [MTermRelativeUnicode]::new()
            $unicode.Length = [uint16]($ChildName.Length * 2)
            $unicode.MaximumLength = [uint16](($ChildName.Length + 1) * 2)
            $unicode.Buffer = $nameBuffer
            $namePointer = [Runtime.InteropServices.Marshal]::AllocHGlobal([Runtime.InteropServices.Marshal]::SizeOf([type][MTermRelativeUnicode]))
            [Runtime.InteropServices.Marshal]::StructureToPtr($unicode, $namePointer, $false)
            $attrs = [MTermRelativeObject]::new()
            $attrs.Length = [Runtime.InteropServices.Marshal]::SizeOf([type][MTermRelativeObject])
            $attrs.RootDirectory = $parentHandle.DangerousGetHandle()
            $attrs.ObjectName = $namePointer
            $attrs.Attributes = 0x40 # OBJ_CASE_INSENSITIVE
            $io = [MTermRelativeIo]::new()
            $childHandle = $null
            # FILE_READ_ATTRIBUTES, FILE_OPEN, FILE_DIRECTORY_FILE | FILE_OPEN_REPARSE_POINT
            $status = [MTermRelativeNative]::OpenChild([ref]$childHandle, 0x80, [ref]$attrs,
                [ref]$io, [IntPtr]::Zero, 0, 7, 1, 0x200001, [IntPtr]::Zero, 0)
            if ($status -ne 0 -or $null -eq $childHandle -or $childHandle.IsInvalid) {
                if ($null -ne $childHandle) { $childHandle.Dispose() }
                Deny
            }
            try {
                # Inspect the held child object, not a second pathname lookup.
                $attributeInfo = [MTermRelativeAttributeTag]::new()
                if (-not [MTermRelativeNative]::AttributeInfo($childHandle, 9, [ref]$attributeInfo, 8)) { Deny }
                if (($attributeInfo.FileAttributes -band 0x10) -eq 0) { Deny } # DIRECTORY
                if (($attributeInfo.FileAttributes -band 0x400) -ne 0) { Deny } # REPARSE_POINT
                $info = [MTermRelativeId]::new()
                $size = [uint32][Runtime.InteropServices.Marshal]::SizeOf([type][MTermRelativeId])
                if (-not [MTermRelativeNative]::Info($childHandle, 18, [ref]$info, $size)) { Deny }
                if ($null -eq $info.FileId -or $info.FileId.Length -ne 16) { Deny }
                $bytes = [byte[]]::new(24)
                [Array]::Copy([BitConverter]::GetBytes($info.VolumeSerialNumber), 0, $bytes, 0, 8)
                [Array]::Copy($info.FileId, 0, $bytes, 8, 16)
                $fingerprint = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
                @{ relativeOpenVerified = $true; fingerprint = $fingerprint; authorizesMutation = $false } | ConvertTo-Json -Compress
            } finally {
                $childHandle.Dispose()
            }
        } finally {
            if ($namePointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::FreeHGlobal($namePointer) }
            if ($nameBuffer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::FreeHGlobal($nameBuffer) }
        }
    } finally {
        $parentHandle.Dispose()
    }
} catch {
    Deny
}
