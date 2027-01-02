# SPDX-License-Identifier: MIT
# AI-Change: 2026-11-16-chat-continuity-native-process-observer (OpenAI / GPT-6; self-reported)
# Read-only explicit-PID observer; never called by native messaging or recording.
param(
  [Parameter(Mandatory = $true)][ValidateRange(1, 2147483647)][int]$TargetProcessId
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Windows only.' }
$definition = @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class MTermReadOnlyProcess {
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern IntPtr OpenProcess(uint access, bool inherit, uint processId);
  [DllImport("kernel32.dll", SetLastError=true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  public static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern uint GetProcessId(IntPtr handle);
  [DllImport("kernel32.dll", SetLastError=true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  public static extern bool GetProcessTimes(IntPtr handle, out long creation, out long exit, out long kernel, out long user);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  public static extern bool QueryFullProcessImageName(IntPtr handle, uint flags, StringBuilder name, ref uint length);
}
'@
Add-Type -TypeDefinition $definition -ErrorAction Stop
$handle = [MTermReadOnlyProcess]::OpenProcess(0x1000, $false, [uint32]$TargetProcessId)
if ($handle -eq [IntPtr]::Zero) { throw 'Unable to open process for limited query.' }
try {
  $id1 = [MTermReadOnlyProcess]::GetProcessId($handle)
  [long]$created1 = 0; [long]$exit = 0; [long]$kernel = 0; [long]$user = 0
  if (-not [MTermReadOnlyProcess]::GetProcessTimes($handle, [ref]$created1, [ref]$exit, [ref]$kernel, [ref]$user)) { throw 'Unable to query creation time.' }
  $pathBuffer = [System.Text.StringBuilder]::new(32768)
  [uint32]$length = [uint32]$pathBuffer.Capacity
  if (-not [MTermReadOnlyProcess]::QueryFullProcessImageName($handle, 0, $pathBuffer, [ref]$length)) { throw 'Unable to query process image.' }
  # CIM parent PID is a snapshot hint, not an authenticated process lineage.
  $cim = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $TargetProcessId" -ErrorAction Stop
  if ($null -eq $cim -or @($cim).Count -ne 1 -or [int]$cim.ProcessId -ne $TargetProcessId) { throw 'Process parent snapshot unavailable.' }
  $parentPid = [int64]$cim.ParentProcessId
  if ($parentPid -le 0 -or $parentPid -gt [int]::MaxValue) { throw 'Invalid process parent snapshot.' }
  $parentHandle = [MTermReadOnlyProcess]::OpenProcess(0x1000, $false, [uint32]$parentPid)
  if ($parentHandle -eq [IntPtr]::Zero) { throw 'Unable to open parent process for limited query.' }
  try {
    $parentId1 = [MTermReadOnlyProcess]::GetProcessId($parentHandle)
    [long]$parentCreated1 = 0; [long]$parentExit = 0; [long]$parentKernel = 0; [long]$parentUser = 0
    if (-not [MTermReadOnlyProcess]::GetProcessTimes($parentHandle, [ref]$parentCreated1, [ref]$parentExit, [ref]$parentKernel, [ref]$parentUser)) { throw 'Unable to query parent creation time.' }
    $parentPathBuffer = [System.Text.StringBuilder]::new(32768)
    [uint32]$parentPathLength = [uint32]$parentPathBuffer.Capacity
    if (-not [MTermReadOnlyProcess]::QueryFullProcessImageName($parentHandle, 0, $parentPathBuffer, [ref]$parentPathLength)) { throw 'Unable to query parent process image.' }
    [long]$parentCreated2 = 0
    $parentId2 = [MTermReadOnlyProcess]::GetProcessId($parentHandle)
    if (-not [MTermReadOnlyProcess]::GetProcessTimes($parentHandle, [ref]$parentCreated2, [ref]$parentExit, [ref]$parentKernel, [ref]$parentUser)) { throw 'Unable to requery parent creation time.' }
    if ($parentId1 -eq 0 -or $parentId1 -ne $parentId2 -or $parentId1 -ne $parentPid -or $parentCreated1 -le 0 -or $parentCreated1 -ne $parentCreated2 -or $parentCreated1 -gt $created1) { throw 'Parent process instance inconsistent.' }
  }
  finally {
    [void][MTermReadOnlyProcess]::CloseHandle($parentHandle)
  }
  $id2 = [MTermReadOnlyProcess]::GetProcessId($handle)
  [long]$created2 = 0
  if (-not [MTermReadOnlyProcess]::GetProcessTimes($handle, [ref]$created2, [ref]$exit, [ref]$kernel, [ref]$user)) { throw 'Unable to requery creation time.' }
  if ($id1 -eq 0 -or $id1 -ne $id2 -or $id1 -ne $TargetProcessId -or $created1 -le 0 -or $created1 -ne $created2) {
    throw 'Process instance changed.'
  }
  [pscustomobject]@{
    pid = [int]$id1
    creationFiletime = $created1.ToString([Globalization.CultureInfo]::InvariantCulture)
    parentPid = [int]$parentPid
    parentCreationFiletime = $parentCreated1.ToString([Globalization.CultureInfo]::InvariantCulture)
    parentImagePath = $parentPathBuffer.ToString()
    parentHandleObserved = $true
    parentageAuthenticated = $false
    imagePath = $pathBuffer.ToString()
    source = 'win32-held-handle'
    recordingAuthorized = $false
    aclMutationAuthorized = $false
  } | ConvertTo-Json -Compress -Depth 2
}
finally {
  [void][MTermReadOnlyProcess]::CloseHandle($handle)
}
