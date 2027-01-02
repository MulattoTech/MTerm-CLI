# Turns the short tool texts on or off in MTerm's live copy, then restarts the MTerm manager.
# Three small source files and one line of state\manager.json change. Originals are saved first and nothing is installed.
#   .\Switch-ShortTexts.ps1 -To on -Plan                shows what would happen, changes nothing
#   .\Switch-ShortTexts.ps1 -To on -ConfirmMinutes 5    switches, and undoes itself unless confirmed.txt appears in time
#   .\Switch-ShortTexts.ps1 -To off                     undo
# -Mcp and -NoRestart exist to try it on a copy.
param([Parameter(Mandatory)][ValidateSet('on','off')][string]$To, [switch]$Plan, [int]$ConfirmMinutes = 0, [string]$Mcp = 'H:\MTechLabs\MCP', [switch]$NoRestart)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot; $cfg = Join-Path $Mcp 'state\manager.json'; $save = Join-Path $here 'originals'
$confirm = Join-Path $here 'confirmed.txt'; $log = Join-Path $here 'switch.log'
$files = 'gateway.mjs', 'lib\config.mjs'; $added = 'lib\short-descriptions.mjs'
function Say($m) { $l = "{0:s} {1}" -f (Get-Date), $m; Write-Host $l; if (-not $Plan) { Add-Content -LiteralPath $log -Value $l } }
function Hash($p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash }
function Get-Manager { @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*\MTechLabs\MCP\runtime\admin.mjs*' }) }
function Set-Key([bool]$on) {
  $c = Get-Content -LiteralPath $cfg -Raw | ConvertFrom-Json
  if ($on) { $c | Add-Member -NotePropertyName shortToolTexts -NotePropertyValue $true -Force } else { $c.PSObject.Properties.Remove('shortToolTexts') }
  $tmp = "$cfg.new"; [IO.File]::WriteAllText($tmp, ($c | ConvertTo-Json)); Move-Item -LiteralPath $tmp -Destination $cfg -Force
}
function Restart-Mterm {
  if ($NoRestart) { Say 'no restart (trial on a copy)'; return }
  $m = Get-Manager; if ($m.Count -gt 1) { throw 'More than one MTerm manager is running.' }
  if ($m.Count -eq 1) {
    Stop-Process -Id $m[0].ProcessId; Wait-Process -Id $m[0].ProcessId -Timeout 20 -ErrorAction SilentlyContinue
    for ($i = 0; $i -lt 20 -and @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*\MTechLabs\MCP\runtime\gateway.mjs*--client remote-web*' }).Count; $i++) { Start-Sleep 1 }
  }
  & "$env:ProgramFiles\PowerShell\7\pwsh.exe" -NoProfile -File (Join-Path $Mcp 'runtime\manage.ps1') -Action Start | ForEach-Object { Say $_ }
  if ((Get-Manager).Count -ne 1) { throw 'The MTerm manager did not come back.' }
}
function Turn-On {
  $base = Get-Content -LiteralPath (Join-Path $here 'base.json') -Raw | ConvertFrom-Json
  foreach ($f in $files) { if ((Hash (Join-Path $Mcp "runtime\$f")) -ne $base.$f) { throw "runtime\$f is not the version this was made for. Nothing was changed." } }
  if (Test-Path -LiteralPath (Join-Path $Mcp "runtime\$added")) { throw 'The short texts are there already. Nothing was changed.' }
  if (-not $NoRestart -and (Get-Manager).Count -gt 1) { throw 'More than one MTerm manager is running. Nothing was changed.' }
  Say "would copy: $($files -join ', '), $added; set shortToolTexts in manager.json; restart the manager"
  if ($Plan) { Say 'plan only, nothing changed'; return }
  New-Item -ItemType Directory -Force (Join-Path $save 'lib') | Out-Null
  foreach ($f in $files) { Copy-Item -LiteralPath (Join-Path $Mcp "runtime\$f") -Destination (Join-Path $save $f) -Force }
  Copy-Item -LiteralPath $cfg -Destination (Join-Path $save 'manager.json') -Force; Say "saved the originals in $save"
  $script:changed = $true
  foreach ($f in @($added) + $files) { Copy-Item -LiteralPath (Join-Path $here "runtime\$f") -Destination (Join-Path $Mcp "runtime\$f") -Force }
  Set-Key $true; Restart-Mterm; Say 'short tool texts are on'
}
function Turn-Off {
  foreach ($f in $files) { if (-not (Test-Path -LiteralPath (Join-Path $save $f))) { throw "No saved $f. Nothing was changed." } }
  if ($Plan) { Say "would take shortToolTexts out of manager.json, put back $($files -join ', '), remove $added and restart the manager"; return }
  Set-Key $false
  foreach ($f in $files) { Copy-Item -LiteralPath (Join-Path $save $f) -Destination (Join-Path $Mcp "runtime\$f") -Force }
  $a = Join-Path $Mcp "runtime\$added"; if (Test-Path -LiteralPath $a) { Remove-Item -LiteralPath $a }
  Restart-Mterm; Say 'short tool texts are off, the originals are back'
}
if ($To -eq 'off') { try { Turn-Off } catch { Say "FAILED: $($_.Exception.Message)"; exit 1 }; exit 0 }
if (-not $Plan -and (Test-Path -LiteralPath $confirm)) { Move-Item -LiteralPath $confirm -Destination "$confirm.$(Get-Date -f yyyyMMddHHmmss).old" }
$changed = $false
try { Turn-On } catch { Say "FAILED: $($_.Exception.Message)"; if ($changed) { Say 'going back'; Turn-Off }; exit 1 }
if (-not $Plan -and $ConfirmMinutes -gt 0) {
  $end = (Get-Date).AddMinutes($ConfirmMinutes)
  while ((Get-Date) -lt $end) { if (Test-Path -LiteralPath $confirm) { Say 'confirmed, staying on'; exit 0 }; Start-Sleep 3 }
  Say "no confirmation in $ConfirmMinutes minutes, going back"; Turn-Off
}
