# SPDX-License-Identifier: MIT
# AI-Change: 2026-11-16-chat-continuity-win32-file-id; 2026-11-16-chat-continuity-reparse-denial (OpenAI / GPT-6; self-reported)
# Read-only diagnostic. Never use this output to authorize mutation.
param([Parameter(Mandatory = $true)][string]$DirectoryPath)

$denied = @{ verified = $false; reason = 'unavailable'; authorizesMutation = $false }
function Deny { $denied | ConvertTo-Json -Compress; exit 0 }

if (-not [System.IO.Path]::IsPathFullyQualified($DirectoryPath)) { Deny }
try {
    # Reject any observed reparse component, not just the leaf. This is a
    # pre-open diagnostic filter, not an atomic pathname security boundary.
    $cursor = [System.IO.Path]::GetFullPath($DirectoryPath)
    for ($depth = 0; $depth -lt 256; $depth++) {
        $component = Get-Item -LiteralPath $cursor -Force -ErrorAction Stop
        if (($component.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { Deny }
        $parent = [System.IO.Directory]::GetParent($cursor)
        if ($null -eq $parent) { break }
        $cursor = $parent.FullName
    }
    if ($depth -ge 256) { Deny }
    $entry = Get-Item -LiteralPath $DirectoryPath -Force -ErrorAction Stop
    if (-not ($entry -is [System.IO.DirectoryInfo])) { Deny }
    if (($entry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { Deny }

    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
[StructLayout(LayoutKind.Sequential)]
public struct MTermFileIdInfo {
    public ulong VolumeSerialNumber;
    [MarshalAs(UnmanagedType.ByValArray, SizeConst = 16)]
    public byte[] FileId;
}
public static class MTermReadOnlyFileId {
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "CreateFileW")]
    public static extern SafeFileHandle Open(string fileName, uint access, uint share, IntPtr securityAttributes, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true, EntryPoint = "GetFileInformationByHandleEx")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static extern bool Info(SafeFileHandle file, int infoClass, out MTermFileIdInfo info, uint size);
}
'@ -ErrorAction Stop

    # Read no content and request no write access. OPEN_EXISTING; directory and reparse flags.
    $handle = [MTermReadOnlyFileId]::Open($entry.FullName, 0, 7, [IntPtr]::Zero, 3, 0x02200000, [IntPtr]::Zero)
    if ($null -eq $handle -or $handle.IsInvalid) {
        if ($null -ne $handle) { $handle.Dispose() }
        Deny
    }
    try {
        $info = [MTermFileIdInfo]::new()
        $size = [uint32][Runtime.InteropServices.Marshal]::SizeOf([type][MTermFileIdInfo])
        if (-not [MTermReadOnlyFileId]::Info($handle, 18, [ref]$info, $size)) { Deny }
        if ($null -eq $info.FileId -or $info.FileId.Length -ne 16) { Deny }
        $bytes = [byte[]]::new(24)
        [Array]::Copy([BitConverter]::GetBytes($info.VolumeSerialNumber), 0, $bytes, 0, 8)
        [Array]::Copy($info.FileId, 0, $bytes, 8, 16)
        $fingerprint = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
        @{ verified = $true; fingerprint = $fingerprint; authorizesMutation = $false } | ConvertTo-Json -Compress
    } finally {
        $handle.Dispose()
    }
} catch {
    Deny
}
