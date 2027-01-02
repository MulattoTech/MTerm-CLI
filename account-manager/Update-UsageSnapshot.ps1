#requires -Version 7.0
param(
 [Parameter(Mandatory=$true)][ValidateRange(0,100)][int]$Primary,
 [Parameter(Mandatory=$true)][ValidateRange(0,100)][int]$Alias,
 [Parameter(Mandatory=$true)][ValidateRange(0,100)][int]$PassmailOne,
 [Parameter(Mandatory=$true)][ValidateRange(0,100)][int]$PassmailTwo,
 [string]$Source='Remote Desktop Commander who_am_i (authenticated ChatGPT connector)',
 [switch]$NoHistory
)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSCommandPath
$runtime=Join-Path $root 'runtime'
New-Item -Path $runtime -ItemType Directory -Force|Out-Null
$observed=(Get-Date).ToUniversalTime().ToString('o')
$records=@(
 @{id='primary';remoteCallsLeftPct=$Primary},
 @{id='alias';remoteCallsLeftPct=$Alias},
 @{id='passmail-one';remoteCallsLeftPct=$PassmailOne},
 @{id='passmail-two';remoteCallsLeftPct=$PassmailTwo}
)
$data=[ordered]@{schema=1;observedAt=$observed;source=$Source;accounts=$records}
$dest=Join-Path $runtime 'usage-snapshot.json'
$tmp=Join-Path $runtime ('usage-snapshot.'+[Guid]::NewGuid().ToString('N')+'.tmp')
$data|ConvertTo-Json -Depth 6|Set-Content -LiteralPath $tmp -Encoding utf8
Move-Item -LiteralPath $tmp -Destination $dest -Force
if(-not $NoHistory){
 $row=[pscustomobject]@{ObservedAt=$observed;Primary=$Primary;Alias=$Alias;PassmailOne=$PassmailOne;PassmailTwo=$PassmailTwo}
 $csv=Join-Path $runtime 'usage-history.csv'
 $row|Export-Csv -LiteralPath $csv -NoTypeInformation -Append:([bool](Test-Path $csv)) -Encoding utf8
}
Write-Output "Saved authenticated-provider usage snapshot for four account profiles at $observed UTC."
