# Magic-DB-AI 前端 E2E 自动化测试

> 覆盖前端主要功能路径。远程数据库不再内置连接信息，只有私有环境提供完整配置后才会 active；SQLite 始终使用私有根或系统临时目录。

## 测试架构

```
e2e/
├── config/
│   └── databases.ts              # 分层加载私有配置，未完整配置的远程数据库自动跳过
├── fixtures/
│   └── datasource.fixture.ts     # 数据源自动创建/清理 Fixture
├── helpers/
│   ├── ui-helpers.ts             # UI 交互辅助函数
│   └── api-helpers.ts            # API 调用辅助函数
├── tests/
│   ├── 01-connection.spec.ts     # 连接管理测试
│   ├── 02-workspace.spec.ts      # SQL 工作台测试（核心）
│   ├── 03-ai-assistant.spec.ts   # AI 助手测试
│   ├── 04-metadata.spec.ts       # 元数据测试
│   ├── 05-tools.spec.ts          # 工具中心测试
│   ├── 06-schema-compare.spec.ts # 结构对比测试
│   ├── 07-sql-history.spec.ts    # SQL 历史测试
│   └── 08-settings.spec.ts       # 设置中心测试
└── README.md
```

## 数据库配置口径

| 配置来源 | 优先级 | 说明 |
|---|---:|---|
| shell / CI `process.env` | 1 | 已存在变量永不被文件覆盖 |
| 主仓 `config/e2e.env` | 2 | **唯一权威明文配置**（实验环境批准入库），总表见仓库根 `TEST-CONNECTIONS.md` |
| `MAGIC_DB_PRIVATE_ROOT/config/e2e.env` | 3 | 仓库外私有配置，只能补充权威文件未定义的变量 |
| 仓库同级 `magic-db-ai-private/config/e2e.env` | 4 | 未指定私有根时自动发现 |
| `magic-sql-ai-client/.env.local` | 5 | 本机兼容入口 |
| `magic-sql-ai-client/.env` | 6 | 本机兼容入口 |
| 安全默认值 | 7 | 远程数据库全部 skip，SQLite 写入安全路径 |

远程数据库只有完整提供 `TEST_DB_<TYPE>_HOST`、`_DATABASE`、`_USER`、`_PASSWORD` 后才会进入 active 清单。显式空用户名或空密码仍视为有意配置；空主机或空数据库名始终视为不完整。TiDB、openGauss 和 Docker 待确认数据库还需显式设置对应的 `_SKIP=false`。

## 运行方式

### 前置条件

1. 启动前端开发服务器：`npm run dev`（端口 3000）
2. 启动后端服务（端口 18080）：

```powershell
cd ..\magic-sql-ai-server
mvn package -DskipTests
java -jar target\magic-sql-ai-server-1.0.0-boot.jar
```

3. 如果本地账号已初始化且设置了密码，运行 Playwright 前设置：

```powershell
$env:MAGIC_LOCAL_PASSWORD = "<local-password>"
```

### 运行全部测试

```bash
cd magic-sql-ai-client
npx playwright test
```

`05-tool-visual-layout` 与 `05-tool-visual-audit` 是视觉回归用例,依赖 `*-snapshots/` 下的基线截图。基线带
`-<browser>-<platform>` 后缀,只在生成它的平台上可复用,因此不随仓库分发。首次运行需要自己生成一份:

```bash
npx playwright test --config playwright.visual.config.ts --update-snapshots
```

生成后再跑 `npx playwright test` 即可;跳过这一步的话,这两个文件会在首次运行时报基线缺失。

### 运行指定模块

```bash
# 只运行工作台测试（核心功能）
npx playwright test 02-workspace

# 只运行连接管理测试
npx playwright test 01-connection

# 只运行 AI 助手测试
npx playwright test 03-ai-assistant
```

### 运行指定数据库类型的测试

```bash
# 只测试 MySQL
npx playwright test --grep "MySQL"

# 只测试 PostgreSQL
npx playwright test --grep "PostgreSQL"
```

### 运行指定浏览器

```bash
# Chromium
npx playwright test --project=chromium

# Firefox
npx playwright test --project=firefox

# WebKit
npx playwright test --project=webkit
```

### 调试模式

```bash
# UI 模式（可视化调试）
npx playwright test --ui

# 单文件调试
npx playwright test 02-workspace --headed --debug
```

### 环境变量

