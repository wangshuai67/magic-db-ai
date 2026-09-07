# 完整测试执行指南

## 前置条件

### 0. 安装自动化测试依赖

根 Python 测试只需要 `requirements-test.txt` 声明的第三方依赖；前端测试还需要 Chromium：

```powershell
python -m pip install -r requirements-test.txt
cd magic-sql-ai-client
npm ci
npx playwright install chromium
cd ..
```

Playwright 分三类：hermetic mock 全部后端 API，是默认 PR/CI Chromium 门禁；real 使用真实后端、
数据库和本地认证；visual 使用平台相关截图基线，不属于默认门禁。

### 1. 后端服务配置

**添加数据库驱动**（已完成）:
- ✅ MongoDB JDBC Driver (4.11.1)
- ✅ TDengine JDBC Driver (3.2.5)

**配置 DeepSeek AI**:

配置环境变量后使用仓库启动脚本（推荐）：
```powershell
# Windows PowerShell（从仓库根目录运行）
.\scripts\start-backend.ps1
```

或手动设置环境变量:
```powershell
$env:AI_MODEL_BASE_URL = "https://api.deepseek.com"
$env:AI_MODEL_NAME = "deepseek-chat"
$env:AI_MODEL_API_KEY = "<your-api-key>"
```

然后启动后端:
```powershell
cd magic-sql-ai-server
mvn package -DskipTests
java -jar target\magic-sql-ai-server-1.0.0-boot.jar
```

### 2. 编译后端

```bash
cd magic-sql-ai-server
mvn clean package -DskipTests
```

### 3. 启动前端

```bash
cd magic-sql-ai-client
npm run dev
```

### 4. 本地账号密码

应用首次启动会要求设置本地管理员账号与密码；若已设置过密码，进入界面时需要输入密码。

- **Python API 测试**（`tests/*.py`）直接调用后端接口，**不需要**输入界面密码。
- **hermetic E2E** mock 后端 API，**不需要**本地认证。
- **real E2E** 需要先完成本地认证。运行前请设置环境变量：

```powershell
# Windows PowerShell
$env:MAGIC_LOCAL_PASSWORD = "1234"
```

如果本地账号尚未初始化，该密码会作为初始密码写入；如果已经初始化且设置了密码，则 real E2E 会用该密码登录。

### 5. Python 真实数据库私有配置

公共仓库不保存真实数据库地址、用户名、密码或数据源 ID。`tests.config` 按以下优先级加载
仓库外 env overlay，并且不会覆盖进程中已经存在的环境变量：

1. `MAGIC_TEST_CONFIG_FILE` 指定的文件；
2. `MAGIC_DB_PRIVATE_ROOT/config/python-<profile>.env`；
3. 仓库同级 `magic-db-ai-private/config/python-<profile>.env`。

`profile` 由 `MAGIC_TEST_ENV=office|home` 选择。示例私有 env 文件：

```dotenv
ENABLE_REAL_DB_TESTS=1
MAGIC_TEST_MYSQL_DS_ID=<private-datasource-id>
MAGIC_TEST_MYSQL_HOST=db.example.internal
MAGIC_TEST_MYSQL_DATABASE=<private-database>
MAGIC_TEST_MYSQL_USERNAME=<private-username>
MAGIC_TEST_MYSQL_PASSWORD=<private-password>
MAGIC_TEST_SERVER_DATABASES_FILE=<private-config-dir>/test-databases-office.json
MAGIC_TEST_MULTI_DB_CONFIG_FILE=<private-config-dir>/test-databases-home.json
MAGIC_TEST_KAFKA_ENABLED=true
MAGIC_TEST_KAFKA_BOOTSTRAP_SERVERS=kafka.example.internal:9092
```

未加载私有配置时，真实数据库、多库和 Kafka 测试会明确标记为 unavailable/skip；
`tests.run_all` 不会自动设置 `ENABLE_REAL_DB_TESTS=1`。

---

## 测试执行步骤

### 一键入口（推荐）

默认使用 hermetic Chromium UI；real 才依赖真实后端、数据库和认证，只有显式 skip 记为 `SKIPPED`：

```powershell
.\scripts\test-all.ps1 -E2EMode Hermetic
.\scripts\test-all.ps1 -E2EMode Real -E2EProject chromium
.\scripts\test-all.ps1 -E2EMode Skip
```

```bash
./scripts/test-all.sh --e2e-mode hermetic
./scripts/test-all.sh --e2e-mode real --e2e-project chromium
./scripts/test-all.sh --e2e-mode skip
```

统一入口运行后端 Maven、前端 typecheck/Vitest、按环境可用性执行的 Python API 回归，以及
Playwright UI，并把汇总写入 `test-results.log`。普通失败不会阻止仍可独立运行的后续步骤。
单独执行默认 UI 门禁可运行 `cd magic-sql-ai-client && npm run test:e2e:ci`。

### 步骤 1: 导入测试数据库

```bash
cd <checkout-dir>
python -m tests.test_server_databases
```

需先在私有 env 中配置 `MAGIC_TEST_SERVER_DATABASES_FILE`。未配置时模块明确跳过；
已配置时，导入数量与验证范围以私有 JSON 清单为准。

### 步骤 2: 运行 AI 功能测试

```bash
python -m tests.test_full_with_ai
```

**测试内容**:
1. AI 提供商列表
2. NL2SQL 生成（同步）
3. NL2SQL 生成（SSE 流式）
4. SQL 解释（同步）
5. SQL 解释（SSE 流式）
6. 完整回归测试（可选）

**预期结果**:
- AI 提供商: 1 个（DeepSeek）
- NL2SQL: 3/3 测试用例通过
- SQL 解释: 2/2 测试用例通过

