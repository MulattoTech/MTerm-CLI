@echo off
setlocal
start "" "C:\Program Files\PowerShell\7\pwsh.exe" -NoProfile -STA -WindowStyle Hidden -File "%~dp0DC-Manager-GUI.ps1"
endlocal
