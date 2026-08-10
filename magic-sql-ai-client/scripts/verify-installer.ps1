#requires -Version 5.1
<#
.SYNOPSIS
  MagicDB Studio Windows installer static regression checks.

.DESCRIPTION
  Per docs/windows-installer-final-implementation-spec-2026-07-21.md (v3) section 15.2.
  Validates package.json NSIS config and build/installer.nsh key constraints to
  guard against configuration regression.

  NOTE: static string checks only guard against regression. They do NOT replace
  the real installer black-box tests in v3 section 16 (no UAC, scope page hidden,
  no elevate.exe, D..Z disk pick, protected-directory blocking) which must run on
  a Windows VM / real machine.

  ASCII-only on purpose: Windows PowerShell 5.1 reads .ps1 in the system code page,
  so non-ASCII (Chinese) content in a non-BOM UTF-8 file breaks the parser.

.EXAMPLE
  powershell -NoProfile -File magic-sql-ai-client/scripts/verify-installer.ps1
#>
[CmdletBinding()]
param(
  [string]$ClientRoot
)

$ErrorActionPreference = 'Stop'

if (-not $ClientRoot) {
  $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
  $ClientRoot = (Resolve-Path (Join-Path $scriptDir '..')).Path
}
$failures = New-Object System.Collections.Generic.List[string]

function Assert-True {
  param([bool]$Condition, [string]$Message)
  if ($Condition) {
    Write-Host "  [PASS] $Message"
  } else {
    Write-Host "  [FAIL] $Message"
    $script:failures.Add($Message)
  }
}

Write-Host "MagicDB Studio installer static check"
Write-Host "Client root: $ClientRoot"

# --- package.json NSIS config ---
$pkgPath = Join-Path $ClientRoot 'package.json'
Assert-True (Test-Path $pkgPath) "package.json exists"
$pkg = Get-Content $pkgPath -Raw -Encoding UTF8 | ConvertFrom-Json
$nsis = $pkg.build.nsis

Write-Host ""
Write-Host "[NSIS config]"
Assert-True ($nsis.oneClick -eq $false)                          "oneClick = false (assisted wizard)"
Assert-True ($nsis.perMachine -eq $false)                        "perMachine = false (current user)"
Assert-True ($nsis.allowElevation -eq $false)                    "allowElevation = false (no elevation)"
Assert-True ($nsis.allowToChangeInstallationDirectory -eq $false) "allowToChangeInstallationDirectory = false (custom directory page)"
Assert-True ($nsis.packElevateHelper -eq $false)                 "packElevateHelper = false (no elevate.exe)"
Assert-True ($nsis.runAfterFinish -eq $false)                    "runAfterFinish = false (no auto-launch)"
Assert-True ($nsis.deleteAppDataOnUninstall -eq $false)          "deleteAppDataOnUninstall = false (keep data)"
Assert-True ($nsis.createDesktopShortcut -eq $true)              "createDesktopShortcut = true (fresh-install policy)"
Assert-True ($nsis.createStartMenuShortcut -eq $true)            "createStartMenuShortcut = true"
Assert-True ($nsis.include -eq 'build/installer.nsh')            "include = build/installer.nsh"

# --- EULA license (auto-discovered by electron-builder from build/) ---
$licensePath = Join-Path $ClientRoot 'build/license.txt'
Write-Host ""
Write-Host "[EULA license]"
Assert-True (Test-Path $licensePath) "build/license.txt exists (auto-inserted license page)"
if (Test-Path $licensePath) {
  $bytes = [System.IO.File]::ReadAllBytes($licensePath)
  $hasBom = ($bytes.Length -ge 3 -and $bytes[0] -eq 239 -and $bytes[1] -eq 187 -and $bytes[2] -eq 191)
  # Unicode NSIS MUI license page needs UTF-8 BOM to render Chinese correctly
  Assert-True $hasBom "license.txt is UTF-8 with BOM (required for NSIS Chinese rendering)"
  Assert-True ($bytes.Length -gt 100) "license.txt is non-empty"
}

# --- installer.nsh content ---
$nshPath = Join-Path $ClientRoot 'build/installer.nsh'
Write-Host ""
Write-Host "[installer.nsh]"
Assert-True (Test-Path $nshPath) "build/installer.nsh exists"
if (Test-Path $nshPath) {
  $nsh = Get-Content $nshPath -Raw -Encoding UTF8
  Assert-True ($nsh -match '!macro\s+customInstallMode')    "defines customInstallMode macro"
  Assert-True ($nsh -match '\$isForceCurrentInstall\s+"1"') "sets isForceCurrentInstall = 1 (hide scope page)"
  Assert-True ($nsh.Contains('!macro customPageAfterChangeDir')) "defines the custom directory page hook"
  Assert-True ($nsh.Contains('Page custom customDirectoryPageCreate customDirectoryPageLeave')) "uses a custom nsDialogs directory page"
  Assert-True ($nsh.Contains('${NSD_CreateDirRequest} 0 34u 78% 13u "$INSTDIR"')) "renders an editable installation directory"
  Assert-True ($nsh.Contains('${NSD_OnChange} $customDirectoryEdit customDirectoryEditChanged')) "normalizes manually entered drive roots immediately"
  Assert-True ($nsh.Contains('${NSD_OnClick} $customDirectoryBrowse customDirectoryBrowseClicked')) "normalizes folders selected from Browse"
  Assert-True ($nsh.Contains('StrCpy $R0 "$R2\magic-db\${APP_FILENAME}"')) "expands a drive root to magic-db and the application directory"
  Assert-True ($nsh.Contains('${NSD_SetText} $customDirectoryEdit "$R0"')) "shows the normalized full path in the installer UI"
  Assert-True ($nsh.Contains('Pop $INSTDIR')) "persists the visible full path as the actual installation directory"
  Assert-True (-not $nsh.Contains('NSD_CreateTimer')) "does not rely on timers unsupported by the built-in directory page"
  Assert-True ($nsh.Contains('StrCpy $INSTDIR "$R3\$R4"')) "repairs legacy D:folder registry paths to D:\folder"
  Assert-True ($nsh.Contains('StrCpy $INSTDIR "$7magic-db\MagicDB Studio"')) "builds fresh path from rooted drive value"
  Assert-True (-not $nsh.Contains('StrCpy $INSTDIR "$R6\magic-db\MagicDB Studio"')) "does not build a path directly from bare D:"
}

# --- result ---
Write-Host ""
if ($failures.Count -eq 0) {
  Write-Host "All static checks passed."
  Write-Host "Reminder: real installer black-box tests (no UAC / no elevate.exe / D..Z pick / protected-dir blocking) still required on Windows VM per v3 section 16."
  exit 0
} else {
  Write-Host "Static check FAILED: $($failures.Count) item(s)"
  foreach ($f in $failures) { Write-Host "  - $f" }
  exit 1
}
