# 给 magic-test-sqlserver 容器灌入测试库和种子数据。
#
# mssql 官方镜像没有 initdb.d 机制，所以这一步不能自动化在 compose 里，只能容器起来后单独跑。
# 其余 5 个库都是首启自动初始化的，只有 SQL Server 需要这条。
#
#   docker compose -f docker-compose.test.yml --profile heavy up -d
#   .\scripts\testdb\seed-sqlserver.ps1
#
# 幂等：脚本本身用 IF NOT EXISTS 判断，重复执行不会重复插数据。

[CmdletBinding()]
param(
    [string]$Container = 'magic-test-sqlserver',
    [string]$SaPassword = 'Sample_Magic_2026',
    [int]$TimeoutSeconds = 180
)

$ErrorActionPreference = 'Stop'
$sqlFile = Join-Path $PSScriptRoot 'sqlserver-init.sql'
if (-not (Test-Path $sqlFile)) {
    throw "找不到种子脚本: $sqlFile"
}

$sqlcmd = '/opt/mssql-tools18/bin/sqlcmd'

Write-Host "等待 $Container 就绪 (最多 $TimeoutSeconds 秒)..." -ForegroundColor Cyan
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$ready = $false
while ((Get-Date) -lt $deadline) {
    docker exec $Container $sqlcmd -S 127.0.0.1 -U sa -P $SaPassword -C -b -Q 'SELECT 1' *> $null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 5
}

if (-not $ready) {
    Write-Error "SQL Server 在 $TimeoutSeconds 秒内没有就绪。先看 docker logs $Container"
    exit 1
}

Write-Host '执行种子脚本...' -ForegroundColor Cyan
Get-Content $sqlFile -Raw -Encoding UTF8 |
    docker exec -i $Container $sqlcmd -S 127.0.0.1 -U sa -P $SaPassword -C -b

if ($LASTEXITCODE -ne 0) {
    Write-Error "种子脚本执行失败，退出码 $LASTEXITCODE"
    exit $LASTEXITCODE
}

Write-Host 'SQL Server 测试库已就绪：magic_test.dbo.magic_users / magic_orders' -ForegroundColor Green
