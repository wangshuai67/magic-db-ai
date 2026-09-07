#Requires -Version 5.1
<#
.SYNOPSIS
    一键运行 MagicDB Studio 后端、前端、API 与浏览器自动化测试。
.DESCRIPTION
    运行后端 Maven 单元/集成测试（Kafka 默认关闭）、前端 typecheck 与 Vitest、Python API
    回归测试，以及 Playwright E2E 测试，并输出汇总。

    执行契约：Maven、Vitest、typecheck 与默认 hermetic E2E 都会各运行一次；普通非零退出会被记录，
    后续仍可运行的步骤继续执行。Maven/package 或 readiness 失败只阻止依赖真实后端的 Python/real
    E2E；中断退出码会立即停止后续步骤。脚本最终返回按执行顺序遇到的第一个非零退出码。

    E2E 模式默认为 Hermetic，调用 npm run test:e2e:ci，不依赖 Maven、后端或 Python。
    Real 模式复用脚本启动的后端，并默认只跑 chromium project；需要跨浏览器时用
    -E2EProject 覆盖。Skip 模式才把 E2E 记为 SKIPPED；兼容参数 -SkipE2E 等价于 Skip。

    默认 hermetic E2E 缺 npm、node_modules 或 e2e 套件时记为 FAIL 并给出安装提示，避免假绿。
    Python profile 没有配置文件时仍显式 SKIPPED；汇总中 SKIPPED 与 PASS 分开。
.PARAMETER TestEnv
    Python 回归使用的 profile。local 读仓库内 config/python-local.env（对应
    docker-compose.test.yml 起的容器）；office / home 只从仓库外
    MAGIC_DB_PRIVATE_ROOT\config 读取，真实内网配置不进仓库。
    参数名没取 -Env，是因为 $Env 会和 PowerShell 的 Env: provider 命名空间混淆。
.PARAMETER E2EMode
    Hermetic（默认）运行 mock API 的 Chromium UI 门禁；Real 运行真实后端 E2E；Skip 显式跳过。
.PARAMETER E2EProject
    Real 模式使用的 Playwright project，默认 chromium；Hermetic 模式忽略此参数。
.EXAMPLE
    .\scripts\test-all.ps1
.EXAMPLE
    docker compose -f docker-compose.test.yml up -d
    .\scripts\test-all.ps1 -TestEnv local -E2EMode Real
.EXAMPLE
    .\scripts\test-all.ps1 -E2EMode Skip
.EXAMPLE
    .\scripts\test-all.ps1 -SkipE2E
.EXAMPLE
    .\scripts\test-all.ps1 -E2EMode Real -E2EProject firefox
