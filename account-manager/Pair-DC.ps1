#requires -Version 7.0
param([Parameter(Mandatory=$true)][ValidatePattern('^[a-z][a-z0-9-]{1,31}$')][string]$Id)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSCommandPath
$state=Join-Path $root 'accounts.json'
$node='C:\Program Files\nodejs\node.exe'
$wrapper=Join-Path $root 'pair-isolated.mjs'
$data=Get-Content -LiteralPath $state -Raw | ConvertFrom-Json
$match=@($data.accounts|Where-Object {$_.id -ceq $Id})
if($match.Count -ne 1){throw "Unknown account identifier: $Id"}
$account=$match[0]
$profile=Join-Path $root ('profiles\'+$Id)
if(-not [string]::Equals([IO.Path]::GetFullPath($profile),[IO.Path]::GetFullPath($account.profile),[StringComparison]::OrdinalIgnoreCase)){throw 'Profile path mismatch'}
foreach($p in @($profile,(Join-Path $profile '.desktop-commander-device'))){
 if(Test-Path -LiteralPath $p){
  $item=Get-Item -LiteralPath $p -Force
  if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw "Linked profile directory refused: $p"}
 }
}
$runPid=Join-Path $root ('runtime\'+$Id+'.pid')
$pairPid=Join-Path $root ('runtime\'+$Id+'.pair.pid')
if(Test-Path -LiteralPath $runPid){throw 'Managed process PID file present: inspect before pairing'}
if(Test-Path -LiteralPath $pairPid){throw 'Pairing PID file present: another pairing may be active'}
if(Test-Path -LiteralPath (Join-Path $profile '.desktop-commander-device\device.json')){throw 'Profile already paired. Use Unpair / reset first.'}
if(-not(Test-Path $wrapper) -or -not(Test-Path $node)){throw 'Pairing runtime unavailable'}
Set-Content -LiteralPath $pairPid -Value $PID -Encoding ascii -NoNewline
$oldProfile=$env:USERPROFILE
$oldHome=$env:HOME
try {
 $env:USERPROFILE=$profile
 $env:HOME=$profile
 Write-Host ''
 Write-Host "Pairing managed profile: $($account.id)" -ForegroundColor Cyan
 Write-Host "Expected account: $($account.email)" -ForegroundColor Cyan
 Write-Host 'The verification page will open in a SEPARATE Edge InPrivate browser profile.' -ForegroundColor Yellow
 Write-Host 'Verify the account email before authorizing. The local expected email is not enforced by Desktop Commander.' -ForegroundColor Yellow
 Write-Host 'Close this terminal after pairing before starting this account from the manager.' -ForegroundColor Yellow
 Write-Host ''
 & $node $wrapper
 if($LASTEXITCODE -and $LASTEXITCODE -ne 0){Write-Warning "Desktop Commander pairing returned code $LASTEXITCODE"}
} finally {
 $env:USERPROFILE=$oldProfile
 $env:HOME=$oldHome
 if(Test-Path -LiteralPath $pairPid){Remove-Item -LiteralPath $pairPid -Force}
}
