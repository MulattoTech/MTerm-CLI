#requires -Version 7.0
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSCommandPath
. (Join-Path $root 'Usage-Meter.ps1')
$count=0
function Check($condition,[string]$message){
 if(-not $condition){throw "FAIL: $message"}
 $script:count++
 Write-Output "PASS: $message"
}
$now=[DateTimeOffset]::Parse('2026-12-31T12:00:00Z')
function Snapshot($pct,$when=$now){
 @{schema=1;observedAt=$when.ToString('o');accounts=@(@{id='fixture';remoteCallsLeftPct=$pct})}
}
$m=Get-UsageMeter (Snapshot 72) fixture $now
Check ($m.Percent -eq 72 -and $m.State -eq 'fresh' -and $m.Label -match '7[,. ]?200') '72 percent maps to an estimated 7200 calls'
$m=Get-UsageMeter (Snapshot 0) fixture $now
Check ($m.Percent -eq 0 -and $m.State -eq 'fresh' -and $m.Color -eq '#F87171') 'zero is valid and not unavailable'
$m=Get-UsageMeter (Snapshot 100) fixture $now
Check ($m.Percent -eq 100 -and $m.State -eq 'fresh') 'full scale'
Check ((Get-UsageMeter (Snapshot 20) fixture $now).Color -eq '#FBBF24') 'low balance color'
Check ((Get-UsageMeter (Snapshot 99 ($now.AddMinutes(-31))) fixture $now).State -eq 'stale') 'stale data explicitly identified'
Check ((Get-UsageMeter (Snapshot 80 ($now.AddMinutes(3))) fixture $now).State -eq 'unknown') 'future timestamp rejected'
Check ((Get-UsageMeter (Snapshot 80) other $now).State -eq 'unknown') 'missing account does not imply zero'
foreach($invalid in @($null,-1,101,'NaN','Infinity','bad')){
 Check ((Get-UsageMeter (Snapshot $invalid) fixture $now).State -eq 'unknown') 'invalid percent rejected'
}
$dupe=Snapshot 50;$dupe.accounts+=@{id='fixture';remoteCallsLeftPct=30}
Check ((Get-UsageMeter $dupe fixture $now).State -eq 'unknown') 'duplicate id rejected'
Check ((Get-UsageMeter $null fixture $now).State -eq 'unknown') 'missing snapshot'
foreach($f in @('DC-Manager-GUI.ps1','Usage-Snapshot.ps1','Usage-Meter.ps1','Usage-Dialog.ps1')){
 $tokens=$null;$errors=$null
 [void][Management.Automation.Language.Parser]::ParseFile((Join-Path $root $f),[ref]$tokens,[ref]$errors)
 Check ($errors.Count -eq 0) "$f parser"
}
Add-Type -AssemblyName PresentationFramework,PresentationCore,WindowsBase
[xml]$x=Get-Content -Raw (Join-Path $root 'UI-Theme.xaml')
$view=[Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new($x))
$meters=$view.FindName('UsageMeters')
Check ($null -ne $meters) 'WPF usage meter control loads'
$meters.ItemsSource=@([pscustomobject]@{Email='fixture@example.invalid';Percent=72;Color='#42E7BC';Label='Fixture';Observed='Fixture'})
$panel=$meters.ItemTemplate.LoadContent()
Check ($null -ne $panel) 'WPF card template instantiates'
$view.Close()
Write-Output "PASS: $count synthetic checks; no provider or worker started."