```powershell
# 指定后端 API 地址（默认 http://localhost:18080）
$env:TEST_BASE_URL = "http://127.0.0.1:18080"
npx playwright test

# 本地账号认证；global-setup 会用它登录，未初始化时会作为初始密码
$env:MAGIC_LOCAL_PASSWORD = "<local-password>"
npx playwright test

# 指定仓库外私有配置根
$env:MAGIC_DB_PRIVATE_ROOT = "<absolute-private-root>"
npx playwright test

# CI 模式（无头浏览器）
$env:CI = "true"
npx playwright test
```

数据库连接键名格式为 `TEST_DB_<TYPE>_<FIELD>`，例如 `TEST_DB_MYSQL_HOST`、`TEST_DB_MYSQL_PASSWORD`、`TEST_DB_DM_SKIP=false`。真实连接信息统一维护在主仓根 `config/e2e.env`（唯一权威明文配置，实验环境经负责人批准入库）；不要在测试代码或本目录另存第二份。环境变量存在但值为空字符串时会被视为有意设置为空。

### 深度真实库门（52/53/54）与 percona 预备

`52-mysql-object-lifecycle-real` / `53-mysql-data-tools-real` / `54-mysql-ops-real` 三个 spec 被
`testIgnore` 默认排除，且 spec 内部还有第二道开关；必须同时开两个环境变量才会真实执行：

```bash
INCLUDE_DEEP_REAL_SPECS=1 ENABLE_REAL_DB_TESTS=1 TEST_HEADLESS=1 \
  npx playwright test 52-mysql-object-lifecycle-real --project=chromium
```

它们**只复用持久化数据源**（不落测试连接），要求后端已存在与严格清单
`config/datasources.test-server.json` 中 `test-server-percona` 逐字段匹配的连接
（名称、dbType、host、port、database、username 全部一致），否则整条 RUNTIME BLOCKED 跳过。
新环境一次性预备（凭据取自 `config/e2e.env` 的 `MAGIC_TEST_SERVER_PERCONA_PASSWORD`）：

```bash
# 1. 建持久化连接（须在 global-setup 完成本地账号登录、后端 18080 就绪后）
curl -s -X POST http://localhost:18080/api/datasource -H "Content-Type: application/json" \
  -d '{"name":"test-server-percona","dbType":"Percona Server for MySQL","host":"<private-MySQL-host>",
       "port":13311,"databaseName":"magic_test","username":"magic","password":"<MAGIC_TEST_SERVER_PERCONA_PASSWORD>"}'

# 2. 54 的慢查询监控需要 magic 账号有 performance_schema 只读授权
#    （root 口令同容器配方，临时连接执行后即删）
GRANT SELECT ON performance_schema.* TO 'magic'@'%';
```

配套产品要求已就位：后端能力清单/监控/迁移评估均按 MySQL 家族放行 Percona
（`DbTypeEnum.fromName` 规范化），前端 `MYSQL_ROUTINE_TYPES` 含其显示名归一形态。

## 测试覆盖范围

### 工作台（02-workspace）— 重点覆盖

| 测试项 | 说明 |
|--------|------|
| 导航与布局 | 默认加载工作台、编辑器/对象树/结果面板/Tab栏 |
| 多 Tab 操作 | 新建、切换、关闭 Tab |
| SQL 执行 | MySQL/PostgreSQL/MariaDB/ClickHouse 多数据库 SELECT |
| 执行结果 | 列名、行数据、多 SQL 执行 |
| 分页功能 | 分页控件、页码切换 |
| 数据编辑 | 点击行、新增行按钮 |
| AI 面板 | 展开/折叠、输入区域 |
| 对象树 | 数据源展示、展开节点、右键菜单 |
| 快捷键 | Ctrl+Enter 执行 |
| 结果视图 | Grid/Tree/JSON/表单切换 |
| 导出 | 导出按钮存在 |

### 连接管理（01-connection）

| 测试项 | 说明 |
|--------|------|
| 导航与布局 | 连接中心页面、数据库类型图标 |
| 所有 active DB 类型生命周期 | 针对 `getActiveDatabases()` 中每种可用数据库进行新建、测试、编辑、删除完整生命周期验证 |
| 表格行操作按钮 | 收藏、打开工作台、测试连接、编辑、删除 |
| 顶部筛选与搜索 | 关键字搜索、清空搜索、刷新列表 |
| 导入导出 | 从 JDBC URL 导入、导入连接配置 JSON、导出全部连接为 JSON |
| 分组与标签 | 行内编辑连接分组和标签 |
| 动态字段 | 切换数据库类型时显示对应专属字段 |
| AI 默认参数 | 按数据库类型一键填充默认端口与用户名 |
| 行级右键菜单 | 打开工作台、测试连接、编辑、复制连接串、AI 连接诊断、删除 |

### AI 助手（03-ai-assistant）

