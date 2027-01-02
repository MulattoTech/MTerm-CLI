# WPF-only manual provider usage importer. Not an authenticated API fetch.
function Show-UsageEntryDialog {
 $accounts=@(Read-Accounts)
 if($accounts.Count -ne 4){Alert 'Snapshot entry expects the four configured account profiles. No data changed.';return}
 $form=[System.Windows.Window]::new()
 $form.Title='Record verified Desktop Commander usage'
 $form.Width=560;$form.Height=460;$form.MinWidth=460
 $form.WindowStartupLocation='CenterOwner';$form.Owner=$window
 $form.ResizeMode='NoResize';$form.Background='#182338';$form.Foreground='White'
 $outer=[System.Windows.Controls.ScrollViewer]::new()
 $outer.VerticalScrollBarVisibility='Auto'
 $panel=[System.Windows.Controls.StackPanel]::new();$panel.Margin='20'
 $notice=[System.Windows.Controls.TextBlock]::new()
 $notice.Text="Enter the CURRENT remaining monthly remote-call percentage reported by each authenticated Desktop Commander account. Values must be verified by you. This does not connect to the provider."
 $notice.Foreground='#B6C7DC';$notice.TextWrapping='Wrap';$notice.Margin='0,0,0,14'
 [void]$panel.Children.Add($notice)
 $fields=@{}
 $existing=Read-UsageSnapshot
 foreach($account in $accounts){
  $label=[System.Windows.Controls.TextBlock]::new();$label.Text=$account.email
  $label.Margin='0,5,0,4';$label.Foreground='White'
  [void]$panel.Children.Add($label)
  $input=[System.Windows.Controls.TextBox]::new()
  $input.Padding='7';$input.Margin='0,0,0,7';$input.Width=110;$input.HorizontalAlignment='Left'
  if($existing){
   $known=@($existing.accounts|Where-Object {$_.id -ceq $account.id})|Select-Object -First 1
   if($known){$input.Text=[string]$known.remoteCallsLeftPct}
  }
  [void]$panel.Children.Add($input)
  $fields[$account.id]=$input
 }
 $save=[System.Windows.Controls.Button]::new();$save.Content='Save verified snapshot'
 $save.Padding='14,10';$save.HorizontalAlignment='Left';$save.Margin='0,12,0,0'
 [void]$panel.Children.Add($save);$outer.Content=$panel;$form.Content=$outer
 $save.Add_Click({
  try{
   $numbers=@{}
   foreach($key in @('primary','alias','passmail-one','passmail-two')){
    $raw=$fields[$key].Text.Trim()
    $number=0
    if(-not [int]::TryParse($raw,[ref]$number) -or $number -lt 0 -or $number -gt 100){throw "Use a whole number from 0 through 100 for $key."}
    $numbers[$key]=$number
   }
   $source='Manual verified provider-dashboard entry'
   $script=Join-Path $root 'Update-UsageSnapshot.ps1'
   $output=& $script -Primary $numbers['primary'] -Alias $numbers['alias'] -PassmailOne $numbers['passmail-one'] -PassmailTwo $numbers['passmail-two'] -Source $source
   if(-not(Test-Path (Join-Path $root 'runtime\usage-snapshot.json'))){throw 'Snapshot was not saved.'}
   $form.DialogResult=$true;$form.Close()
  }catch{Alert $_.Exception.Message 'Usage snapshot not saved'}
 })
 [void]$form.ShowDialog()
 if($form.DialogResult){Update-UsageMeters;$Feedback.Text='Provider usage snapshot saved locally with timestamp. It will be marked stale after 30 minutes.'}
}
