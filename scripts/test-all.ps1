#Requires -Version 5.1
<#
.SYNOPSIS
    一键运行 MagicDB Studio 三层自动化测试。
.DESCRIPTION
    运行后端 Maven 单元/集成测试（Kafka 默认关闭）、前端 Vitest 单元测试，启动后端后运行
    Python API 回归测试与 Playwright E2E 测试，并输出汇总。

    执行契约：Maven 与 Vitest 始终各运行一次，以便一次获得两层结果；普通非零退出会被记录，
    后续仍可运行的步骤继续执行。Maven/package 或 readiness 失败会阻止依赖后端的 Python/E2E；
    中断退出码会立即停止后续步骤。脚本最终返回按执行顺序遇到的第一个非零退出码。

    E2E 默认只跑 chromium project：三个 project 全跑会把碰真实数据库的用例放大三倍，
    对回归没有额外收益。需要跨浏览器时用 -E2EProject 覆盖。

    缺依赖时一律显式 SKIPPED，不会假装通过：E2E 套件不存在（公开仓库不含 e2e/）就跳过 E2E；
    -Env 对应的 profile 没有配置文件就跳过 Python 层。汇总里 SKIPPED 与 PASS 是分开的。
.PARAMETER TestEnv
    Python 回归使用的 profile。local 读仓库内 config/python-local.env（对应
    docker-compose.test.yml 起的容器）；office / home 只从仓库外
    MAGIC_DB_PRIVATE_ROOT\config 读取，真实内网配置不进仓库。
    参数名没取 -Env，是因为 $Env 会和 PowerShell 的 Env: provider 命名空间混淆。
.EXAMPLE
    .\scripts\test-all.ps1
.EXAMPLE
    docker compose -f docker-compose.test.yml up -d
    .\scripts\test-all.ps1 -TestEnv local
.EXAMPLE
    .\scripts\test-all.ps1 -KafkaBootstrapServers 127.0.0.1:9092
.EXAMPLE
    .\scripts\test-all.ps1 -SkipE2E
.EXAMPLE
    .\scripts\test-all.ps1 -E2EProject firefox
#>
param(
    [string]$KafkaBootstrapServers = "",
    [switch]$SkipKafka,
    [switch]$SkipE2E,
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

# 公开仓库不含 e2e/ 套件，此时 Playwright 层显式跳过而不是报错。
$e2eSuiteDir = Join-Path $frontendDir "e2e"
$e2eSuiteAvailable = Test-Path -LiteralPath $e2eSuiteDir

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
    "Execution contract: Maven and Vitest both run; ordinary failures are recorded and runnable later steps continue; backend prerequisite failures block Python/E2E; first nonzero exit wins." | Write-LogLine
    $logInitialized = $true

    # 1. Backend unit/integration tests and package (Kafka is opt-in)
    $kafkaDescription = if ($kafkaEnabled -eq "true") {
        "including Kafka at $KafkaBootstrapServers"
    } else {
        "with Kafka disabled"
    }
    Write-Host "[1/5] Running backend Maven tests $kafkaDescription..."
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
    Write-Host "[2/5] Running frontend Vitest tests..."
    $npmTestExit = Invoke-CommandWithExitCode -Command "npm" -Arguments @("test") -WorkingDirectory $frontendDir
    Write-Result "Frontend Vitest tests" $npmTestExit
    $overall = Get-OverallExitCode $overall $npmTestExit
    if (Test-InterruptedExitCode $npmTestExit) {
        throw [System.OperationCanceledException]::new("Vitest was interrupted (exit=$npmTestExit)")
    }

    if ($mvnExit -ne 0) {
        Write-Result "Backend startup for Python tests (package unavailable)" $mvnExit
        Write-SkippedResult "Python API tests" "Maven package failed"
        Write-SkippedResult "Playwright E2E tests" "Maven package failed"
    } else {
        # 3. Start only the backend package produced by step 1.
        Write-Host "[3/5] Starting backend for Python API tests..."
        $jar = Get-ChildItem -Path (Join-Path $backendDir "target\magic-sql-ai-server-*-boot.jar") -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $jar) {
            Write-Result "Backend startup for Python tests (boot jar missing)" 1
            $overall = Get-OverallExitCode $overall 1
            Write-SkippedResult "Python API tests" "boot jar missing"
            Write-SkippedResult "Playwright E2E tests" "boot jar missing"
        } else {
            $backendProc = Start-Process -FilePath "java" -ArgumentList "-jar", $jar.FullName -PassThru -WindowStyle Hidden
            "Backend process started : PID=$($backendProc.Id)" | Write-LogLine

            $ready = Wait-BackendReady -Uri $BackendReadyUri -Attempts $ReadinessAttempts -DelayMilliseconds $ReadinessDelayMilliseconds
            if (-not $ready) {
                Write-Result "Backend startup for Python tests (readiness timeout)" 1
                $overall = Get-OverallExitCode $overall 1
                Write-SkippedResult "Python API tests" "backend readiness timeout"
                Write-SkippedResult "Playwright E2E tests" "backend readiness timeout"
            } else {
                Write-Result "Backend startup for Python tests" 0

                # 4. Python API tests
                Write-Host "[4/5] Running Python API regression tests (profile=$pythonProfile)..."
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

                    # run_all.py 退出码：0=全过, 1=有失败, 2=无通过, 3=有跳过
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

                # 5. Playwright E2E tests reuse the backend started above.
                if ($SkipE2E) {
                    Write-Host "[5/5] Skipping Playwright E2E tests (-SkipE2E)."
                    Write-SkippedResult "Playwright E2E tests" "-SkipE2E"
                } elseif (-not $e2eSuiteAvailable) {
                    Write-Host "[5/5] Skipping Playwright E2E tests: no e2e suite at $e2eSuiteDir."
                    Write-SkippedResult "Playwright E2E tests" "e2e suite not present in this checkout"
                } else {
                    Write-Host "[5/5] Running Playwright E2E tests (project=$E2EProject)..."
                    if ([string]::IsNullOrWhiteSpace($env:MAGIC_LOCAL_PASSWORD)) {
                        Write-Host "      MAGIC_LOCAL_PASSWORD not set; leaving it unset for test-level authentication skips"
                    }
                    $e2eExit = Invoke-CommandWithExitCode -Command "npx" -Arguments @("playwright", "test", "--project=$E2EProject") -WorkingDirectory $frontendDir
                    Write-Result "Playwright E2E tests (project=$E2EProject)" $e2eExit
                    $overall = Get-OverallExitCode $overall $e2eExit
                    if (Test-InterruptedExitCode $e2eExit) {
                        throw [System.OperationCanceledException]::new("Playwright E2E tests were interrupted (exit=$e2eExit)")
                    }
                }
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
