# 变更日志

本文记录用户可见变化、文档口径修正和已知限制。

## 2026.08.10-01 - 2026-08-10

### 新增

- 测试代码公开发布：203 个后端测试类（2017 用例）、269 个前端测试文件（4106 用例）、112 个 Python API 回归文件随快照发布。
- `docker-compose.test.yml`：6 容器本地测试环境（MySQL / PostgreSQL / ClickHouse / MariaDB / SQL Server / Oracle），仅监听 127.0.0.1。
- `scripts/test-all.{ps1,sh}`：一键跑全部三层测试（Maven / Vitest / Python），容器缺失时数据库依赖层显式跳过。
- `config/python-local.env` 与 `config/datasources.local.json`：本地档位配置，供容器环境使用。
- `docs/本地测试环境搭建.md`：各库端口、profile 切换与接入说明。
- 桌面打包能力公开：`magic-sql-ai-client/build/`（应用图标、NSIS 安装脚本、macOS entitlements、许可证文本）与 `magic-sql-ai-client/scripts/`（JRE 拉取/构建/探测/捆绑工具链、安装包校验脚本、版本号生成）随快照发布。克隆后需先运行 `npm ci` 和 `npm run jre:fetch` 准备目标平台 JRE，再运行 `npm run electron:build` 或 `npm run electron:build:full`；后者只额外执行后端 Maven 构建，不会隐式准备 JRE。

### 修复

- 导入向导回退到由调用方指定目标表：移除内置表选择器，表结构只在打开时取一次，换表由调用方重开对话框。

### 变更

- 启动脚本移除私有 `config/backend.env` 自动加载：`scripts/start-backend.{ps1,sh}` 现在只负责生成 `MAGIC_SQL_AI_DATASOURCE_SECRET` 并外置 runtime 目录，不再注入环境变量。AI 模型 key 等配置改由 Studio 界面设置或显式环境变量传入。
- 快照策略更新：`tests/`、`magic-sql-ai-server/src/test/`、`magic-sql-ai-client/tests/` 及测试基础设施纳入允许清单，验证器新增 37 条针对测试路径的 finding 豁免（附理由）。
- 项目转为开放核心模式：本仓库是社区版（MIT），未来的商业/企业版为其超集。`CONTRIBUTING.md` 增加 DCO 签署条款与开放核心说明，明确社区贡献可被纳入两个版本。快照策略新增 `enterprise/` 等三条 deny 前缀作为企业版专有代码的边界。
- README 移除桌面打包受限说明：该限制随打包资产公开而失效，改为列出可用的打包命令。

### 已知限制

- Python 测试层在多数用例 ENV-SKIP 时仍返回 exit 0（控制台显示 INCOMPLETE，但 `test-all.ps1` 记录为 PASS），层级汇总可能掩盖跳过状态。
- E2E 测试套件（`magic-sql-ai-client/e2e/`）仍绑定内部环境，不随快照发布。
- 其余同 2026.07.26-01 已知限制。

## 2026.07.26-01 - 2026-07-26

版本号启用日期格式：`年.月.(日×100+序号)`（package.json 内为合法 semver，如 `2026.7.2601`；
对外展示为 `2026.07.26-01`）。由 `npm run version:bump` 自动生成，不再手工维护。

### 新增

- 科技风启动页：进度条 + 阶段标签 + 百分比，后端就绪后统一关闭。
- SQL 语法校验：基于 dt-sql-parser，含单元测试与安装后冷启动校验脚本。
- Greenplum 数据库支持。
- 数据库图标更换为 DataGrip 风格 SVG，支持暗色变种。

### 修复

- Windows 安装脚本中文乱码与宏结构问题；自定义目录页盘符相对路径失效问题。
- macOS 打包架构校验：beforePack 校验内嵌 JRE 真实架构/OS，装错直接中止构建。
- dev 模式下后端 JAR 隔离拷贝，防止 Maven 重建时 JVM 加载到损坏 jar。
- `getSchemaContextForSql` 失败时静默降级，不再打断用户操作。

### 变更

- AI Schema Context 双链路：从 SQL 输入精准抽取相关表。
- 内嵌 JRE 改为清单驱动下载（`jre-manifest.json` + SHA-256 强制校验 + R2 镜像），保证各机器打包一致。
- 生产版渲染进程日志落盘至 `~/.magic-sql-ai/logs/`，落盘前统一脱敏。
- 触发器启用/禁用仅对 Oracle 系数据源开放。
- 版本标识由 MVP 统一改为「内测版」并接入版本序列号（本次进一步改为日期版本）。

### 已知限制

