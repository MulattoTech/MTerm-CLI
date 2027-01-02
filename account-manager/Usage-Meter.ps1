# Pure display model. No account selection, provider calls, or authentication access.
function Get-UsageMeter {
 param($Snapshot,[string]$Id,[DateTimeOffset]$Now=[DateTimeOffset]::UtcNow)
 $unknown=[pscustomobject]@{Percent=0;Label='Usage unavailable';Color='#53627A';State='unknown';Observed='No verified snapshot'}
 if(-not $Snapshot -or $Snapshot.schema -ne 1){return $unknown}
 try{$when=[DateTimeOffset]::Parse([string]$Snapshot.observedAt)}catch{return $unknown}
 if($when -gt $Now.AddMinutes(2)){return $unknown}
 $matches=@($Snapshot.accounts | Where-Object {$_.id -ceq $Id})
 if($matches.Count -ne 1 -or $null -eq $matches[0].remoteCallsLeftPct){return $unknown}
 $pct=0.0
 if(-not [double]::TryParse([Convert]::ToString($matches[0].remoteCallsLeftPct,[Globalization.CultureInfo]::InvariantCulture),[Globalization.NumberStyles]::Float,[Globalization.CultureInfo]::InvariantCulture,[ref]$pct) -or
  [double]::IsNaN($pct) -or [double]::IsInfinity($pct) -or $pct -lt 0 -or $pct -gt 100){return $unknown}
 $age=$Now-$when
 $stale=$age.TotalMinutes -gt 30
 $color=if($stale){'#708094'}elseif($pct -le 10){'#F87171'}elseif($pct -le 30){'#FBBF24'}else{'#42E7BC'}
 $count=[math]::Round($pct*100)
 $label=('{0:0.##}% remaining · ≈ {1:N0} / 10,000 calls' -f $pct,$count)
 if($stale){$label+=' · STALE'}
 return [pscustomobject]@{
  Percent=$pct;Label=$label;Color=$color;State=$(if($stale){'stale'}else{'fresh'})
  Observed=('Observed '+$when.ToLocalTime().ToString('g')+' local · snapshot')
 }
}
