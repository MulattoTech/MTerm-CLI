#requires -Version 7.0
# Non-destructive project smoke checks. No account sign-ins, exits, or process termination.
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSCommandPath
$psFiles=@('DC-Manager-GUI.ps1','Manage-DC.ps1','Pair-DC.ps1','unpair-functions.ps1','Install-Dependencies.ps1','Usage-Snapshot.ps1','Usage-Meter.ps1','Usage-Dialog.ps1','Test-UsageMeter.ps1','Update-UsageSnapshot.ps1')
foreach($f in $psFiles){
 $tokens=$null;$errors=$null
 [void][System.Management.Automation.Language.Parser]::ParseFile((Join-Path $root $f),[ref]$tokens,[ref]$errors)
 if($errors.Count){throw "PowerShell parsing failed for $f : $($errors[0].Message)"}
}
Add-Type -AssemblyName PresentationFramework,PresentationCore,WindowsBase
[xml]$xaml=Get-Content -LiteralPath (Join-Path $root 'UI-Theme.xaml') -Raw
$view=[Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new($xaml))
foreach($name in @('RefreshButton','AddButton','PairButton','StartButton','StopButton','UnpairButton','RecommendButton','ManageDevicesButton','OpenFolderButton','AccountsList','SelectedEmail','SelectedStatus','SelectedUsage','UsageMeters','LoadUsageButton','RecordUsageButton','Feedback')){
 if(-not $view.FindName($name)){throw "GUI control missing: $name"}
}
$scroll=@($view.FindName('SelectedStatus').Parent)
$xmlText=Get-Content (Join-Path $root 'UI-Theme.xaml') -Raw
if($xmlText -notmatch 'ScrollViewer VerticalScrollBarVisibility="Auto"' -or $xmlText -notmatch 'ScrollViewer.HorizontalScrollBarVisibility="Disabled"'){
 throw 'Independent scrolling guard missing'
}
$js=Join-Path $root 'pair-isolated.mjs'
& node --check $js
if($LASTEXITCODE -ne 0){throw 'Isolated pairing JavaScript syntax failed'}
& (Join-Path $root 'Install-Dependencies.ps1') -VerifyOnly
if($LASTEXITCODE -and $LASTEXITCODE -ne 0){throw 'Isolated pinned runtime check failed'}
Write-Output ('PASS: '+$psFiles.Count+' PowerShell scripts, WPF layout and scrolling, '+$js+', isolated Desktop Commander 0.3.9 runtime')