### 步骤 3: 运行完整回归测试

```bash
python -m tests.run_all
```

**测试覆盖**以 `tests/run_all.py` 的 `MODULES` 列表为准，不维护容易失真的固定模块数；执行后会自动生成 `tests/bugs/bug_report_YYYY-MM-DD_HHMMSS.md`。

历史文档中的固定测试项数和通过数只代表当时快照，不作为当前验收口径。

---

## 测试场景

### 场景 1: 基础功能验证

**目标**: 验证核心功能正常工作

```bash
# 1. 数据源连接
python -m tests.01_connection.test_datasource

# 2. SQL 执行
python -m tests.02_workspace.test_sql_execute

# 3. 元数据查询
python -m tests.03_metadata.test_databases
python -m tests.03_metadata.test_tables
```

### 场景 2: AI 功能验证

**目标**: 验证 DeepSeek AI 集成

```bash
# 1. AI 提供商
python -m tests.04_ai.test_providers

# 2. NL2SQL
python -m tests.04_ai.test_generate_sql

# 3. SQL 解释
python -m tests.04_ai.test_explain_sql
```

### 场景 3: 数据工具验证

**目标**: 验证数据同步、对比、传输功能

```bash
# 1. 结构对比
python -m tests.05_data_tools.test_schema_compare

# 2. 数据同步
python -m tests.05_data_tools.test_sync

# 3. 数据传输
python -m tests.05_data_tools.test_data_transfer
```

### 场景 4: 多数据库类型验证

**目标**: 验证不同数据库类型的兼容性

**测试数据库**由 `MAGIC_TEST_SERVER_DATABASES_FILE` 或
`MAGIC_TEST_MULTI_DB_CONFIG_FILE` 指向的仓库外 JSON 清单决定，公共文档不记录真实端点。

**测试项**:
1. 连接测试
2. 数据库列表查询
3. 表列表查询
4. 表详情查询
5. SQL 执行
6. DDL 导出

---

## 问题排查

### 问题 1: 后端启动失败

**症状**: 端口 18080 无响应

**排查**:
```bash
# 检查端口占用
netstat -ano | findstr 18080

# 查看后端日志
tail -f magic-sql-ai-server/logs/spring.log
```

**解决**:
- 检查 Java 版本（需要 Java 17）
- 检查 H2 数据库文件权限
- 检查环境变量配置

### 问题 2: AI 功能不可用

**症状**: AI API 返回 500 错误

**排查**:
```bash
# 检查环境变量
echo $AI_MODEL_API_KEY

# 测试 DeepSeek API
curl -X POST https://api.deepseek.com/v1/chat/completions \
  -H "Authorization: Bearer <your-api-key>" \
  -H "Content-Type: application/json" \
  -d '{"model":"deepseek-chat","messages":[{"role":"user","content":"Hello"}]}'
```

**解决**:
- 确认 API key 正确
- 确认网络可访问 DeepSeek API
- 使用启动脚本重启后端

### 问题 3: 数据库连接失败

**症状**: 连接测试返回失败

**排查**:
```bash
# 使用私有配置中的目标主机和端口，不要把真实值写回公共文档
ping <private-db-host>
telnet <private-db-host> <private-db-port>
```

**解决**:
- 检查数据库服务是否运行
- 检查防火墙规则
- 检查用户名密码
- 检查数据库驱动是否安装

### 问题 4: 元数据查询超时

**症状**: ClickHouse 元数据查询超时

**排查**:
```bash
# 使用私有配置中的 ClickHouse HTTP 端点
curl "http://<private-clickhouse-host>:<private-clickhouse-port>/?query=SELECT+*+FROM+system.databases"
```

**解决**:
- 增加超时时间（application.yml）
- 优化查询语句
- 检查数据库负载

---

## 测试报告

### 自动生成报告

测试完成后，报告自动生成在:
```
tests/bugs/bug_report_YYYY-MM-DD_HHMMSS.md
```

### 手动生成报告

```bash
# 查看最新测试报告
ls -lt tests/bugs/ | head -5

# 查看报告内容
cat tests/bugs/bug_report_2026-04-24_*.md
```

### 报告内容

- 测试统计（通过/失败/跳过）
- 失败测试详情
- Bug 状态变化（NEW/OPEN/FIXED）
- 测试环境信息
- 建议修复方案

---

## 性能测试

### 大数据量测试

```bash
# 导入大数据量 CSV
python -m tests.05_data_tools.test_import_data

# 测试 Oracle 分页方言
python -m tests.02_workspace.test_oracle_pagination
```

### 并发测试

```bash
# 使用 Apache Bench
ab -n 1000 -c 10 http://localhost:18080/api/datasource/list

# 使用 JMeter
jmeter -n -t tests/performance/load_test.jmx -l results.jtl
```

---

## 持续集成

CI provider 只需调用仓库统一入口，不在本指南维护 provider 专用配置。Linux runner 同样运行
hermetic Chromium UI，不应因为没有桌面显示环境而跳过；Playwright 使用 headless Chromium。

```bash
python3 -m pip install -r requirements-test.txt
cd magic-sql-ai-client && npm ci && npx playwright install chromium && cd ..
./scripts/test-all.sh --e2e-mode hermetic
```

也可单独执行 UI 门禁：

```bash
cd magic-sql-ai-client
npm run test:e2e:ci
```

门禁必须保留原始非零退出码。缺少 Node、`node_modules`、E2E 套件或 Chromium 时应修复环境，
不能把默认 hermetic UI 改成跳过；只有调用方显式选择 `--e2e-mode skip` 才记为 `SKIPPED`。
