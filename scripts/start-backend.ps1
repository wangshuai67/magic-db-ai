[CmdletBinding()]
param(
    [switch]$NoStart
)

$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$privateRoot = $env:MAGIC_DB_PRIVATE_ROOT

if ([string]::IsNullOrWhiteSpace($privateRoot)) {
    $siblingPrivateRoot = Join-Path (Split-Path -Parent $repositoryRoot) 'magic-db-ai-private'
    if (Test-Path (Join-Path $siblingPrivateRoot 'README.md') -PathType Leaf) {
        $privateRoot = (Resolve-Path $siblingPrivateRoot).Path
        $env:MAGIC_DB_PRIVATE_ROOT = $privateRoot
    }
}

if ([string]::IsNullOrWhiteSpace($privateRoot)) {
    $runtimeRoot = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.magic-sql-ai/dev'
} else {
    $runtimeRoot = Join-Path $privateRoot 'runtime'
}

$directories = [ordered]@{
    Data = Join-Path $runtimeRoot 'server-data'
    Logs = Join-Path $runtimeRoot 'logs'
    Backups = Join-Path $runtimeRoot 'backups'
    Exports = Join-Path $runtimeRoot 'exports'
    Drivers = Join-Path $runtimeRoot 'drivers'
}

foreach ($directory in $directories.Values) {
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
}

$secretFile = Join-Path $directories.Data 'datasource-secret'
$legacySecretFile = Join-Path $repositoryRoot 'magic-sql-ai-server/.dev-secret'
$resolvedSecret = $env:MAGIC_SQL_AI_DATASOURCE_SECRET
$persistResolvedSecret = $false
if ([string]::IsNullOrWhiteSpace($resolvedSecret)) {
    if (Test-Path $secretFile -PathType Leaf) {
        $resolvedSecret = [IO.File]::ReadAllText($secretFile).Trim()
    }

    if ([string]::IsNullOrWhiteSpace($resolvedSecret) -and (Test-Path $legacySecretFile -PathType Leaf)) {
        $resolvedSecret = [IO.File]::ReadAllText($legacySecretFile).Trim()
        $persistResolvedSecret = -not [string]::IsNullOrWhiteSpace($resolvedSecret)
    }

    if ([string]::IsNullOrWhiteSpace($resolvedSecret)) {
        $bytes = New-Object byte[] 32
        $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
        try {
            $generator.GetBytes($bytes)
        } finally {
            $generator.Dispose()
        }
        $resolvedSecret = [Convert]::ToBase64String($bytes)
        $persistResolvedSecret = $true
    }

    if ($persistResolvedSecret) {
        $utf8NoBom = New-Object Text.UTF8Encoding($false)
        [IO.File]::WriteAllText($secretFile, $resolvedSecret, $utf8NoBom)
    }
}

$env:MAGIC_SQL_AI_DATASOURCE_SECRET = $resolvedSecret
$env:MAGIC_SQL_AI_DATA_DIR = $directories.Data
$env:MAGIC_SQL_AI_LOG_DIR = $directories.Logs
$env:MAGIC_SQL_AI_BACKUP_DIR = $directories.Backups
$env:MAGIC_SQL_AI_EXPORT_DIR = $directories.Exports
$env:MAGIC_SQL_AI_DRIVER_DIR = $directories.Drivers

Write-Output 'Backend environment is ready (secret value hidden).'
Write-Output ("Runtime root: {0}" -f $runtimeRoot)
if ([string]::IsNullOrWhiteSpace($privateRoot)) {
    Write-Output 'Private overlay: not configured; using the user profile runtime directory.'
} else {
    Write-Output 'Private overlay: configured through MAGIC_DB_PRIVATE_ROOT.'
}

if ($NoStart) {
    exit 0
}

if (-not (Get-Command mvn -ErrorAction SilentlyContinue)) {
    throw 'Maven was not found. Install Maven or add mvn to PATH, then run this script again.'
}

$serverRoot = Join-Path $repositoryRoot 'magic-sql-ai-server'
Push-Location $serverRoot
try {
    & mvn spring-boot:run
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
