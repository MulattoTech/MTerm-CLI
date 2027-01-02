function Protect-SelectedProfile($rec) {
 $canonical=[System.IO.Path]::GetFullPath((Join-Path $root ('profiles\'+$rec.id)))
 $supplied=[System.IO.Path]::GetFullPath($rec.profile)
 if(-not [string]::Equals($canonical,$supplied,[System.StringComparison]::OrdinalIgnoreCase)){
  throw 'Profile path mismatch; no credentials changed.'
 }
 if($rec.id -notmatch '^[a-z][a-z0-9-]{1,31}$'){throw 'Invalid profile identifier'}
 $pidPath=Join-Path $root ('runtime\'+$rec.id+'.pid')
 $pairPidPath=Join-Path $root ('runtime\'+$rec.id+'.pair.pid')
 if((Test-Path -LiteralPath $pidPath) -or (Test-Path -LiteralPath $pairPidPath)){throw 'A managed or pairing process may still be running. Close it and verify the PID file before unpairing.'}
 foreach($dir in @($rec.profile,(Join-Path $rec.profile '.desktop-commander-device'))){
  if(Test-Path -LiteralPath $dir){
   $directory=Get-Item -LiteralPath $dir -Force
   if(($directory.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0){throw 'Refusing to modify credentials through a linked profile directory.'}
  }
 }
 $config=Join-Path $rec.profile '.desktop-commander-device\device.json'
 if(-not(Test-Path -LiteralPath $config)){return $false}
 $escaped=[System.Management.Automation.WildcardPattern]::Escape($rec.profile)
 # Do not modify the source user's standard profile, even if the config was replaced by a link.
 $item=Get-Item -LiteralPath $config -Force
 if(($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0){throw 'Refusing to unlink a redirected credential file.'}
 return $true
}
function Unpair-Selected($rec) {
 if(Is-ManagedRunning $rec){throw 'Managed device is running. Stop it first.'}
 if(-not(Protect-SelectedProfile $rec)){return 'Already unpaired; no credential file found.'}
 $profile=$rec.profile
 $oldProfile=$env:USERPROFILE
 $oldHome=$env:HOME
 try {
  $env:USERPROFILE=$profile
  $env:HOME=$profile
  $output=& $node $entry remote --logout 2>&1 | Out-String
  if($LASTEXITCODE -ne 0){throw "Logout failed: $output"}
  if(Test-Path (Join-Path $profile '.desktop-commander-device\device.json')){throw 'Logout did not remove credential file.'}
  return 'Local credentials cleared. Revoke the mistakenly created device in the Remote Desktop Commander account dashboard if needed.'
 } finally {
  $env:USERPROFILE=$oldProfile
  $env:HOME=$oldHome
 }
}
