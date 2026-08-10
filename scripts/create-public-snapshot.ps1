[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'Medium')]
param(
  [string]$Destination,
  [string]$SourceRoot,
  [switch]$AssertGitParity
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$OutputEncoding = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom

$scriptRoot = [System.IO.Path]::GetFullPath($PSScriptRoot)
if ([string]::IsNullOrWhiteSpace($SourceRoot)) {
  $SourceRoot = Split-Path -Parent $scriptRoot
}
$source = [System.IO.Path]::GetFullPath($SourceRoot).TrimEnd('\', '/')
if ([string]::IsNullOrWhiteSpace($Destination)) {
  $Destination = Join-Path (Split-Path -Parent $source) 'magic-db-ai-public'
}
$destinationRoot = [System.IO.Path]::GetFullPath($Destination).TrimEnd('\', '/')
$manifestPath = Join-Path $scriptRoot 'public-snapshot-manifest.json'
$verifierPath = Join-Path $scriptRoot 'verify-public-snapshot.mjs'

if (-not (Test-Path -LiteralPath $source -PathType Container)) {
  throw "Source root does not exist: $source"
}
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
  throw "Snapshot policy manifest is missing: $manifestPath"
}
if (-not (Test-Path -LiteralPath $verifierPath -PathType Leaf)) {
  throw "Snapshot verifier is missing: $verifierPath"
}

$sourceBoundary = $source + [System.IO.Path]::DirectorySeparatorChar
$destinationBoundary = $destinationRoot + [System.IO.Path]::DirectorySeparatorChar
if ($destinationRoot.Equals($source, [System.StringComparison]::OrdinalIgnoreCase) -or
    $destinationBoundary.StartsWith($sourceBoundary, [System.StringComparison]::OrdinalIgnoreCase) -or
    $sourceBoundary.StartsWith($destinationBoundary, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw 'Source and destination must not be the same directory or contain one another.'
}

if (Test-Path -LiteralPath $destinationRoot) {
  if (-not (Test-Path -LiteralPath $destinationRoot -PathType Container)) {
    throw "Destination exists and is not a directory: $destinationRoot"
  }
  if (Get-ChildItem -LiteralPath $destinationRoot -Force | Select-Object -First 1) {
    throw "Destination is not empty; refusing to overwrite: $destinationRoot"
  }
}

$policy = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$defaultDeniedExtensions = @('.log', '.out', '.trace', '.network', '.zip', '.webm')
$defaultDeniedPathSegments = @('logs', 'coverage')

function Convert-ToSnapshotPath {
  param([Parameter(Mandatory = $true)][string]$FullPath)

  $resolved = [System.IO.Path]::GetFullPath($FullPath)
  if (-not $resolved.StartsWith($sourceBoundary, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Path escapes source root: $resolved"
  }
  return $resolved.Substring($sourceBoundary.Length).Replace('\', '/')
}

function Test-PrefixMatch {
  param([string]$RelativePath, [string]$Prefix)

  $candidate = $RelativePath.ToLowerInvariant()
  $normalizedPrefix = $Prefix.Replace('\', '/').Trim('/').ToLowerInvariant()
  if ($normalizedPrefix.EndsWith('-')) { return $candidate.StartsWith($normalizedPrefix) }
  return $candidate -eq $normalizedPrefix -or $candidate.StartsWith($normalizedPrefix + '/')
}

function Test-SnapshotDenied {
  param([Parameter(Mandatory = $true)][string]$RelativePath)

  $normalized = $RelativePath.Replace('\', '/').TrimStart('/')
  $lower = $normalized.ToLowerInvariant()
  $segments = $lower.Split('/')

  foreach ($segment in @($policy.deny.pathSegments) + $defaultDeniedPathSegments) {
    if ($segments -contains ([string]$segment).ToLowerInvariant()) { return $true }
  }
  foreach ($prefix in $policy.deny.pathPrefixes) {
    if (Test-PrefixMatch -RelativePath $normalized -Prefix ([string]$prefix)) { return $true }
  }
  foreach ($exactPath in $policy.deny.exactPaths) {
    if ($lower -eq ([string]$exactPath).Replace('\', '/').TrimStart('/').ToLowerInvariant()) { return $true }
  }

  $leaf = [System.IO.Path]::GetFileName($normalized)
  foreach ($fileName in $policy.deny.fileNames) {
    if ($leaf.Equals([string]$fileName, [System.StringComparison]::OrdinalIgnoreCase)) { return $true }
  }
  foreach ($pattern in $policy.deny.fileNamePatterns) {
    if ($leaf -like [string]$pattern) { return $true }
  }
  foreach ($pattern in $policy.deny.pathPatterns) {
    if ($normalized -like [string]$pattern) { return $true }
  }
  foreach ($suffix in $policy.deny.suffixes) {
    if ($lower.EndsWith(([string]$suffix).ToLowerInvariant())) { return $true }
  }
  foreach ($extension in @($policy.deny.extensions) + $defaultDeniedExtensions) {
    if ($lower.EndsWith(([string]$extension).ToLowerInvariant())) { return $true }
  }
  if ($leaf -match '(?i)\.(?:log|out|trace|network)(?:\.\d+)?$') { return $true }
  return $false
}

function Test-SnapshotAllowed {
  param([Parameter(Mandatory = $true)][string]$RelativePath)

  $normalized = $RelativePath.Replace('\', '/').TrimStart('/')
  $lower = $normalized.ToLowerInvariant()
  foreach ($exactPath in $policy.allow.files) {
    if ($lower -eq ([string]$exactPath).Replace('\', '/').TrimStart('/').ToLowerInvariant()) { return $true }
  }
  foreach ($directory in $policy.allow.directories) {
    if (Test-PrefixMatch -RelativePath $normalized -Prefix ([string]$directory)) { return $true }
  }
  return $false
}

function Get-GitSnapshotCandidates {
  $startInfo = New-Object System.Diagnostics.ProcessStartInfo
  $startInfo.FileName = 'git'
  $startInfo.Arguments = "-C `"$source`" -c core.quotepath=false ls-files --cached --others --exclude-standard -z --"
  $startInfo.UseShellExecute = $false
  $startInfo.CreateNoWindow = $true
  $startInfo.RedirectStandardOutput = $true
  $startInfo.RedirectStandardError = $true
  $startInfo.StandardOutputEncoding = New-Object System.Text.UTF8Encoding($false)
  $startInfo.StandardErrorEncoding = New-Object System.Text.UTF8Encoding($false)

  $process = New-Object System.Diagnostics.Process
  $process.StartInfo = $startInfo
  try {
    [void]$process.Start()
    $stdout = $process.StandardOutput.ReadToEnd()
    $stderr = $process.StandardError.ReadToEnd()
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) {
      throw "Unable to enumerate Git snapshot candidates: $stderr"
    }
    return @($stdout.Split([char[]]@([char]0), [System.StringSplitOptions]::RemoveEmptyEntries))
  } finally {
    $process.Dispose()
  }
}

$gitCandidates = @(Get-GitSnapshotCandidates)
$selectedByPath = @{}
$excludedPaths = New-Object System.Collections.Generic.List[string]
foreach ($gitRelativePath in $gitCandidates) {
  $candidatePath = [string]$gitRelativePath
  if ([string]::IsNullOrWhiteSpace($candidatePath) -or [System.IO.Path]::IsPathRooted($candidatePath)) { continue }
  $candidate = Join-Path $source $candidatePath.Replace('/', [System.IO.Path]::DirectorySeparatorChar)
  if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
  $file = Get-Item -LiteralPath $candidate -Force
  if (($file.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { continue }

  $relativePath = Convert-ToSnapshotPath -FullPath $file.FullName
  if (-not (Test-SnapshotAllowed -RelativePath $relativePath)) { $excludedPaths.Add($relativePath); continue }
  if (Test-SnapshotDenied -RelativePath $relativePath) { $excludedPaths.Add($relativePath); continue }
  $selectedByPath[$relativePath.ToLowerInvariant()] = [pscustomobject]@{
    RelativePath = $relativePath
    FullName = $file.FullName
    Length = $file.Length
  }
}

$selectedFiles = @($selectedByPath.Values | Sort-Object RelativePath)
if ($selectedFiles.Count -eq 0) {
  throw 'Snapshot policy selected no files.'
}
$totalBytes = ($selectedFiles | Measure-Object -Property Length -Sum).Sum
if ($null -eq $totalBytes) { $totalBytes = 0 }

# When the source root is itself the public repository, Git contents must equal
# snapshot contents. The snapshot policy only filters which files get copied; it
# cannot stop 'git push' from publishing a tracked file. Any drift means a file
# bypasses the publication gate and reaches the public remote unverified.
# NOTE: keep this file ASCII-only - it has no BOM, so PowerShell 5.1 would
# misparse non-ASCII bytes as ANSI.
if ($AssertGitParity) {
  # The summary file is generated into the snapshot after the copy, so it is an
  # output rather than a snapshot input. Tracking it in Git is expected.
  $summaryRelative = ([string]$policy.summaryFile).Replace('\', '/').TrimStart('/').ToLowerInvariant()
  $unexpected = @($excludedPaths | Where-Object { $_.ToLowerInvariant() -ne $summaryRelative })
} else {
  $unexpected = @()
}
if ($unexpected.Count -gt 0) {
  $excludedPaths = $unexpected
  $preview = @($excludedPaths | Sort-Object | Select-Object -First 20)
  $message = @(
    "Git/snapshot parity check failed: $($excludedPaths.Count) Git-tracked file(s) are excluded from the snapshot.",
    'These files never reach the verifier, yet git push would publish them.',
    'Fix by removing them from Git or adding them to the snapshot policy allow-list:'
  ) + ($preview | ForEach-Object { "  $_" })
  if ($excludedPaths.Count -gt $preview.Count) {
    $message += "  ... and $($excludedPaths.Count - $preview.Count) more"
  }
  throw ($message -join [Environment]::NewLine)
}

$operation = "Create public snapshot with $($selectedFiles.Count) files ($totalBytes bytes)"
if (-not $PSCmdlet.ShouldProcess($destinationRoot, $operation)) {
  Write-Output "Public snapshot plan validated: $($selectedFiles.Count) files, $totalBytes bytes."
  return
}

$destinationPreviouslyExisted = Test-Path -LiteralPath $destinationRoot -PathType Container
$destinationParent = Split-Path -Parent $destinationRoot
$destinationLeaf = Split-Path -Leaf $destinationRoot
[System.IO.Directory]::CreateDirectory($destinationParent) | Out-Null
$temporaryRoot = Join-Path $destinationParent ".$destinationLeaf.snapshot-$([Guid]::NewGuid().ToString('N')).tmp"
$removedEmptyDestination = $false

try {
  [System.IO.Directory]::CreateDirectory($temporaryRoot) | Out-Null
  foreach ($file in $selectedFiles) {
    $targetPath = Join-Path $temporaryRoot $file.RelativePath.Replace('/', [System.IO.Path]::DirectorySeparatorChar)
    [System.IO.Directory]::CreateDirectory((Split-Path -Parent $targetPath)) | Out-Null
    Copy-Item -LiteralPath $file.FullName -Destination $targetPath
  }

  $summary = [ordered]@{
    schemaVersion = 1
    policyVersion = [int]$policy.schemaVersion
    generatedAtUtc = [DateTime]::UtcNow.ToString('o')
    fileCount = $selectedFiles.Count
    totalBytes = [int64]$totalBytes
    policySha256 = (Get-FileHash -LiteralPath $manifestPath -Algorithm SHA256).Hash.ToLowerInvariant()
  }
  $summaryPath = Join-Path $temporaryRoot ([string]$policy.summaryFile)
  $summary | ConvertTo-Json | Set-Content -LiteralPath $summaryPath -Encoding UTF8

  & node $verifierPath $temporaryRoot
  if ($LASTEXITCODE -ne 0) {
    throw "Public snapshot verification failed with exit code $LASTEXITCODE."
  }

  if (Test-Path -LiteralPath $destinationRoot) {
    if (-not $destinationPreviouslyExisted) {
      throw "Destination appeared while the snapshot was being verified; refusing to overwrite: $destinationRoot"
    }
    if (-not (Test-Path -LiteralPath $destinationRoot -PathType Container) -or
        (Get-ChildItem -LiteralPath $destinationRoot -Force | Select-Object -First 1)) {
      throw "Destination is no longer an empty directory; refusing to overwrite: $destinationRoot"
    }
    [System.IO.Directory]::Delete($destinationRoot, $false)
    $removedEmptyDestination = $true
  }

  [System.IO.Directory]::Move($temporaryRoot, $destinationRoot)
  $temporaryRoot = $null
} catch {
  $failure = $_
  if ($temporaryRoot -and (Test-Path -LiteralPath $temporaryRoot)) {
    Remove-Item -LiteralPath $temporaryRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
  if ($removedEmptyDestination -and -not (Test-Path -LiteralPath $destinationRoot)) {
    [System.IO.Directory]::CreateDirectory($destinationRoot) | Out-Null
  }
  throw $failure
}

Write-Output "Public snapshot created and verified: $($selectedFiles.Count) files, $totalBytes bytes."
