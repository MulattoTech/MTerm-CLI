#requires -Version 7.0
# Desktop Commander Account Manager GUI - local-only WPF controller
# Does not reroute ChatGPT calls or infer provider quota.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework,PresentationCore,WindowsBase
$root=Split-Path -Parent $PSCommandPath
$manager=Join-Path $root 'Manage-DC.ps1'
$statePath=Join-Path $root 'accounts.json'
$entry=(Join-Path $PSScriptRoot 'vendor\dc-0.3.9\node_modules\@wonderwhy-er\desktop-commander\dist\index.js')
$node='C:\Program Files\nodejs\node.exe'
. (Join-Path $root 'unpair-functions.ps1')
. (Join-Path $root 'Usage-Snapshot.ps1')
. (Join-Path $root 'Usage-Dialog.ps1')
[xml]$xaml=Get-Content -LiteralPath (Join-Path $root 'UI-Theme.xaml') -Raw
$reader=[System.Xml.XmlNodeReader]::new($xaml)
$window=[Windows.Markup.XamlReader]::Load($reader)
foreach($name in @('RefreshButton','AddButton','PairButton','StartButton','StopButton','UnpairButton','AccountsList','SelectedEmail','SelectedStatus','RecommendButton','OpenFolderButton','ManageDevicesButton','VersionLabel','SelectedUsage','UsageMeters','LoadUsageButton','RecordUsageButton','Feedback')){
  Set-Variable -Name $name -Value $window.FindName($name)
}
function Alert([string]$msg,[string]$title='Desktop Commander Manager'){
 [void][System.Windows.MessageBox]::Show($window,$msg,$title,'OK','Information')
}
function Run-Manager([string[]]$argsList) {
 $output=& $manager @argsList 2>&1 | Out-String
 if($LASTEXITCODE -and $LASTEXITCODE -ne 0){throw $output}
 return $output.Trim()
}
function Read-Accounts {
 if(-not(Test-Path -LiteralPath $statePath)){return @()}
 return @((Get-Content -Raw -LiteralPath $statePath | ConvertFrom-Json).accounts)
}
function Is-ManagedRunning($rec) {
 $pidPath=Join-Path $root ('runtime\'+$rec.id+'.pid')
 if(-not(Test-Path -LiteralPath $pidPath)){return $false}
 try {
  $n=[int](Get-Content -Raw $pidPath)
  $p=Get-CimInstance Win32_Process -Filter "ProcessId=$n" -ErrorAction Stop
  return ($null -ne $p -and $p.ExecutablePath -eq $node -and $p.CommandLine -like "*$entry*remote*")
 } catch {return $false}
}
function Selected {
 if($AccountsList.SelectedItem){return ($AccountsList.SelectedItem.Record)}
 return $null
}
function Update-Selection {
 $rec=Selected
 if(-not $rec){$SelectedEmail.Text='Choose an account';$SelectedStatus.Text='—';return}
 $SelectedEmail.Text=$rec.email
 Update-UsageDisplay
 $pair=Test-Path -LiteralPath (Join-Path $rec.profile '.desktop-commander-device\device.json')
 $running=Is-ManagedRunning $rec
 $pairing=Test-Path (Join-Path $root ('runtime\'+$rec.id+'.pair.pid'))
 $SelectedStatus.Text="Profile: $($rec.id)`nPaired: $(if($pair){'credentials present'}else{'not yet'})`nManaged process: $(if($running){'running'}else{'stopped'})`nPairing terminal: $(if($pairing){'possibly active'}else{'none tracked'})`nProvider online state: unknown"
}
function Refresh {
 $previous=if(Selected){(Selected).id}else{''}
 $items=[System.Collections.ObjectModel.ObservableCollection[object]]::new()
 foreach($rec in (Read-Accounts)){
  $paired=Test-Path -LiteralPath (Join-Path $rec.profile '.desktop-commander-device\device.json')
  $running=Is-ManagedRunning $rec
  $pairing=Test-Path (Join-Path $root ('runtime\'+$rec.id+'.pair.pid'))
  $detail=('{0}  •  {1}  •  {2}' -f $rec.id,$(if($paired){'Paired'}else{'Needs pairing'}),$(if($pairing){'Pairing terminal'}elseif($running){'Process running'}else{'Stopped'}))
  $items.Add([pscustomobject]@{Email=$rec.email;Detail=$detail;Record=$rec})
 }
 $AccountsList.ItemsSource=$items
 foreach($item in $items){if($item.Record.id -eq $previous){$AccountsList.SelectedItem=$item;break}}
 Update-Selection
 Update-UsageMeters
 $Feedback.Text="Loaded $($items.Count) managed account(s). Existing standalone device is outside manager control."
}
function Require-Selected {
 $rec=Selected
 if(-not $rec){Alert 'Select an account first.';return $null}
 return $rec
}
$AccountsList.Add_SelectionChanged({Update-Selection})
$LoadUsageButton.Add_Click({
 try{Update-UsageMeters;$Feedback.Text='Usage snapshot reloaded. This does not query the provider directly.'}
 catch{Alert $_.Exception.Message}
})
$RecordUsageButton.Add_Click({
 try{Show-UsageEntryDialog}
 catch{Alert $_.Exception.Message 'Usage entry failed'}
})
$RefreshButton.Add_Click({try{Refresh}catch{Alert $_.Exception.Message}})
$AddButton.Add_Click({
 try{
  $form=[System.Windows.Window]::new()
  $form.Title='Add Desktop Commander account';$form.Width=450;$form.Height=265
  $form.WindowStartupLocation='CenterOwner';$form.Owner=$window;$form.Background='#182232'
  $form.Foreground='White';$form.ResizeMode='NoResize'
  $panel=[System.Windows.Controls.StackPanel]::new();$panel.Margin='22'
  foreach($field in @('Email address','Account ID (lowercase letters / hyphens)')){
   $label=[System.Windows.Controls.TextBlock]::new();$label.Text=$field;$label.Margin='0,0,0,5';$panel.Children.Add($label)|Out-Null
   $box=[System.Windows.Controls.TextBox]::new();$box.Margin='0,0,0,15';$box.Padding='8'
   $panel.Children.Add($box)|Out-Null
   if($field -eq 'Email address'){$emailBox=$box}else{$idBox=$box}
  }
  $save=[System.Windows.Controls.Button]::new();$save.Content='Add account';$save.Padding='15,9';$save.HorizontalAlignment='Right'
  $panel.Children.Add($save)|Out-Null;$form.Content=$panel
  $save.Add_Click({
   try{
    $email=$emailBox.Text.Trim();$id=$idBox.Text.Trim()
    if($email -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]+$' -or $id -notmatch '^[a-z][a-z0-9-]{1,31}$'){throw 'Enter a valid email and account ID.'}
    Run-Manager @('-Action','Add','-Id',$id,'-Email',$email)|Out-Null
    $form.DialogResult=$true;$form.Close()
   }catch{Alert $_.Exception.Message 'Could not add account'}
  })
  [void]$form.ShowDialog()
  Refresh
 }catch{Alert $_.Exception.Message}
})
$PairButton.Add_Click({
 $rec=Require-Selected
 if(-not $rec){return}
 if(Is-ManagedRunning $rec){Alert 'Stop this managed instance before pairing.';return}
 $pidPath=Join-Path $root ('runtime\'+$rec.id+'.pid')
 $pairPidPath=Join-Path $root ('runtime\'+$rec.id+'.pair.pid')
 if((Test-Path $pidPath) -or (Test-Path $pairPidPath)){Alert 'An existing session or PID file must be resolved before pairing.';return}
 if(Test-Path (Join-Path $rec.profile '.desktop-commander-device\device.json')){
  Alert 'This profile already has saved device credentials. Use Unpair / reset before pairing another account.'
  return
 }
 $pairScript=Join-Path $root 'Pair-DC.ps1'
 if(-not(Test-Path $pairScript)){Alert 'Isolated pairing launcher is missing.';return}
 try {
  $arguments='-NoProfile -STA -NoExit -File "'+$pairScript+'" -Id '+$rec.id
  Start-Process -FilePath 'C:\Program Files\PowerShell\7\pwsh.exe' -ArgumentList $arguments -WorkingDirectory $root | Out-Null
  $Feedback.Text="Isolated Edge InPrivate sign-in launched for $($rec.email). Check the actual account email on the verification page before approval."
 }catch{Alert $_.Exception.Message}
})
$StartButton.Add_Click({
 $rec=Require-Selected;if(-not $rec){return}
 try{
  $result=Run-Manager @('-Action','Start','-Id',$rec.id)
  $Feedback.Text=$result
  Refresh
 }catch{Alert $_.Exception.Message 'Start blocked'}
})
$StopButton.Add_Click({
 $rec=Require-Selected;if(-not $rec){return}
 if(-not(Is-ManagedRunning $rec)){Alert 'No verified managed process running.';return}
 $confirm=[System.Windows.MessageBox]::Show($window,'Stopping this process can interrupt active commands. Continue?','Confirm stop','YesNo','Warning')
 if($confirm -ne 'Yes'){return}
 try{Run-Manager @('-Action','Stop','-Id',$rec.id)|Out-Null;Refresh}
 catch{Alert $_.Exception.Message 'Stop failed'}
})
$UnpairButton.Add_Click({
 $rec=Require-Selected
 if(-not $rec){return}
 $message="Clear ONLY this managed profile's local pairing?"+[Environment]::NewLine+$rec.email+[Environment]::NewLine+"Your standalone live Desktop Commander connection will not be touched."
 $choice=[System.Windows.MessageBox]::Show($window,$message,'Confirm unpair','YesNo','Warning')
 if($choice -ne 'Yes'){return}
 try { $result=Unpair-Selected $rec; Refresh; Alert $result 'Local unpair completed' }
 catch { Alert $_.Exception.Message 'Unpair blocked' }
})
$RecommendButton.Add_Click({
 try{
  $result=Run-Manager @('-Action','Select')
  Alert $result 'Manual account suggestion'
 }catch{Alert $_.Exception.Message}
})
$OpenFolderButton.Add_Click({Start-Process explorer.exe -ArgumentList @($root)})
$ManageDevicesButton.Add_Click({
 $rec=Require-Selected; if(-not $rec){return}
 try {
  $browser='C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
  if(-not(Test-Path $browser)){throw 'Microsoft Edge not found'}
  $profile=Join-Path $rec.profile '.pairing-browser'
  Start-Process -FilePath $browser -ArgumentList @('--inprivate',('--user-data-dir='+('"'+$profile+'"')),'https://mcp.desktopcommander.app/') | Out-Null
  $Feedback.Text='Device dashboard opened privately. Sign into the correct account and revoke unwanted server-side devices there.'
 }catch{Alert $_.Exception.Message 'Device dashboard unavailable'}
})
try{Refresh}catch{Alert $_.Exception.Message}
$usageTimer=[System.Windows.Threading.DispatcherTimer]::new()
$usageTimer.Interval=[TimeSpan]::FromSeconds(15)
$usageTimer.Add_Tick({try{Update-UsageMeters}catch{$Feedback.Text='Unable to reload local usage snapshot.'}})
$window.Add_Closed({$usageTimer.Stop()})
$usageTimer.Start()
[void]$window.ShowDialog()
