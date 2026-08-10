[CmdletBinding()]
param(
    [switch]$NoStart
)

$ErrorActionPreference = 'Stop'
$clientRoot = (Resolve-Path (Join-Path $PSScriptRoot '../magic-sql-ai-client')).Path
if (-not (Test-Path (Join-Path $clientRoot 'package.json') -PathType Leaf)) {
    throw 'magic-sql-ai-client/package.json was not found.'
}
if (-not (Test-Path (Join-Path $clientRoot 'node_modules') -PathType Container)) {
    throw 'Frontend dependencies are missing. Run npm ci in magic-sql-ai-client first.'
}

Write-Output 'Frontend dependencies are ready.'
if ($NoStart) {
    exit 0
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw 'npm was not found. Install Node.js and npm, then run this script again.'
}

Push-Location $clientRoot
try {
    & npm run dev
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
