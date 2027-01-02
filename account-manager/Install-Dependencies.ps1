#requires -Version 7.0
param([switch]$VerifyOnly)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSCommandPath
$target=Join-Path $root 'vendor\dc-0.3.9'
$manifest=Join-Path $root 'runtime-manifest'
$pkg=Join-Path $target 'node_modules\@wonderwhy-er\desktop-commander\package.json'
$source='H:\MTechLabs\MCP\node_modules\@wonderwhy-er\desktop-commander\package.json'
if(-not(Test-Path "$manifest\package-lock.json")){throw 'Pinned npm lockfile missing. No changes made.'}
$nodeVersion=& node -v
if($LASTEXITCODE -ne 0){throw 'Node.js unavailable'}
$nodeMajor=[int](($nodeVersion -replace '^v','').Split('.')[0])
if($nodeMajor -lt 22){throw 'Node.js 22.12 or later is required'}
if($VerifyOnly){
 if(-not(Test-Path $pkg)){throw 'Isolated runtime not installed'}
 $version=(Get-Content $pkg -Raw|ConvertFrom-Json).version
 if($version -ne '0.3.9'){throw "Wrong runtime version: $version"}
 Write-Output "Isolated Desktop Commander $version verified. Shared bridge unchanged."
 exit 0
}
[void](New-Item -ItemType Directory -Force -Path $target)
Copy-Item (Join-Path $manifest 'package.json') (Join-Path $target 'package.json') -Force
Copy-Item (Join-Path $manifest 'package-lock.json') (Join-Path $target 'package-lock.json') -Force
Push-Location $target
try{
 & npm ci --ignore-scripts --no-fund --no-audit --loglevel=error
 if($LASTEXITCODE -ne 0){throw "npm ci failed with $LASTEXITCODE"}
}finally{Pop-Location}
$installed=(Get-Content $pkg -Raw|ConvertFrom-Json).version
if($installed -ne '0.3.9'){throw "Installed version mismatch: $installed"}
if(Test-Path $source){
 $shared=(Get-Content $source -Raw|ConvertFrom-Json).version
 Write-Output "Isolated runtime: $installed; pre-existing shared MTerm bridge: $shared (intentionally unchanged)."
}else{Write-Output "Isolated runtime: $installed; shared bridge not found."}
