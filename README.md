<div align="center">

<img src="https://magic-db.ssssssss.org/assets/logo.png" width="96" alt="MagicDB Studio" />

# MagicDB Studio

### 让传统数据库工作台，进入 AI 协同时代

**你描述意图，AI 完成剩下的。**

37 种数据源 · 全平台桌面客户端 · 凭据本地加密 · 数据不出本机

[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg)](https://magic-db.ssssssss.org/download.html)
[![Data Sources](https://img.shields.io/badge/Data%20Sources-37-brightgreen.svg)](#支持的数据源)
[![AI](https://img.shields.io/badge/AI-OpenAI%20%7C%20DeepSeek%20%7C%20Qwen-8A2BE2.svg)](#一ai-协同你描述意图它落地)
[![MCP](https://img.shields.io/badge/MCP-Server%20Ready-orange.svg)](#八mcp-服务把你的数据库接给任意-ai-客户端)
[![i18n](https://img.shields.io/badge/i18n-中文%20%7C%20English-informational.svg)](#十设置与个性化)

**简体中文** · **[English](README_EN.md)**

**[⬇ 下载客户端](https://magic-db.ssssssss.org/download.html)** ·
**[🌐 官网与截图](https://magic-db.ssssssss.org)** ·
**[📖 文档](https://magic-db.ssssssss.org/docs.html)** ·
**[📝 更新日志](CHANGELOG.md)**

<img src="https://magic-db.ssssssss.org/screenshots/02-workbench/workbench-overview.png" alt="MagicDB Studio 工作台" width="880" />

</div>

---

## 目录

- [这个工具是做什么的](#这个工具是做什么的)
- [它解决了什么问题](#它解决了什么问题)
- [核心能力全景](#核心能力全景)
- [支持的数据源](#支持的数据源)
- [界面一览](#界面一览)
- [下载与安装](#下载与安装)
- [从源码运行](#从源码运行)
- [快捷键](#快捷键)
- [数据与隐私](#数据与隐私)
- [能力边界与已知限制](#能力边界与已知限制)
- [路线图](#路线图)
- [参与贡献](#参与贡献)
- [许可证](#许可证)

---

## 这个工具是做什么的

MagicDB Studio 是一款 **AI 原生的数据库工作台**。它把"连接数据库、写 SQL、查数据、管结构、做运维"这五件事收进一个桌面客户端，并用 AI 接管其中最耗时的部分：

- 你**用中文描述需求**，它生成贴合真实表结构的 SQL；
- 你**直接对数据提问**，它自动取数、分析并生成图表与结论；
- 你**描述业务场景**，它设计规范表结构并产出建表 DDL；
- 你**遇到慢查询**，它结合执行计划诊断瓶颈、给出索引建议与改写方案。

与"在侧边栏塞一个聊天框"的做法不同，AI 在 MagicDB Studio 里是**贴着操作现场**的：编辑器里 `Ctrl+K` 直接生成、选中一段 SQL 弹出迷你工具栏、结果集下方内嵌洞察面板、执行计划页一键解读。你不需要把表结构复制粘贴给模型——当前连接的 Schema 会被自动抽取并作为上下文附带。

## 它解决了什么问题

| 过去的做法 | 用 MagicDB Studio |
| --- | --- |
| 记不全 SQL 语法，翻文档、查搜索引擎 | 自然语言直接生成，流式输出、即改即跑 |
| 写 SQL 前反复翻表结构、对字段名 | AI 自动读取当前连接的 Schema，生成即贴合真实口径 |
| 每个数据库装一个客户端，七八个工具来回切 | 37 种数据源统一接入，一个工作台管全部 |
| 跨库搬数据靠手写脚本、人工对数 | 数据同步 / 对比 / 传输内置，行级比对、差异脚本自动生成 |
| 排查慢查询靠经验猜 | 可视化执行计划 + AI 诊断，瓶颈定位到具体索引与改写建议 |
| 让 AI 助手读数据库要自己写胶水层 | 内置 MCP 服务，任意 MCP 客户端直连你的库 |
| 工具要配环境、依赖一堆 | 桌面端开箱即用，凭据本地加密，数据不出本机 |

---

## 核心能力全景

### 一、AI 协同：你描述意图，它落地

<img src="https://magic-db.ssssssss.org/screenshots/10-website/ai-qa-sql-result.png" alt="AI 问数" width="820" />

**AI 全部就位的能力**（真实调用大模型，非占位）：

| 能力 | 说明 |
| --- | --- |
| **NL2SQL 生成** | 中文描述 → 可执行 SQL，SSE 流式逐 token 输出，自动附带当前库表结构 |
| **SQL 解释** | 任意 SQL 逐段拆解讲清语义、连接关系与潜在坑点 |
| **SQL 优化** | 结合表结构与执行成本给出改写方案 |
| **SQL 修复** | 报错 SQL 直接贴进来，定位语法/语义错误并给出修正版 |
| **方言改写** | MySQL ↔ PostgreSQL ↔ Oracle ↔ SQL Server 等方言互转 |
| **AI 设计表** | 描述业务场景 → 规范表结构 + 建表 DDL（含索引与约束建议） |
| **AI 问数** | 对结果集直接提问，自动分析并出图表与结论 |
| **AI 洞察面板** | 结果区内嵌，读懂当前结果集并解释数据含义 |
| **AI 下一步 SQL** | 基于当前结果推荐下一步查询，可复制/插入编辑器（不自动执行） |
| **执行计划解读** | 专用接口解析 EXPLAIN，讲清慢在哪一步 |
| **索引建议生成** | 产出索引 DDL，并说明预期收益与写入成本 |
| **风险解释** | 高危 SQL 执行前解释影响面，配合安全守卫与人工确认 |
| **Monaco 内联补全** | 编辑器内 AI 补全（含防抖 / 取消 / 缓存 / 限流） |
| **生成规则推断** | 数据生成器里按列名列类型自动推断造数规则 |
| **AI 使用统计** | `/ai-metrics` 页面看 KPI、功能分布、供应商分布与补全命中情况 |

**四个贴近操作现场的入口**：

- `Ctrl+K` **Prompt Bar** —— 编辑器内直接唤起生成，不切窗口
- **选中 SQL 迷你工具栏** —— 划词即出 解释 / 优化 / 改写 / 风险
- **Monaco 右键 AI 分组** —— 编辑器原生右键菜单里的 AI 动作
- **对象树右键 AI** —— 表结构 AI 体检、字段注释生成

**多模型可切换**：OpenAI / DeepSeek / 阿里通义千问，以及任意 OpenAI 兼容网关。多轮会话可追问，会话本地持久化，供应商与密钥在设置中集中管理。

### 二、SQL 工作台：IDE 级编辑体验

<img src="https://magic-db.ssssssss.org/screenshots/02-workbench/object-tree-expanded.png" alt="对象树" width="820" />

- **多 Tab 并行**：最多 20 个 Tab，每个 Tab 独立 SQL / 连接 / 撤销栈，互不干扰
- **智能编辑**：语法高亮、Schema 感知补全（真实表名列名）、SQL 格式化、语法校验、代码片段
- **执行控制**：`Ctrl+Enter` 执行当前语句、`Ctrl+Shift+Enter` / `F5` 执行全部；多语句按分号拆分逐条执行并显示进度
- **服务端分页**：offset/limit 分页 + 独立取总行数，大表不再一次性拉爆内存
- **四种结果视图**：Grid 表格 / Tree 展开 / JSON / 单行表单（上下条导航）
- **结果集在线编辑**：inserted / updated / deleted 三态标记，批量提交；有主键走主键 WHERE，无主键自动注入虚拟主键 `__vpk` 并二次确认
- **导出**：CSV / JSON / SQL INSERT / Excel / PDF
- **执行历史**：关键词 + 状态 + 日期范围检索，点击一键回填编辑器

### 三、元数据与对象管理

- **完整对象树**：数据库 / Schema / 表 / 视图 / 函数 / 存储过程 / 触发器
- **表详情**：列、索引、外键、CHECK 约束、触发器、表选项一屏看全
- **表设计器**：可视化维护列定义、索引、外键（ON DELETE / ON UPDATE）、CHECK 约束、表选项；支持 MySQL Engine/Charset/Collation 与 PG Tablespace/Fillfactor；DDL 预览可切「变更/全量」，多方言引用差异自动处理
- **存储过程 / 函数源码管理**：Oracle、SQL Server 支持查看+编辑+预览；MySQL / PostgreSQL / MariaDB / TiDB / openGauss 支持查看。SQL Server 走 `CREATE OR ALTER` 并用状态机处理 `GO` 批分隔符；PostgreSQL 同名重载按参数签名精确定位；MySQL 系自动剥离 `DEFINER` 避免跨环境权限报错
- **元数据缓存**：8 类缓存分级 TTL，重复浏览不反复打库，支持前缀清理
- **模式变更历史**：结构改动留痕可追溯

### 四、数据工具

<img src="https://magic-db.ssssssss.org/screenshots/04-data-tools/data-sync.png" alt="数据同步" width="820" />

| 工具 | 能做什么 |
| --- | --- |
| **数据同步** | 比对源/目标库结构差异（ADD / DROP / MODIFY），生成并执行同步脚本，配置可存为 Profile 复用 |
| **数据对比** | 基于主键的**行级**比对（MD5 校验 + 合并排序），单表或多表批量，差异行可展开看源/目标值，生成 INSERT/UPDATE/DELETE 并选择性执行 |
| **数据传输** | 跨库迁移，自动同名表映射可手工调整，类型映射预览（MySQL ↔ PG ↔ Oracle ↔ SQL Server），结构+数据一并传输 |
| **数据导入** | CSV（自动识别逗号/Tab/分号）、JSON（数组或 JSON Lines）、SQL 脚本；列映射可跳过列，批量大小可配 |
| **数据生成器** | 12 种规则（姓名/邮箱/手机/整数/小数/日期/时间/字典/UUID/序列/固定/跳过），按列名列类型自动推断，生成前 10 行预览，最多 10 万行，空值比例可调 |
| **备份与恢复** | 全量或仅结构，可选含数据与 GZIP 压缩，支持下载 |

### 五、结构工具

<img src="https://magic-db.ssssssss.org/screenshots/05-structure-tools/er-diagram.png" alt="ER 图" width="820" />

- **结构对比**：跨库全量表差异，列/索引级别展开，自动产出 ALTER / CREATE / DROP 同步 SQL
- **ER 图**：自动布局关系图，快速看清库内表分布
- **ER 建模**：逆向工程（从库生成模型）→ 可视化编辑（增表、加列、连外键）→ 正向工程（生成建表 DDL），支持导出 SVG
- **DDL 导出**：单表 / 单对象 / 全库三档，全库可选包含视图与存储过程
- **数据字典**：一键导出 HTML（内联样式的独立文档）或 Markdown，支持按表名/列名/注释检索

### 六、运维与诊断

<img src="https://magic-db.ssssssss.org/screenshots/06-ops-tools/server-monitor.png" alt="服务器监控" width="820" />

- **服务器监控**：连接数 / QPS / 缓冲池等状态指标，进程列表（可 Kill），服务器变量，5s/10s/30s 自动刷新
- **慢查询分析**：慢查询列表含执行时长与扫描行数
- **可视化执行计划**：MySQL `EXPLAIN FORMAT=JSON`、PostgreSQL `EXPLAIN (ANALYZE, FORMAT JSON)` 解析为树形视图，标注操作类型、涉及表、预估行数、成本与告警；未覆盖方言回退文本解析。配合 AI 解读与索引建议形成闭环
- **批量 SQL 执行**：多语句脚本逐条执行并回报结果
- **SQL 代码片段**：常用 SQL 分类收藏 + 关键词搜索 + 一键复制
- **工具使用记录**：8 类工具操作自动留档（参数 / 结果 / 耗时 / 状态），可按类型、数据源、状态、时间范围检索

### 七、信创迁移专区

面向国产化替代场景的四件套：

- **SQL 兼容性改写** —— 规则引擎驱动的方言改写
- **迁移兼容性评估** —— 类型兼容性、对象兼容性、建议措施、可导出报告（HTML / Markdown / JSON）
- **迁移执行** —— 按评估结论推进迁移
- **一致性校验** —— 迁移后数据一致性核对

评估报告会区分「版本能力」与「库内对象」两类问题；当扫描不完整时，报告顶部会**先给出降级警告**再进正文，避免残缺报告被误读成"体检通过"。需人工改写的库内对象数达到阈值即判定 CRITICAL 风险。

> ⚠️ 评估有明确边界：不扫描视图 / 索引 / 外键 / CHECK 约束 / 分区，同族类型视为兼容，PostgreSQL 固定 `public` schema。**评估通过不等于可以直接迁移**，详见 `docs/xinchuang-real-status.md`。

### 八、MCP 服务：把你的数据库接给任意 AI 客户端

<img src="https://magic-db.ssssssss.org/screenshots/10-website/settings-mcp-service.png" alt="MCP 服务设置" width="820" />

内置 **MCP（Model Context Protocol）服务端**，在设置里开启后，Claude Desktop、Cursor 等 MCP 客户端可以直接把你已配置好的数据源当作工具使用——查表结构、跑查询、读元数据，不用再自己写胶水层。工具粒度的访问控制与来源校验（Origin Policy）内置，协议版本协商已实现。

### 九、连接管理

<img src="https://magic-db.ssssssss.org/screenshots/01-connection/connection-center-overview.png" alt="连接中心" width="820" />

- **连接 CRUD**：37 种类型，密码 AES-256-GCM 加密落库并脱敏回显；保存前后都能测试连通性（5 秒超时）
- **从别的客户端搬家**：Navicat（`.ncx`）、DBeaver（项目 JSON）、DataGrip（粘贴 JSON）一键导入
- **连接备份**：导出 / 预检（含冲突计数）/ 恢复三段式，换机迁移不用重配
- **安全通道**：SSH 隧道（密码或密钥）、SSL 连接配置
- **云数据库预设**：AWS RDS / 阿里云 / 腾讯云 / Azure 自动预填主机端口与类型
- **驱动中心**：34 个 JDBC 驱动模板可扩展，支持自定义驱动的创建、编辑、复制、禁用与恢复
- **网络代理**：不使用 / 跟随系统 / 手动三种模式，手动支持主机端口、免代理列表、账号密码；Windows 注册表与环境变量自动检测；保存即热生效无需重启；代理认证可打穿 HTTPS CONNECT 隧道。代理密码同样加密存储且不出机

### 十、设置与个性化

<img src="https://magic-db.ssssssss.org/screenshots/10-website/settings-appearance.png" alt="外观设置" width="820" />

- **外观**：暗色 / 亮色 / 跟随系统，字体 12–16px
- **界面语言**：简体中文 / English
- **查询行为**：超时 1–600 秒、结果行数 100–100000、自动提交、Tab 大小、关键字大小写风格、日期时间格式（7 种预设含"保留数据库原值"）
- **安全策略**：SQL 安全守卫开关、只读模式、危险 SQL 确认时机（始终 / 仅生产 / 从不）
- **AI 配置**：默认供应商、流式输出开关、多供应商密钥管理
- **快捷键**：9 组可自定义，支持一键重置
- **配置迁移**：全部设置可导出 / 导入 JSON
- **虚拟主键管理**：查看与清理无主键表的编辑策略

---

## 支持的数据源

**关系型**
MySQL · PostgreSQL · MariaDB · SQL Server · Oracle · SQLite · TiDB · openGauss · CockroachDB · DB2 · Informix · H2 · DuckDB · Greenplum

**分析型 / 大数据**
ClickHouse · Hive · Doris · StarRocks · Presto · Apache Kylin · BigQuery · Redshift · Elasticsearch · TDengine

**国产数据库**
DM 达梦 · Kingbase 人大金仓 · KingbaseES · GBase 8a · GBase 8s · OceanBase · OceanBase Oracle 模式 · GaussDB · 虚谷 XuGu · SUNDB

**NoSQL 与消息中间件**
Redis（Key 扫描 / 命令执行）· MongoDB（集合与文档原生操作）· Kafka（Topic 管理 / 消息收发 / 消费组 offset）

<img src="https://magic-db.ssssssss.org/screenshots/09-nosql/redis-key-detail.png" alt="Redis 支持" width="820" />

> **口径说明（我们不含糊这件事）**：默认随包 **E2E 已验证 11 类**；**驱动中心可扩展 34 个 JDBC 模板**；Kafka 等专用能力属实验性，需按环境单独验证。请不要把三档合成一个数来理解。

---

## 界面一览

| AI 生成 SQL | AI 问数 |
| --- | --- |
| <img src="https://magic-db.ssssssss.org/screenshots/03-ai-assistant/ai-generate-sql.png" alt="AI 生成 SQL" width="420" /> | <img src="https://magic-db.ssssssss.org/screenshots/10-website/ai-qa-interface.png" alt="AI 问数界面" width="420" /> |

| 数据生成器 | SQL 代码片段 |
| --- | --- |
| <img src="https://magic-db.ssssssss.org/screenshots/04-data-tools/data-generator.png" alt="数据生成器" width="420" /> | <img src="https://magic-db.ssssssss.org/screenshots/06-ops-tools/sql-snippets.png" alt="SQL 代码片段" width="420" /> |

| 执行历史 | 安全守卫 |
| --- | --- |
| <img src="https://magic-db.ssssssss.org/screenshots/07-history-and-settings/sql-history.png" alt="SQL 执行历史" width="420" /> | <img src="https://magic-db.ssssssss.org/screenshots/07-history-and-settings/sql-safety.png" alt="SQL 安全守卫" width="420" /> |

更多真实界面截图见 **[官网](https://magic-db.ssssssss.org)**。

---

## 下载与安装

**内测版免费下载：<https://magic-db.ssssssss.org/download.html>**

| 平台 | 格式 | 说明 |
| --- | --- | --- |
| Windows 10 / 11 | NSIS 安装包 / 免安装包 | 支持自定义安装目录 |
| macOS | DMG（Intel / Apple Silicon） | 见下方说明 |
| Ubuntu / Linux | AppImage | 赋可执行权限后直接运行 |

内置运行时，**无需预装任何环境**，安装即用。

> **macOS 用户注意**：当前产物未签名/未公证。Intel 机型可右键「打开」绕过；**Apple Silicon 会报「已损坏」且无自救入口**，arm64 目前仍是硬阻塞，建议先用 Windows / Linux 版本。

---

## 从源码运行

推荐使用仓库根目录的启动脚本。后端脚本会安全生成必需的
`MAGIC_SQL_AI_DATASOURCE_SECRET`，并将数据库、日志、备份和驱动放在源码树外：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start-backend.ps1

cd magic-sql-ai-client
npm ci
cd ..
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start-frontend.ps1
```

```bash
bash scripts/start-backend.sh

cd magic-sql-ai-client && npm ci && cd ..
bash scripts/start-frontend.sh
```

如果同级目录存在 `magic-db-ai-private`，脚本会自动将它作为私有覆盖层，继续使用其中的
本地数据库和运行数据，但不会把这些内容复制到公开仓库。也可显式设置
`MAGIC_DB_PRIVATE_ROOT`。详细说明见 [`docs/开发启动说明.md`](docs/开发启动说明.md)。

如果要绕过启动脚本、用打好的 jar 直接跑后端，注意选对产物：

```powershell
cd magic-sql-ai-server
mvn package -DskipTests
java -jar target\magic-sql-ai-server-1.0.0-boot.jar --spring.profiles.active=dev
```

可执行的是**带 `-boot` 分类器**的那个 jar（`pom.xml` 里 `spring-boot-maven-plugin` 配了
`<classifier>boot</classifier>`）。不带 `-boot` 的 `magic-sql-ai-server-1.0.0.jar` 是 thin jar，
直接 `java -jar` 会报「没有主清单属性」。手动启动时 `MAGIC_SQL_AI_DATASOURCE_SECRET`
需自行注入，见下方说明。

桌面端开发与打包：

```bash
cd magic-sql-ai-client
npm run electron:dev          # 桌面端开发模式
```

**注意**：`electron:build` 与 `electron:build:full` 依赖的构建资源（`build/` 目录的图标、
安装脚本、JRE 捆绑工具链）不在公开仓库快照内，桌面安装包的构建需从开发仓库进行。
公开仓库支持源码开发（`npm run dev` / `electron:dev`）与生产构建（`vite build`），
无法完成桌面打包流程。

**AI 功能需要配置模型密钥**（任选其一，或在应用「设置 → AI 供应商」里填）：

```bash
AI_MODEL_API_KEY=...      # OpenAI 兼容网关
DEEPSEEK_API_KEY=...      # DeepSeek
QWEN_API_KEY=...          # 通义千问
```

数据源密码加密密钥是后端启动必需项；推荐由启动脚本生成。手动启动时请按
[`docs/开发启动说明.md`](docs/开发启动说明.md) 使用安全随机值注入，禁止硬编码进仓库。

---

## 快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl` + `Enter` | 执行当前 SQL |
| `Ctrl` + `Shift` + `Enter` / `F5` | 执行全部 SQL |
| `Ctrl` + `K` | 唤起 AI Prompt Bar |
| `Ctrl` + `Shift` + `F` | 格式化 SQL |
| `Ctrl` + `S` | 保存 |
| `Ctrl` + `D` | 复制当前行 |

9 组快捷键均可在设置中自定义并一键重置。

---

## 数据与隐私

- **凭据只在本机**：数据源密码、代理密码经 AES-256-GCM 加密后落本地库，接口返回一律脱敏（`********`）
- **查询数据不上云**：SQL 执行与结果集处理全在本地进程完成
- **AI 请求只带必要上下文**：发给模型的是表结构摘要与你输入的问题；Schema 抽取按当前 SQL 精准裁剪，不是把整库结构一股脑塞进 prompt
- **日志脱敏**：桌面端日志落盘前统一脱敏处理
- **安全守卫**：高危关键字（DROP / TRUNCATE / ALTER）拦截、连接只读模式、结果行数上限、执行前风险确认、全量审计留痕

---

## 能力边界与已知限制

我们更愿意把边界写清楚，而不是等你踩坑：

- **大表数据传输偏慢** —— 逐行 INSERT，尚未走批量提交，超大表建议分批
- **备份占内存** —— 备份内容暂存于内存，超大库有 OOM 风险
- **ER 图不画外键连线** —— 目前只做表分布布局，未读取外键关系
- **ER 图导出为 SVG** —— 按钮标注为 PNG，实际产物是 SVG
- **Schema 补全上限 200 表** —— 超出部分静默截断
- **AI 内联补全体验待打磨** —— 技术闭环已完成，真实模型下的延迟、命中率与误补全率仍在实测中
- **表结构 AI 体检 / 字段注释生成为借道实现** —— 可用但返回非结构化，尚未与 DDL 预览、字段级勾选应用形成闭环
- **不支持 SOCKS5 代理** —— 底层会静默忽略并直连，因此我们选择显式告警而非假装支持
- **信创评估有扫描边界** —— 见上方[信创迁移专区](#七信创迁移专区)
- **macOS Apple Silicon 未签名** —— 见上方[下载与安装](#下载与安装)

---

## 路线图

**已完成并可用**：连接管理、SQL 工作台、AI 协同全链路、元数据与表设计器、数据同步 / 对比 / 传输 / 导入 / 生成 / 备份、结构对比、ER 建模、数据字典、服务器监控、可视化执行计划、信创迁移专区、MCP 服务、桌面端多平台打包。

**正在推进**：

- 独立的结果集问数任务（当前复用统一快照路由）
- 表结构体检 / 字段注释生成的专用结构化接口与应用闭环
- 内联补全的专属 token / 成本配置与产品化开关
- 导入向导 AI 字段映射、数据同步 AI 总结
- 可视化查询构建器
- 导入导出格式扩展（XML / HTML）
- AI 增强数据生成
- 多工作区与项目管理

---

## 参与贡献

欢迎 Issue 与 PR。提交前请先读 **[CONTRIBUTING.md](CONTRIBUTING.md)**；安全问题请按 **[SECURITY.md](SECURITY.md)** 的流程私下反馈，不要开公开 Issue。

反馈 Bug 时，请尽量附上：数据库类型与版本、操作系统、客户端版本号（关于页可见）、复现步骤。

### 跑测试

单元测试随仓库发布，克隆下来就能跑，不需要任何数据库：

```powershell
cd magic-sql-ai-server; mvn test          # 后端单元测试
cd magic-sql-ai-client; npx vitest run    # 前端单元测试
cd magic-sql-ai-client; npx vue-tsc --noEmit
```

需要真实数据库的那部分（Python API 回归、跨库用例），用仓库自带的
`docker-compose.test.yml` 起一套一次性测试库即可 —— 里面是 MySQL / PostgreSQL /
ClickHouse / MariaDB / SQL Server / Oracle 六个容器，只监听 `127.0.0.1`，
账号密码是公开的一次性凭据，不要用于任何真实环境：

```bash
docker compose -f docker-compose.test.yml up -d
python -m tests.run_all --env local
```

一键跑全部三层：

```powershell
.\scripts\test-all.ps1                 # 容器没起时，依赖数据库的层会显式跳过，不会假绿
.\scripts\test-all.ps1 -TestEnv local
```

完整说明（各库端口、`config/python-local.env`、如何接自己的测试库）见
**[`docs/本地测试环境搭建.md`](docs/本地测试环境搭建.md)**。

端到端测试（`magic-sql-ai-client/e2e/`）绑定了内网环境，不随仓库发布，因此提 PR 时
不必附 E2E 结果；请在描述里写清你**手工验证了什么**（用了哪种数据库、跑通了哪条路径）。

第三方依赖声明见 **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)**。

---

## 许可证

[MIT](LICENSE)

<div align="center">

**如果这个项目对你有帮助，欢迎点一个 Star ⭐**

[官网](https://magic-db.ssssssss.org) · [下载](https://magic-db.ssssssss.org/download.html) · [文档](https://magic-db.ssssssss.org/docs.html) · [更新日志](CHANGELOG.md)

</div>