#>
param(
    [string]$KafkaBootstrapServers = "",
    [switch]$SkipKafka,
    [switch]$SkipE2E,
    [ValidateSet("Hermetic", "Real", "Skip")]
    [string]$E2EMode = "Hermetic",
    [string]$E2EProject = "chromium",
    [ValidateSet("local", "office", "home")]
    [string]$TestEnv = "",
    [Parameter(DontShow = $true)]
    [string]$BackendReadyUri = "http://localhost:18080/api/datasource/list",
    [Parameter(DontShow = $true)]
    [ValidateRange(1, 3600)]
    [int]$ReadinessAttempts = 60,
    [Parameter(DontShow = $true)]
    [ValidateRange(0, 60000)]
    [int]$ReadinessDelayMilliseconds = 1000
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$effectiveE2EMode = if ($SkipE2E) { "Skip" } else { $E2EMode }

$kafkaParameterConfigured = $PSBoundParameters.ContainsKey("KafkaBootstrapServers") -and
    -not [string]::IsNullOrWhiteSpace($KafkaBootstrapServers)
$kafkaEnvironmentRequested = [string]::Equals(
    $env:MAGIC_TEST_KAFKA_ENABLED,
    "true",
    [System.StringComparison]::OrdinalIgnoreCase
)
$kafkaEnvironmentConfigured = $kafkaEnvironmentRequested -and
    -not [string]::IsNullOrWhiteSpace($env:MAGIC_TEST_KAFKA_BOOTSTRAP_SERVERS)
if (-not $kafkaParameterConfigured -and $kafkaEnvironmentConfigured) {
    $KafkaBootstrapServers = $env:MAGIC_TEST_KAFKA_BOOTSTRAP_SERVERS
}
$kafkaEnabled = if (-not $SkipKafka -and ($kafkaParameterConfigured -or $kafkaEnvironmentConfigured)) {
    "true"
} else {
    "false"
}
if ($kafkaEnabled -eq "false") {
    $KafkaBootstrapServers = ""
}
$env:MAGIC_TEST_KAFKA_ENABLED = $kafkaEnabled
$env:MAGIC_TEST_KAFKA_BOOTSTRAP_SERVERS = $KafkaBootstrapServers
$backendDir = Join-Path $root "magic-sql-ai-server"
$frontendDir = Join-Path $root "magic-sql-ai-client"
$logFile = Join-Path $root "test-results.log"

# Python profile：命令行 > 已有 MAGIC_TEST_ENV > 默认 local。
# 默认取 local 而不是 office，是为了让没有私有配置的克隆也能靠 docker-compose.test.yml 跑起来。
$pythonProfile = if (-not [string]::IsNullOrWhiteSpace($TestEnv)) {
    $TestEnv
} elseif (-not [string]::IsNullOrWhiteSpace($env:MAGIC_TEST_ENV)) {
    $env:MAGIC_TEST_ENV.Trim().ToLowerInvariant()
} else {
    "local"
}

function Get-PythonProfileConfigPath {
    param([Parameter(Mandatory = $true)][string]$Profile)

    # 顺序要和 tests/config.py 的 _private_config_candidates 一致。
    if (-not [string]::IsNullOrWhiteSpace($env:MAGIC_TEST_CONFIG_FILE)) {
        if (Test-Path -LiteralPath $env:MAGIC_TEST_CONFIG_FILE) { return $env:MAGIC_TEST_CONFIG_FILE }
    }
    if (-not [string]::IsNullOrWhiteSpace($env:MAGIC_DB_PRIVATE_ROOT)) {
        $candidate = Join-Path $env:MAGIC_DB_PRIVATE_ROOT "config\python-$Profile.env"
        if (Test-Path -LiteralPath $candidate) { return $candidate }
    }
    $sibling = Join-Path (Split-Path -Parent $root) "magic-db-ai-private\config\python-$Profile.env"
    if (Test-Path -LiteralPath $sibling) { return $sibling }
    if ($Profile -eq "local") {
        $inRepo = Join-Path $root "config\python-local.env"
        if (Test-Path -LiteralPath $inRepo) { return $inRepo }
    }
    return $null
}

$e2eSuiteDir = Join-Path $frontendDir "e2e"
$nodeModulesDir = Join-Path $frontendDir "node_modules"

function Write-LogLine {
    param(
        [Parameter(ValueFromPipeline = $true)]
        [AllowEmptyString()]
        [string]$Line
    )

    process {
        $Line | Out-File -FilePath $logFile -Encoding utf8 -Append
        Write-Host $Line
    }
}

function Write-Result($name, $exitCode) {
    $status = if ($exitCode -eq 0) { "PASS" } else { "FAIL" }
    "$name : $status (exit=$exitCode)" | Write-LogLine
}

$script:skippedLayers = [System.Collections.ArrayList]::new()

function Write-SkippedResult($name, $reason) {
    [void]$script:skippedLayers.Add($name)
    "$name : SKIPPED ($reason)" | Write-LogLine
}

function Get-OverallExitCode($currentExitCode, $candidateExitCode) {
    if ($currentExitCode -ne 0) { return [int]$currentExitCode }
    return [int]$candidateExitCode
}

function Test-InterruptedExitCode($exitCode) {
    return ($exitCode -eq 130) -or ($exitCode -eq -1073741510)
}

function Invoke-CommandWithExitCode {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Command,
        [string[]]$Arguments = @(),
        [Parameter(Mandatory = $true)]
        [string]$WorkingDirectory
    )

    $locationPushed = $false
    try {
        Push-Location $WorkingDirectory
        $locationPushed = $true

        # Reset immediately before invocation so a command-not-found exception cannot reuse a stale code.
        $global:LASTEXITCODE = 0
        try {
            & $Command @Arguments | Out-Host
        } catch {
            $caughtExitCode = [int]$global:LASTEXITCODE
            if ($caughtExitCode -eq 0) {
                Write-Host "      Failed to invoke '$Command': $($_.Exception.Message)"
                return 1
            }
            return $caughtExitCode
        }

        return [int]$global:LASTEXITCODE
    } finally {
        if ($locationPushed) { Pop-Location }
    }
}

