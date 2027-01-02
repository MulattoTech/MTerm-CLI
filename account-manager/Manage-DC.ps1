param(
  [ValidateSet('Status','Add','Start','Stop','Restart','Select','Recommend','Logs','Help')]
  [string]$Action='Status',
  [string]$Id,
  [string]$Email,
  [int]$Weight=1,
  [string]$Policy='least-recently-selected'
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $MyInvocation.MyCommand.Path
$state=Join-Path $root 'accounts.json'
$runtime=Join-Path $root 'runtime'
$homeRoot=Join-Path $root 'profiles'
$entry=(Join-Path $PSScriptRoot 'vendor\dc-0.3.9\node_modules\@wonderwhy-er\desktop-commander\dist\index.js')
$node='C:\Program Files\nodejs\node.exe'
foreach($dir in @($runtime,$homeRoot)){[void](New-Item -ItemType Directory -Force -Path $dir)}
function Read-State {
 if(Test-Path $state){$raw=Get-Content -Raw $state | ConvertFrom-Json; return $raw}
 return [pscustomobject]@{schema=1; accounts=@()}
}
function Save-State($data){
 $tmp="$state.tmp"; $data | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $tmp -Encoding utf8
 Move-Item -LiteralPath $tmp -Destination $state -Force
}
function Get-Record($data,$name) {
 $found=@($data.accounts | Where-Object { $_.id -eq $name })
 if($found.Count -ne 1){throw "Unknown or ambiguous account id: $name"}
 return $found[0]
}
function Get-Owned($record) {
 $pidFile=Join-Path $runtime "$($record.id).pid"
 if(-not(Test-Path $pidFile)){return $null}
 $pnum=[int](Get-Content $pidFile -Raw)
 $proc=Get-CimInstance Win32_Process -Filter "ProcessId=$pnum" -ErrorAction SilentlyContinue
 if(-not $proc){return $null}
 $expected=(Join-Path $record.profile '.desktop-commander-device')
 # Only operate on the PID if exact executable and command-line path match. The home is in process environment, not commandline.
 if($proc.ExecutablePath -ne $node -or $proc.CommandLine -notlike "*$entry*remote*"){return $null}
 return $proc
}
function Credentials-Present($record) {
 Test-Path (Join-Path $record.profile '.desktop-commander-device\device.json')
}
function Show-Status($data) {
 $rows=@(foreach($r in $data.accounts){
  $proc=Get-Owned $r
  [pscustomobject]@{
   Id=$r.id; Email=$r.email; Managed=if($proc){'Running'}else{'Stopped'}
   Paired=if(Credentials-Present $r){'Stored'}else{'Needs pairing'}
   PID=if($proc){$proc.ProcessId}else{''}; Weight=$r.weight
   Active=$r.enabled; LastSelected=$r.lastSelected
  }
 })
 if($rows.Count){$rows | Format-Table -AutoSize | Out-String | Write-Output}
 else{Write-Output 'No managed profiles configured. Existing standalone Desktop Commander remains untouched.'}
 Write-Output "Note: Running means process verified, NOT remote service online. Real quota/usage telemetry is unavailable."
}
$data=Read-State
switch($Action) {
 'Help' { Write-Output @'
Account manager commands:
  .\Manage-DC.ps1 -Action Status
  .\Manage-DC.ps1 -Action Add -Id account2 -Email user@example.com
  .\Manage-DC.ps1 -Action Start -Id account2
  .\Manage-DC.ps1 -Action Stop -Id account2
  .\Manage-DC.ps1 -Action Restart -Id account2
  .\Manage-DC.ps1 -Action Select
  .\Manage-DC.ps1 -Action Logs -Id account2
Only explicitly managed profiles are controlled. Add records without copying credentials.
Start requires browser pairing on first launch. Select only recommends; it cannot change ChatGPT connector routing.
'@ }
 'Add' {
  if($Id -notmatch '^[a-z][a-z0-9-]{1,31}$'){throw 'Id must contain 2-32 lowercase alphanumeric/hyphen characters, beginning with a letter.'}
  if($Email -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]+$'){throw 'Valid email required.'}
  if(@($data.accounts|Where-Object id -eq $Id).Count){throw 'This id is already registered.'}
  if(@($data.accounts|Where-Object email -eq $Email).Count){throw 'This email is already registered.'}
  if($Weight -lt 1 -or $Weight -gt 100){throw 'Weight must be 1..100'}
  $profile=Join-Path $homeRoot $Id
  [void](New-Item -ItemType Directory -Force -Path $profile)
  $record=[pscustomobject]@{id=$Id;email=$Email;profile=$profile;weight=$Weight;enabled=$true;lastSelected=$null;selectionCount=0}
  $data.accounts=@($data.accounts)+@($record)
  Save-State $data
  Write-Output "Registered $Id ($Email). Isolated home: $profile. Not started; account sign-in still required."
 }
 'Start' {
  $r=Get-Record $data $Id
  if(Test-Path (Join-Path $runtime "$Id.pair.pid")){
   $pairPid=0
   $pairRaw=(Get-Content (Join-Path $runtime "$Id.pair.pid") -Raw).Trim()
   if(-not [int]::TryParse($pairRaw,[ref]$pairPid)){throw 'Invalid pairing PID file; no process touched.'}
   $pairProcess=Get-CimInstance Win32_Process -Filter "ProcessId=$pairPid" -ErrorAction SilentlyContinue
   if($pairProcess){throw 'An interactive pairing terminal is still running. Close it before starting a managed device.'}
   $archive=Join-Path $runtime 'stale-pids'
   [void](New-Item -ItemType Directory -Force -Path $archive)
   Move-Item (Join-Path $runtime "$Id.pair.pid") (Join-Path $archive ("$Id.$pairPid."+(Get-Date -Format yyyyMMddHHmmss)+'.pair.pid'))
   Write-Output "Archived exited pairing PID $pairPid for $Id."
  }
  if(-not (Credentials-Present $r)){throw 'This profile is not paired. Run the interactive pairing command shown in README.md; no process started.'}
  if(Get-Owned $r){throw "Already running: $Id"}
  if(-not(Test-Path $node) -or -not(Test-Path $entry)){throw 'Pinned Desktop Commander installation unavailable.'}
  if(Test-Path (Join-Path $runtime "$Id.pid")){
  $oldPidText=(Get-Content (Join-Path $runtime "$Id.pid") -Raw).Trim()
  $oldPid=0
  if(-not [int]::TryParse($oldPidText,[ref]$oldPid)){throw 'Invalid stored PID; no process touched.'}
  $stillExists=Get-CimInstance Win32_Process -Filter "ProcessId=$oldPid" -ErrorAction SilentlyContinue
  if($stillExists){throw 'Stored PID belongs to a running process or another owner; no process touched.'}
  $archive=Join-Path $runtime 'stale-pids'
  [void](New-Item -ItemType Directory -Force -Path $archive)
  Move-Item (Join-Path $runtime "$Id.pid") (Join-Path $archive ("$Id.$oldPid."+(Get-Date -Format yyyyMMddHHmmss)+'.pid'))
  Write-Output "Archived exited PID $oldPid for $Id."
 }
  $si=[System.Diagnostics.ProcessStartInfo]::new()
  $si.FileName=$node
  $si.ArgumentList.Add($entry); $si.ArgumentList.Add('remote')
  $si.WorkingDirectory=$root
  $si.UseShellExecute=$false; $si.CreateNoWindow=$true
  $si.RedirectStandardOutput=$false; $si.RedirectStandardError=$false
  $si.Environment['USERPROFILE']=$r.profile
  # Keep Windows OS profile and browser paths intact, isolate only the home used for remote device credentials.
  $si.Environment['HOME']=$r.profile
  $p=[System.Diagnostics.Process]::Start($si)
  Set-Content (Join-Path $runtime "$Id.pid") $p.Id
  Write-Output "Started isolated $Id (PID $($p.Id)); pairing may require interactive browser verification. Run as an interactive foreground account for first pairing if browser verification is not presented."
 }
 'Stop' {
  $r=Get-Record $data $Id; $p=Get-Owned $r
  if(-not $p){throw 'No verified managed process found. Nothing stopped.'}
  Stop-Process -Id $p.ProcessId -ErrorAction Stop
  Remove-Item (Join-Path $runtime "$Id.pid")
  Write-Output "Stopped managed $Id PID $($p.ProcessId)."
 }
 'Restart' {throw 'Restart deliberately disabled until managed process ownership and log draining are independently qualified.'}
 'Select' {
  $candidates=@($data.accounts|Where-Object { $_.enabled -and (Get-Owned $_) })
  if(-not $candidates.Count){Write-Output 'No verified managed instances running. Existing standalone account is not included.';break}
  $chosen=$candidates | Sort-Object @{Expression={$_.selectionCount / [double]$_.weight}}, @{Expression={$_.lastSelected}} | Select-Object -First 1
  $chosen.selectionCount=[int]$chosen.selectionCount+1
  $chosen.lastSelected=(Get-Date).ToUniversalTime().ToString('o')
  Save-State $data
  Write-Output "Suggested connector account: $($chosen.email) ($($chosen.id)). Manual selection required in ChatGPT; actual limits are not observable."
 }
 'Recommend' {& $MyInvocation.MyCommand.Path -Action Select}
 'Logs' {
  $r=Get-Record $data $Id
  foreach($f in @("$Id.stdout.log","$Id.stderr.log")){
   $file=Join-Path $runtime $f
   if(Test-Path $file){Get-Content $file -Tail 30 | ForEach-Object {$_ -replace '(?i)(token|secret|password|authorization)\s*[:=]\s*\S+','$1=[REDACTED]'}}
  }
 }
 'Status' {Show-Status $data}
}
