# Remote Desktop Commander usage snapshot importer, display only.
. (Join-Path $root 'Usage-Meter.ps1')
function Read-UsageSnapshot {
 $p=Join-Path $root 'runtime\usage-snapshot.json'
 if(-not (Test-Path -LiteralPath $p)){return $null}
 try{
  $data=Get-Content -LiteralPath $p -Raw | ConvertFrom-Json
  if($data.schema -ne 1){return $null}
  return $data
 }catch{return $null}
}
function Update-UsageDisplay {
 $data=Read-UsageSnapshot
 $rec=Selected
 if(-not $rec){$SelectedUsage.Text='Select an account for a usage snapshot.'}
 else{
  $meter=Get-UsageMeter $data $rec.id
  $SelectedUsage.Text=$meter.Label+[Environment]::NewLine+$meter.Observed
 }
}
function Update-UsageMeters {
 $data=Read-UsageSnapshot
 $rows=@(foreach($account in (Read-Accounts)){
  $meter=Get-UsageMeter $data $account.id
  [pscustomobject]@{Email=$account.email;Percent=$meter.Percent;Label=$meter.Label;Color=$meter.Color;Observed=$meter.Observed}
 })
 # Only replace rows when the display changes; preserve scroll and account selection.
 $signature=ConvertTo-Json -InputObject $rows -Compress -Depth 3
 if($signature -cne $script:usageMeterSignature){
  $UsageMeters.ItemsSource=$rows
  $script:usageMeterSignature=$signature
 }
 Update-UsageDisplay
}
