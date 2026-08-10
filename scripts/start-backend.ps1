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

# Optional private environment overlay. The public repository never contains
# secrets; when a private root is configured, KEY=VALUE lines from
# <privateRoot>/config/backend.env are loaded into this process. Existing
# process environment variables always win, so an explicit shell export or
# CI secret is never overwritten by the file.
if (-not [string]::IsNullOrWhiteSpace($privateRoot)) {
    $backendEnvFile = Join-Path $privateRoot 'config/backend.env'
    if (Test-Path $backendEnvFile -PathType Leaf) {
        $loadedKeys = New-Object Collections.Generic.List[string]
        foreach ($line in [IO.File]::ReadAllLines($backendEnvFile)) {
            $entry = $line.Trim()
            if ($entry.Length -eq 0 -or $entry.StartsWith('#')) { continue }
            $separator = $entry.IndexOf('=')
            if ($separator -lt 1) { continue }
            $key = $entry.Substring(0, $separator).Trim()
            $value = $entry.Substring($separator + 1).Trim()
            if ($value.Length -ge 2 -and (
                    ($value.StartsWith('"') -and $value.EndsWith('"')) -or
                    ($value.StartsWith("'") -and $value.EndsWith("'")))) {
                $value = $value.Substring(1, $value.Length - 2)
            }
            if ($value.Length -eq 0) { continue }
            if (-not [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($key))) { continue }
            Set-Item -Path ("env:{0}" -f $key) -Value $value
            $loadedKeys.Add($key) | Out-Null
        }
        if ($loadedKeys.Count -gt 0) {
            Write-Output ("Private backend.env: loaded {0} variable(s) ({1}); values hidden." -f $loadedKeys.Count, ($loadedKeys -join ', '))
        }
    }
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