function Wait-BackendReady {
    param(
        [Parameter(Mandatory = $true)]
        [string]$Uri,
        [Parameter(Mandatory = $true)]
        [int]$Attempts,
        [Parameter(Mandatory = $true)]
        [int]$DelayMilliseconds
    )

    for ($i = 0; $i -lt $Attempts; $i++) {
        if ($DelayMilliseconds -gt 0) {
            Start-Sleep -Milliseconds $DelayMilliseconds
        }
        try {
            $response = Invoke-RestMethod -Uri $Uri -TimeoutSec 5
            if ($response.code -eq 200) { return $true }
        } catch {
            # A failed probe is expected while the backend is booting.
        }
    }
    return $false
}

function Stop-OwnedBackendProcess($process) {
    if ($null -eq $process) { return }

    $ownedPid = $process.Id
    $stillRunning = Get-Process -Id $ownedPid -ErrorAction SilentlyContinue
    if ($null -ne $stillRunning) {
        Stop-Process -Id $ownedPid -Force -ErrorAction SilentlyContinue
    }
}

$overall = 0
$backendProc = $null
$logInitialized = $false

try {
    "Test run started at $(Get-Date -Format o)" | Set-Content -Path $logFile -Encoding utf8
    "Execution contract: Maven, Vitest, typecheck, and enabled E2E each run once; ordinary failures are recorded and runnable later steps continue; backend prerequisite failures block only Python/real E2E; skipped != passed; first nonzero exit wins." | Write-LogLine
    $logInitialized = $true

    # 1. Backend unit/integration tests and package (Kafka is opt-in).
    $kafkaDescription = if ($kafkaEnabled -eq "true") {
        "including Kafka at $KafkaBootstrapServers"
    } else {
        "with Kafka disabled"
    }
    Write-Host "[1/6] Running backend Maven tests $kafkaDescription..."
    $mavenArgs = @(
        "package",
        "-B",
        "-q",
        "-Dkafka.it.enabled=$kafkaEnabled",
        "-Dkafka.it.bootstrapServers=$KafkaBootstrapServers"
    )
    $mvnExit = Invoke-CommandWithExitCode -Command "mvn" -Arguments $mavenArgs -WorkingDirectory $backendDir
    Write-Result "Backend Maven tests + package (Kafka=$kafkaEnabled, bootstrap=$KafkaBootstrapServers)" $mvnExit
    $overall = Get-OverallExitCode $overall $mvnExit
    if (Test-InterruptedExitCode $mvnExit) {
        throw [System.OperationCanceledException]::new("Maven was interrupted (exit=$mvnExit)")
    }

    # 2. Frontend unit tests. This intentionally runs even when Maven failed.
    Write-Host "[2/6] Running frontend Vitest tests..."
    $npmTestExit = Invoke-CommandWithExitCode -Command "npm" -Arguments @("test") -WorkingDirectory $frontendDir
    Write-Result "Frontend Vitest tests" $npmTestExit
    $overall = Get-OverallExitCode $overall $npmTestExit
    if (Test-InterruptedExitCode $npmTestExit) {
        throw [System.OperationCanceledException]::new("Vitest was interrupted (exit=$npmTestExit)")
    }

    # 3. TypeScript check is independent from Maven and Vitest outcomes.
    Write-Host "[3/6] Running frontend TypeScript check..."
    $typecheckExit = Invoke-CommandWithExitCode -Command "npm" -Arguments @("run", "typecheck") -WorkingDirectory $frontendDir
    Write-Result "Frontend TypeScript check" $typecheckExit
    $overall = Get-OverallExitCode $overall $typecheckExit
    if (Test-InterruptedExitCode $typecheckExit) {
        throw [System.OperationCanceledException]::new("TypeScript check was interrupted (exit=$typecheckExit)")
    }

    # 4. Prepare the real backend for Python and, when selected, real E2E.
    $backendReady = $false
    $backendFailureReason = ""
    if ($mvnExit -ne 0) {
        $backendFailureReason = "Maven package failed"
        Write-Result "Backend startup for dependent tests (package unavailable)" $mvnExit
    } else {
        Write-Host "[4/6] Starting backend for Python/real E2E tests..."
        $jar = Get-ChildItem -Path (Join-Path $backendDir "target\magic-sql-ai-server-*-boot.jar") -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $jar) {
            $backendFailureReason = "boot jar missing"
            Write-Result "Backend startup for dependent tests (boot jar missing)" 1
            $overall = Get-OverallExitCode $overall 1
        } elseif (-not (Get-Command "java" -ErrorAction SilentlyContinue)) {
            $backendFailureReason = "java not on PATH"
            Write-Host "      Java not found on PATH; cannot start the backend."
            Write-Result "Backend startup for dependent tests (java unavailable)" 1
            $overall = Get-OverallExitCode $overall 1
        } else {
            try {
                $backendProc = Start-Process -FilePath "java" -ArgumentList "-jar", $jar.FullName -PassThru -WindowStyle Hidden
                "Backend process started : PID=$($backendProc.Id)" | Write-LogLine
                $backendReady = Wait-BackendReady -Uri $BackendReadyUri -Attempts $ReadinessAttempts -DelayMilliseconds $ReadinessDelayMilliseconds
            } catch {
                $backendFailureReason = "backend process failed to start: $($_.Exception.Message)"
            }

            if ($backendReady) {
                Write-Result "Backend startup for dependent tests" 0
            } else {
                if ([string]::IsNullOrWhiteSpace($backendFailureReason)) {
                    $backendFailureReason = "backend readiness timeout"
                }
                Write-Result "Backend startup for dependent tests ($backendFailureReason)" 1
                $overall = Get-OverallExitCode $overall 1
            }
        }
    }

    # 5. Python API tests require the real backend, but never gate hermetic E2E execution.
    if (-not $backendReady) {
        Write-SkippedResult "Python API tests" $backendFailureReason
    } else {
        Write-Host "[5/6] Running Python API regression tests (profile=$pythonProfile)..."
        $pyCmd = $null
        foreach ($candidate in @("python", "py")) {
            if (Get-Command $candidate -ErrorAction SilentlyContinue) {
                $pyCmd = $candidate
                break
            }
        }

        $profileConfig = Get-PythonProfileConfigPath -Profile $pythonProfile
        $pythonExit = 0
        if (-not $pyCmd) {
            $pythonExit = 1
            Write-Host "      Neither 'python' nor 'py' found on PATH; Python API tests CANNOT RUN."
            Write-Result "Python API tests (no interpreter on PATH)" $pythonExit
        } elseif (-not $profileConfig) {
            $hint = if ($pythonProfile -eq "local") {
                "expected config\python-local.env in the repo; start containers with docker compose -f docker-compose.test.yml up -d"
            } else {
                "expected config\python-$pythonProfile.env under MAGIC_DB_PRIVATE_ROOT (real internal config never lives in this repo)"
            }
            Write-Host "      No config for profile '$pythonProfile'; $hint"
            Write-SkippedResult "Python API tests" "no config for profile '$pythonProfile' ($hint)"
        } else {
            "Python profile config : $profileConfig" | Write-LogLine
            $env:MAGIC_TEST_ENV = $pythonProfile
            $pythonExit = Invoke-CommandWithExitCode -Command $pyCmd `
                -Arguments @("-m", "tests.run_all", "--env", $pythonProfile) -WorkingDirectory $root

            # run_all.py exit codes: 0=all passed, 1=failed, 2=no passes, 3=some skipped.
            if ($pythonExit -eq 3) {
                Write-Result "Python API tests ($pyCmd, profile=$pythonProfile) - INCOMPLETE (some tests skipped)" $pythonExit
            } else {
                Write-Result "Python API tests ($pyCmd, profile=$pythonProfile)" $pythonExit
            }
        }
        $overall = Get-OverallExitCode $overall $pythonExit
        if (Test-InterruptedExitCode $pythonExit) {
            throw [System.OperationCanceledException]::new("Python API tests were interrupted (exit=$pythonExit)")
        }
    }

    # 6. Hermetic E2E is standalone; real E2E alone depends on backend readiness.
    if ($effectiveE2EMode -eq "Skip") {
        $skipReason = if ($SkipE2E) { "-SkipE2E (maps to -E2EMode Skip)" } else { "-E2EMode Skip" }
        Write-Host "[6/6] Skipping Playwright E2E tests ($skipReason)."
        Write-SkippedResult "Playwright E2E tests" $skipReason
    } else {
        $e2eUnavailableReason = $null
        if (-not (Get-Command "npm" -ErrorAction SilentlyContinue)) {
            $e2eUnavailableReason = "npm not on PATH; install Node.js 18+ and run npm install in magic-sql-ai-client"
        } elseif (-not (Test-Path -LiteralPath $nodeModulesDir -PathType Container)) {
            $e2eUnavailableReason = "node_modules missing; run npm install in magic-sql-ai-client"
        } elseif (-not (Test-Path -LiteralPath $e2eSuiteDir -PathType Container)) {
            $e2eUnavailableReason = "e2e suite missing at $e2eSuiteDir; use a complete source checkout"
        } elseif ($effectiveE2EMode -eq "Real" -and -not (Get-Command "npx" -ErrorAction SilentlyContinue)) {
            $e2eUnavailableReason = "npx not on PATH; reinstall Node.js/npm"
        }

        if ($e2eUnavailableReason) {
            Write-Host "[6/6] Playwright E2E tests cannot run: $e2eUnavailableReason"
            Write-Result "Playwright E2E tests ($effectiveE2EMode prerequisites)" 1
            $overall = Get-OverallExitCode $overall 1
        } elseif ($effectiveE2EMode -eq "Hermetic") {
            Write-Host "[6/6] Running hermetic Playwright UI gate..."
            $e2eExit = Invoke-CommandWithExitCode -Command "npm" -Arguments @("run", "test:e2e:ci") -WorkingDirectory $frontendDir
            Write-Result "Playwright E2E tests (Hermetic)" $e2eExit
            $overall = Get-OverallExitCode $overall $e2eExit
            if (Test-InterruptedExitCode $e2eExit) {
                throw [System.OperationCanceledException]::new("Hermetic Playwright E2E tests were interrupted (exit=$e2eExit)")
            }
        } elseif (-not $backendReady) {
            Write-Host "[6/6] Real Playwright E2E tests cannot run: $backendFailureReason"
            Write-Result "Playwright E2E tests (Real, project=$E2EProject)" 1
            $overall = Get-OverallExitCode $overall 1
        } else {
            Write-Host "[6/6] Running real Playwright E2E tests (project=$E2EProject)..."
            if ([string]::IsNullOrWhiteSpace($env:MAGIC_LOCAL_PASSWORD)) {
                Write-Host "      MAGIC_LOCAL_PASSWORD not set; leaving it unset for test-level authentication skips"
            }
            $e2eExit = Invoke-CommandWithExitCode -Command "npx" -Arguments @("playwright", "test", "--project=$E2EProject") -WorkingDirectory $frontendDir
            Write-Result "Playwright E2E tests (Real, project=$E2EProject)" $e2eExit
            $overall = Get-OverallExitCode $overall $e2eExit
            if (Test-InterruptedExitCode $e2eExit) {
                throw [System.OperationCanceledException]::new("Real Playwright E2E tests were interrupted (exit=$e2eExit)")
            }
        }
    }
} catch {
    if ($overall -eq 0) { $overall = 1 }
    $failureName = if ($_.Exception -is [System.OperationCanceledException]) { "Test run interrupted" } else { "Test orchestration error" }
    if ($logInitialized) {
        Write-Result "$failureName ($($_.Exception.Message))" $overall
    } else {
        Write-Host "$failureName (exit=$overall): $($_.Exception.Message)"
    }
} finally {
    # Ownership is the Start-Process return value, never whichever process happens to own port 18080.
    Stop-OwnedBackendProcess $backendProc

    $summary = @("")
    if ($script:skippedLayers.Count -gt 0) {
        # 跳过不等于通过：把跳过的层单独列一行，避免 exit 0 被读成"全绿"。
        $summary += "Skipped layers ($($script:skippedLayers.Count)): $($script:skippedLayers -join ', ')"
        $summary += "Skipped is NOT passed - see the SKIPPED lines above for the reason."
    }
    $summary += @(
        "Overall exit code: $overall",
        "Test run finished at $(Get-Date -Format o)"
    )
    if ($logInitialized) {
        try {
            $summary | Write-LogLine
        } catch {
            $summary | Write-Host
            Write-Host "Failed to append test summary: $($_.Exception.Message)"
        }
    } else {
        $summary | Write-Host
    }
}

exit $overall