- macOS 产物未签名/未公证：Intel 可右键打开绕过，Apple Silicon 报「已损坏」且无自救入口，arm64 仍是硬阻塞。
- 其余同 1.0.1 已知限制。

## 1.0.1 - 2026-07-19

### 新增

- AI 统一面板重构、Kafka 模块、插件系统、设置迁移和表设计器自动化。
- 数据导出、本地认证（`MAGIC_LOCAL_PASSWORD`）和行级数据对比。
- 模式变更历史、工具中心重构。
- 多数据库备份支持，备份连接池固定到目标库。
- 表设计器"变更/全量" DDL 预览切换。
- 错误 UX 治理、导入重做、同步验证、DDL 导出与监控加固。
- 官网截图与视觉 E2E 套件。
- Electron 启动优化：端口竞争自动避让、单实例锁、启动令牌归属校验。
- 安装包验证脚本 `scripts/verify-installer.ps1`、审计日志规范化脚本 `scripts/normalize-audit-logs.ps1`。

### 修复

- 安装包启动端口竞争导致误判就绪、运行后异常关闭（根因修复，见《安装包运行后异常关闭排查报告》）。
- 打包应用窗口关闭按钮无响应。
- 后端关停幂等化，桌面端启动与密钥处理加固。
- AI 浮动面板位置加载时钳制在视口内；工作台 Tab 内容允许横向滚动避免工具栏裁切。
- E2E 稳定性：Oracle 对象树分页（"加载更多"严格化）、测试 cleanup 严格化。

### 变更

- 将数据库支持说明拆分为三档：默认验证集、驱动中心 JDBC 模板、目录展示/实验性项。
- 更新工作台文档，当前主文件为 `WorkbenchView.vue`，2026-07-15 实测为 9467 行。
- 更新测试入口说明，当前以 `scripts/test-all.ps1`、`tests/run_all.py` 和前端 npm scripts 为准。
- 补充 Playwright E2E 本地认证说明，明确 `MAGIC_LOCAL_PASSWORD` 的用途。

### 组件版本

- 客户端（Electron + Vue 3）：1.0.1。
- 服务端（Spring Boot）：作为独立组件保持 1.0.0，首个版本自 1.0.0 起。

### 测试矩阵（2026-07-19 最终轮）

- 后端 JUnit：455/455 通过。
- 前端 Vitest：397/397 通过。
- Python API 回归：284 通过 / 291 总计（7 项环境跳过，0 失败）。
- AI 核心流程 E2E：37/37 通过（Mock/契约）。
- Oracle E2E 复跑：6/6 通过（chromium / firefox / webkit，含连接、元数据、建表、CRUD、重命名、错误提示）。
- NoSQL E2E：15/15 通过。
- 安装包重建 + 实机安装 smoke：通过（安装后 jar 与打包 jar SHA-256 一致，受保护端口未被占用）。

### 安装包

- `Magic-DB-AI-Setup-1.0.1.exe`（约 400 MB，内嵌后端 jar 与 JRE）。
- SHA-256 随安装包产物一并发布（同目录 `.sha256` 文件）。NSIS 产物非 bit 级可复现构建，哈希值在 tag 构建完成后生成，无法预先写入 tag 内的源码文件。

### 已知限制

- 真实外部 AI Provider 未接入验证，当前 AI 测试为 Mock/契约级，不能替代真实 Provider 验收。
- TiDB / openGauss / TDengine 等数据库已由维护者手动验证可用，但暂无自动化 E2E 覆盖。
- 驱动中心当前提供 34 个 JDBC 模板，但模板数量不等于当前环境全部验证通过的数据库数量。
- E2E 数据库配置当前共有 15 项；默认 active 11 项，4 项 Docker 待确认配置默认跳过。
- 视觉截图基线存在 6 项已确认接受的差异。
- 安装包未进行代码签名；NSIS `/S` 静默卸载不生效；卸载后 InstallLocation 残留空目录。
- `WorkbenchView.vue` 接近 1 万行，仍是后续工作台拆分和可维护性治理重点。

## 1.0.0 - 2026-05-01

### 新增

- 首个 Electron 桌面端应用版本，包含 Vue 3 前端和 Spring Boot 后端。
- SQL 工作台：编辑、执行、结果展示、导出、多 Tab 状态和服务端分页。
- AI 助手：自然语言生成 SQL、SQL 解释和 OpenAI 兼容 Provider 配置。
- 数据工具：同步、对比、传输、导入、生成器、备份。
- 结构与运维工具：结构对比、ER 图、ER 建模、DDL 导出、数据字典、服务器监控、SQL 片段和执行计划分析。