| 测试项 | 说明 |
|--------|------|
| 导航与布局 | AI 助手页面、输入区域、生成按钮 |
| 提供商 | 获取 AI 提供商列表 |
| NL2SQL | MySQL/PostgreSQL 自然语言生成 SQL |
| SQL 解释 | SQL 解释功能 |
| SSE 流式 | 流式输出响应 |

### 元数据（04-metadata）

| 测试项 | 说明 |
|--------|------|
| API 测试 | 数据库列表、表列表、视图列表 |
| 对象树 | 展示数据库、展开节点 |

### 工具中心（05-tools）

| 测试项 | 说明 |
|--------|------|
| 导航与布局 | 工具分类、工具项 |
| 工具点击 | 打开对话框 |
| 工具记录 | API 获取记录列表 |

### 结构对比（06-schema-compare）

| 测试项 | 说明 |
|--------|------|
| 导航与布局 | 页面结构 |
| 数据源选择 | 选择后显示数据库 |

### SQL 历史（07-sql-history）

| 测试项 | 说明 |
|--------|------|
| 导航与布局 | 搜索区域、筛选条件 |
| 列表展示 | 历史记录 |
| 搜索 | 按关键词搜索 |
| API 验证 | 执行后历史增加 |

### 设置中心（08-settings）

| 测试项 | 说明 |
|--------|------|
| 导航与布局 | 设置项 |
| SQL 安全 | 守卫开关、只读模式 |
| API 验证 | 获取/更新安全设置 |
| 主题 | 主题切换选项 |

## 数据库配置修改

不要在 `e2e/config/databases.ts` 中写真实连接信息。需要新增或调整数据库时，编辑主仓根的 `config/e2e.env`（唯一权威口径），填写所需 `TEST_DB_*` 变量并提交；默认关闭的数据库在连通性确认后再设置对应的 `_SKIP=false`。

```powershell
$env:MAGIC_DB_PRIVATE_ROOT = "<absolute-private-root>"
npx playwright test --grep "DM8"
```

## 注意事项

1. **测试隔离**：每个测试通过 API 创建独立的数据源，测试结束后自动清理
2. **超时设置**：SQL 执行和元数据查询默认超时 30-60 秒
3. **并行控制**：数据库测试串行执行（`fullyParallel: false`），避免连接冲突
4. **失败重试**：CI 环境自动重试 2 次，本地重试 1 次
5. **视频/截图**：失败时自动保存截图和视频到 `e2e/report/`

## 自动化测试集合索引（维护补充）

> 详细维护规范见：`docs/automation-test-suite-guide.md`。

| 集合 | 文件/命令 | 覆盖重点 |
| --- | --- | --- |
| 冒烟 | `npx playwright test e2e/tests/00-smoke.spec.ts` | 应用启动、主路由、关键页面可达 |
| 连接管理 | `npx playwright test e2e/tests/01-connection.spec.ts` | 数据源新增、编辑、测试连接、删除 |
| 工作台 | `npx playwright test e2e/tests/02-workbench-*.spec.ts` | SQL 编辑、对象树、结果表、表设计器、工具弹窗 |
| AI 助手 | `npx playwright test e2e/tests/03-ai-assistant.spec.ts` | AI 面板、SQL 生成/解释/修复入口 |
| 元数据 | `npx playwright test e2e/tests/04-metadata.spec.ts` | 库表视图函数过程触发器等元数据读取 |
| 工具中心 | `npx playwright test e2e/tests/05-tools.spec.ts e2e/tests/05-tool-core-*.spec.ts` | 工具卡片、工具弹窗、结构/数据/运维/AI 工具入口 |
| 结构对比 | `npx playwright test e2e/tests/06-schema-compare.spec.ts` | 两库结构差异、同步 SQL 预览 |
| SQL 历史 | `npx playwright test e2e/tests/07-sql-history.spec.ts` | SQL 执行历史查询、复制、跳转工作台 |
| 结构变更追踪 | 建议新增 `e2e/tests/07-schema-change-history.spec.ts` | 基于 SQL 历史的 DDL 查询、风险展示、复制、导出 |
| 设置中心 | `npx playwright test e2e/tests/08-settings.spec.ts` | 主题、快捷键、模型和系统设置 |

### 结构变更追踪推荐执行

```bash
cd magic-sql-ai-client
npx playwright test e2e/tests/05-tool-core-structure.spec.ts e2e/tests/07-sql-history.spec.ts
# 新增用例后：
npx playwright test e2e/tests/07-schema-change-history.spec.ts
```

结构变更追踪阶段 1 的测试边界：仅验证本系统 SQL 工具成功记录的 DDL，不验证外部客户端或数据库后台执行的真实结构变更。
