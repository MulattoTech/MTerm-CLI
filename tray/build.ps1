# SPDX-License-Identifier: MIT
# AI-Change: 2027-01-02-tray-monitor (Anthropic / Claude; self-reported)
# Builds the tray monitor with the C# compiler that comes with Windows. Writes one .exe into -Out and installs nothing.
param([Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$exe = Join-Path $Out 'MTermTrayMonitor-v2.exe'
& $compiler /nologo /target:winexe "/out:$exe" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
    /reference:System.Core.dll /reference:Microsoft.CSharp.dll (Join-Path $PSScriptRoot 'MTermTrayMonitor.cs')
if ($LASTEXITCODE -ne 0) { throw "The compiler failed with exit code $LASTEXITCODE." }
$exe
