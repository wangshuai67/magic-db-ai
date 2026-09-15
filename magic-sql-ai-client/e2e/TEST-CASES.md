# Magic-DB-AI 前端 E2E 全量测试用例

> 版本：v2.0（用例明细由脚本自动生成）
> 日期：2026-09-15
> 测试框架：Playwright  
> 目标：覆盖前端主要功能模块；远程数据库仅在私有环境提供完整配置后执行
> 再生：`npm run regen:test-cases`（`--check` 校验总册与 spec 是否失同步）

---

## 一、测试环境

### 1.1 前置条件

| 项 | 要求 |
|---|---|
| 前端服务 | `http://localhost:3000` 可访问 |
| 后端服务 | `http://localhost:18080` 可访问，或通过 `TEST_BASE_URL` 指定 |
| 浏览器 | Chromium / Firefox / WebKit |
| 数据库 | 按用例需要在私有 `config/e2e.env` 中配置；未完整配置的远程数据库自动跳过 |
| 本地账号密码 | 如本地账号已设置密码，运行测试前设置 `MAGIC_LOCAL_PASSWORD`；不要把值写入文档或脚本 |

### 1.2 数据库清单

| 分组 | 默认执行 | 说明 |
|---|---|---|
| SQLite | 是 | 使用 `TEST_DB_SQLITE_DATABASE`、私有根 `data/` 或系统临时目录 |
| 常规远程数据库 | 条件执行 | 完整提供 `HOST`、`DATABASE`、`USER`、`PASSWORD` 后 active |
| 待确认数据库 | 默认否 | 除完整配置外，还需显式设置对应的 `TEST_DB_<TYPE>_SKIP=false` |

真实主机、账号和凭据不得写入本文档、测试代码或 `.env.example`。配置加载优先级为 shell/CI、显式私有根、自动发现的同级私有根、`.env.local`、`.env`、安全默认值；文件加载不会覆盖已有 shell 变量。

---

<!-- regen:test-cases:start -->
## 二、测试用例总览（自动生成）

| 编号段 | 模块 | spec 文件数 | 用例声明数 |
|---|---|---|---|
| 00 | 冒烟与导航 | 1 | 13 |
| 01 | 连接管理 | 3 | 28（参数化 2） |
| 02 | SQL 工作台 | 10 | 90（参数化 9） |
| 03 | AI 助手 | 4 | 23（参数化 2） |
| 04 | 元数据 | 1 | 5 |
| 05 | 工具中心 | 21 | 64（参数化 9） |
| 06 | 结构对比 | 1 | 4 |
| 07 | SQL 历史与结构变更 | 3 | 10 |
| 08 | 设置中心 | 3 | 50 |
| 09 | 多库对象浏览 | 1 | 8（参数化 2） |
| 10 | NoSQL | 1 | 15（参数化 13） |
| 100 | Oracle 工具页 | 1 | 1 |
| 101 | Oracle 生成器与数据传输 | 1 | 1 |
| 102 | Oracle ER 图与数据字典 | 1 | 1 |
| 11 | 已保存查询 | 1 | 6 |
| 12 | 工作台本地 MySQL 真库 | 1 | 12 |
| 13 | 平台 API 契约 | 1 | 7 |
| 14 | 用户视角·数据库覆盖 | 1 | 3（参数化 2） |
| 15 | 用户视角·UI 覆盖 | 1 | 5（参数化 1） |
| 16 | AI 指标用户旅程 | 1 | 2 |
| 17 | AI 工具动作 | 1 | 3 |
| 18 | 工具文件导出 | 1 | 2 |
| 19 | 任务取消与恢复 | 1 | 1 |
| 20 | 服务器监控 | 2 | 4（参数化 2） |
| 21 | 错误 UX 治理 | 1 | 1 |
| 22 | AI 工作流加固 | 1 | 7（参数化 1） |
| 23 | 详情按钮覆盖 | 1 | 3 |
| 24 | 工作台树菜单真实流 | 2 | 6 |
| 25 | 数据库节点右键菜单 | 2 | 12（参数化 10） |
| 26 | 连接节点与树表菜单 | 3 | 7（参数化 3） |
| 27 | 我的连接树交互 | 2 | 7 |
| 28 | 深度设计与表菜单 | 1 | 2（参数化 2） |
| 29 | 多引擎·工作台核心 | 1 | 4（参数化 4） |
| 30 | 多引擎·三工具与数据正确性 | 2 | 8（参数化 2） |
| 31 | 多引擎·网格编辑 | 3 | 13（参数化 4） |
| 32 | 多引擎·批量导出与导出验证 | 2 | 11（参数化 2） |
| 33 | 四库矩阵·DML 与结果查询 / 工作台分页过滤 | 3 | 15（参数化 2） |
| 34 | 工作台边界场景 | 1 | 12 |
| 35 | AI 集成与四库 AI 上下文 | 4 | 16（参数化 3） |
| 36 | 连接管理深测与四库 BI 看板 | 2 | 12（参数化 1） |
| 37 | 四库连接恢复与工具中心深测 | 2 | 6（参数化 1） |
| 38 | 驱动中心 Hive 真库 | 1 | 2 |
| 39 | 元数据深测 | 1 | 15 |
| 40 | 四库类型边界与导出通知 | 2 | 3（参数化 1） |
| 41 | 跨库日期时间 | 1 | 6（参数化 1） |
| 42 | 四库对象元数据与 AI 看板持久化 | 2 | 3（参数化 1） |
| 43 | 四库 SQL 稳定性与迁移评估 | 2 | 3（参数化 1） |
| 44 | 四库例程触发器与迁移报告 | 2 | 3（参数化 1） |
| 45 | 四库慢查询监控与网络代理回滚 | 2 | 3（参数化 1） |
| 46 | GBase8s 连接表单 | 1 | 1 |
| 47 | 驱动中心生命周期 | 1 | 5 |
| 48 | 向量数据库连接表单 | 1 | 1 |
| 49 | 全类型连接 UI 静态契约 | 1 | 2（参数化 1） |
| 50 | 23 库真库复验与连接反馈恢复 | 2 | 2 |
| 51 | 23 库对象树真库 | 1 | 1 |
| 52 | MySQL 对象生命周期与 Qdrant 真库 | 2 | 5 |
| 53 | MySQL 数据工具真库 | 1 | 10 |
| 54 | MySQL 运维真库 | 1 | 1 |
| 55 | MQ 中间件 UI | 1 | 5（参数化 2） |
| 56 | Kafka UI 真库 | 1 | 5 |
| 57 | BI 看板编辑器 | 1 | 4 |
| 58 | MySQL 分区真库 | 1 | 1 |
| 97 | Oracle UI 基础 | 1 | 9 |
| 98 | Oracle 完整 UI 流程 | 1 | 2 |
| 99 | Oracle 全量验证与探针 | 3 | 16 |
| mysql-real | MySQL AI/MCP 真库（无编号前缀） | 2 | 6 |
| **合计** | - | **131** | **614**（参数化 86） |

> 由 `npm run regen:test-cases` 从 `e2e/tests/*.spec.ts` 静态解析生成；
> “用例声明数”为 spec 内 `test` / `test.only` / `test.skip(title, fn)` 声明条数，标注“循环/条件”的参数化用例运行时按引擎/方言展开为多条（`npx playwright test --list` 可得展开后的收集数）；
> `*` 文件默认被 `playwright.config.ts` 的 testIgnore 排除，需 `INCLUDE_DEEP_REAL_SPECS=1` 才会执行。

## 三、详细测试用例（自动生成）

#### T00 冒烟与导航（00-smoke.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T00-001 | 00-smoke.spec.ts | Navigation › loads the app and shows workspace by default | 3 | P0 | 自动生成 | — |
| T00-002 | 00-smoke.spec.ts | Navigation › navigates to each main page via top menu | 9 | P0 | 自动生成 | — |
| T00-003 | 00-smoke.spec.ts | Navigation › brand logo navigates back to workspace | 44 | P0 | 自动生成 | — |
| T00-004 | 00-smoke.spec.ts | Navigation › unknown URL redirects to workspace | 50 | P0 | 自动生成 | — |
| T00-005 | 00-smoke.spec.ts | Direct Pages › product center loads | 57 | P0 | 自动生成 | — |
| T00-006 | 00-smoke.spec.ts | Direct Pages › schema compare loads | 62 | P0 | 自动生成 | — |
| T00-007 | 00-smoke.spec.ts | Direct Pages › AI metrics loads | 67 | P0 | 自动生成 | — |
| T00-008 | 00-smoke.spec.ts | Connection Management › shows connection list dialog | 74 | P0 | 自动生成 | — |
| T00-009 | 00-smoke.spec.ts | Connection Management › shows create connection dialog | 80 | P0 | 自动生成 | — |
| T00-010 | 00-smoke.spec.ts | Workspace › shows SQL editor area | 91 | P0 | 自动生成 | — |
| T00-011 | 00-smoke.spec.ts | Tool Center › shows tool dialog | 98 | P0 | 自动生成 | — |
| T00-012 | 00-smoke.spec.ts | Driver Center › shows driver list | 106 | P0 | 自动生成 | — |
| T00-013 | 00-smoke.spec.ts | Settings › shows settings dialog | 116 | P0 | 自动生成 | — |

#### T01 连接管理（01-connection-ai-diagnosis-hermetic.spec.ts、01-connection-row-actions-layout.spec.ts、01-connection.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T01-001 | 01-connection-ai-diagnosis-hermetic.spec.ts | 连接测试失败自动弹出 AI 诊断：摘要、脱敏提示、结论渲染与发往 AI 的上下文逐字段一致 | 127 | P0 | 自动生成 | — |
| T01-002 | 01-connection-ai-diagnosis-hermetic.spec.ts | 右键菜单触发 AI 诊断：上下文取自行数据且不携带 failureMessage | 191 | P0 | 自动生成 | — |
| T01-003 | 01-connection-ai-diagnosis-hermetic.spec.ts | AI 诊断接口业务失败：弹窗展示接口返回的错误原因而非空白 | 223 | P0 | 自动生成 | — |
| T01-004 | 01-connection-row-actions-layout.spec.ts | 连接中心 - 筛选区与弹窗布局 › 标题、筛选和全部操作合并为约 44px 的单层顶栏 | 93 | P0 | 自动生成 | — |
| T01-005 | 01-connection-row-actions-layout.spec.ts | 连接中心 - 筛选区与弹窗布局 › 外层卡片不产生水平滚动，宽表格仍可独立横向滚动 | 152 | P0 | 自动生成 | — |
| T01-006 | 01-connection-row-actions-layout.spec.ts | 连接中心 - 筛选区与弹窗布局 › 新建连接弹窗标题紧贴内容，顶部与底部不留大段空白 | 206 | P0 | 自动生成 | — |
| T01-007 | 01-connection-row-actions-layout.spec.ts | 连接中心 - 操作列布局 › 5 个操作按钮都完整落在单元格裁剪区内（防 icon 被裁一半） | 244 | P0 | 自动生成 | — |
| T01-008 | 01-connection-row-actions-layout.spec.ts | 连接中心 - 操作列布局 › 每个操作按钮的中心点都能命中自身（防被遮挡/裁剪导致点不到） | 287 | P0 | 自动生成 | — |
| T01-009 | 01-connection-row-actions-layout.spec.ts | 连接中心 - 批量操作按钮 › 三个批量按钮与刷新按钮在主工具栏同一行，且不再显示取消选择 | 340 | P0 | 自动生成 | — |
| T01-010 | 01-connection-row-actions-layout.spec.ts | 连接中心 - 批量操作按钮 › 按钮采用统一轻量层级，勾选行后批量操作自动启用 | 381 | P0 | 自动生成 | — |
| T01-011 | 01-connection.spec.ts | 连接管理 - 对话框与布局 › 打开连接中心对话框 | 268 | P0 | 自动生成 | — |
| T01-012 | 01-connection.spec.ts | 连接管理 - 对话框与布局 › 对话框展示数据库类型图标 | 274 | P0 | 自动生成 | — |
| T01-013 | 01-connection.spec.ts | 连接管理 - API 创建与测试 › 创建 ${db.dbType} 连接并测试 | 284 | P0 | 自动生成 | 循环 |
| T01-014 | 01-connection.spec.ts | 连接管理 - 凭据不出网（B1） › 数据源列表与详情响应体不含明文密码 | 310 | P0 | 自动生成 | — |
| T01-015 | 01-connection.spec.ts | 连接管理 - UI 创建与编辑 › UI 打开新建连接对话框 | 355 | P0 | 自动生成 | — |
| T01-016 | 01-connection.spec.ts | 连接管理 - 删除连接 › 删除连接确认流程 | 372 | P0 | 自动生成 | — |
| T01-017 | 01-connection.spec.ts | 连接管理 - 导入导出 › 从 JDBC URL 导入可解析并回填字段 | 403 | P0 | 自动生成 | — |
| T01-018 | 01-connection.spec.ts | 连接管理 - 导入导出 › 导入连接配置 JSON | 424 | P0 | 自动生成 | — |
| T01-019 | 01-connection.spec.ts | 连接管理 - 导入导出 › 导出全部连接为 JSON | 463 | P0 | 自动生成 | — |
| T01-020 | 01-connection.spec.ts | 连接管理 - 分组与标签 › 可编辑连接分组和标签 | 496 | P0 | 自动生成 | — |
| T01-021 | 01-connection.spec.ts | 连接管理 - 新建连接动态字段与 AI 默认参数 › 切换数据库类型显示对应专属字段 | 531 | P0 | 自动生成 | — |
| T01-022 | 01-connection.spec.ts | 连接管理 - 新建连接动态字段与 AI 默认参数 › AI 填写默认参数按数据库类型填充预设值 | 590 | P0 | 自动生成 | — |
| T01-023 | 01-connection.spec.ts | 连接管理 - 所有 active 数据库类型完整生命周期 › 完整生命周期：${db.dbType} (${db.name}) | 624 | P0 | 自动生成 | 循环 |
| T01-024 | 01-connection.spec.ts | 连接管理 - 表格行操作按钮 › 行操作按钮行为正确 | 695 | P0 | 自动生成 | — |
| T01-025 | 01-connection.spec.ts | H2 连接中心与工作台切换 › 工作台已挂载且活动标签为 Kafka 时切换到 H2 | 764 | P0 | 自动生成 | — |
| T01-026 | 01-connection.spec.ts | 连接管理 - 顶部筛选与搜索 › 关键字、环境、状态筛选与刷新 | 830 | P0 | 自动生成 | — |
| T01-027 | 01-connection.spec.ts | 连接管理 - 行级右键菜单 › 右键菜单项及操作行为正确 | 928 | P0 | 自动生成 | — |
| T01-028 | 01-connection.spec.ts | 连接管理 - 导出后导入可还原 › 导出全部连接后导入可还原 | 1036 | P0 | 自动生成 | — |

#### T02 SQL 工作台（02-workbench-object-tree.spec.ts、02-workbench-real-result-crud-pagination.spec.ts、02-workbench-result-table-data-effects.spec.ts、02-workbench-result-table.spec.ts、02-workbench-sql-console-deep-flows.spec.ts、02-workbench-sql-window-buttons.spec.ts、02-workbench-sqlite-backup.spec.ts、02-workbench-table-designer.spec.ts、02-workbench-tool-dialogs.spec.ts、02-workspace.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T02-001 | 02-workbench-object-tree.spec.ts | 工作台 - 对象树右键菜单 › 连接节点右键菜单包含关键菜单项 | 199 | P0 | 自动生成 | — |
| T02-002 | 02-workbench-object-tree.spec.ts | 工作台 - 对象树右键菜单 › 数据库节点右键菜单包含关键菜单项 | 214 | P0 | 自动生成 | — |
| T02-003 | 02-workbench-object-tree.spec.ts | 工作台 - 对象树右键菜单 › 数据库右键"打开 SQL 窗口"可新建 SQL Tab | 229 | P0 | 自动生成 | — |
| T02-004 | 02-workbench-object-tree.spec.ts | 工作台 - 对象树右键菜单 › 表节点右键菜单包含关键菜单项 | 244 | P0 | 自动生成 | — |
| T02-005 | 02-workbench-object-tree.spec.ts | 工作台 - 对象树右键菜单 › 表右键"打开 SQL 查询"可新建 SQL Tab 并生成 SELECT | 262 | P0 | 自动生成 | — |
| T02-006 | 02-workbench-object-tree.spec.ts | 工作台 - 对象树右键菜单 › 文件夹节点右键菜单至少包含刷新 | 283 | P0 | 自动生成 | — |
| T02-007 | 02-workbench-real-result-crud-pagination.spec.ts | Workbench real result pagination, CRUD and editability › server pagination validates offset, limit, total and actual rows on every page | 486 | P0 | 自动生成 | — |
| T02-008 | 02-workbench-real-result-crud-pagination.spec.ts | Workbench real result pagination, CRUD and editability › empty results and exact page-size multiples do not expose phantom pages | 520 | P0 | 自动生成 | — |
| T02-009 | 02-workbench-real-result-crud-pagination.spec.ts | Workbench real result pagination, CRUD and editability › grid UPDATE, INSERT and DELETE are committed and independently verified in MySQL | 538 | P0 | 自动生成 | — |
| T02-010 | 02-workbench-real-result-crud-pagination.spec.ts | Workbench real result pagination, CRUD and editability › client validation blocks invalid NOT NULL inserts without database side effects | 596 | P0 | 自动生成 | — |
| T02-011 | 02-workbench-real-result-crud-pagination.spec.ts | Workbench real result pagination, CRUD and editability › complex and projected SELECT shapes remain read-only | 622 | P0 | 自动生成 | — |
| T02-012 | 02-workbench-result-table-data-effects.spec.ts | 工作台 - 结果表工具栏数据效果（D6） › 筛选：数据库筛选应用后 payload 与网格行数/内容同步缩小 | 244 | P0 | 自动生成 | — |
| T02-013 | 02-workbench-result-table-data-effects.spec.ts | 工作台 - 结果表工具栏数据效果（D6） › 刷新：外部改库后以同 SQL/同 offset/同 limit 重拉并渲染新值 | 296 | P0 | 自动生成 | — |
| T02-014 | 02-workbench-result-table-data-effects.spec.ts | 工作台 - 结果表工具栏数据效果（D6） › 列设置：隐藏列后表头集合精确变化，恢复与重置还原 | 357 | P0 | 自动生成 | — |
| T02-015 | 02-workbench-result-table.spec.ts | 工作台 - 结果数据表按钮 › 视图切换按钮 Grid/Tree/JSON/Form | 153 | P0 | 自动生成 | — |
| T02-016 | 02-workbench-result-table.spec.ts | 工作台 - 结果数据表按钮 › 列设置按钮和切换注释头 | 182 | P0 | 自动生成 | — |
| T02-017 | 02-workbench-result-table.spec.ts | 工作台 - 结果数据表按钮 › 浮动筛选、清除筛选/排序、重置状态 | 206 | P0 | 自动生成 | — |
| T02-018 | 02-workbench-result-table.spec.ts | 工作台 - 结果数据表按钮 › 刷新按钮 | 227 | P0 | 自动生成 | — |
| T02-019 | 02-workbench-result-table.spec.ts | 工作台 - 结果数据表按钮 › 进入/退出编辑模式、新增行、删除行按钮与撤销状态 | 245 | P0 | 自动生成 | — |
| T02-020 | 02-workbench-result-table.spec.ts | 工作台 - 结果数据表按钮 › 预览变更和提交变更 | 278 | P0 | 自动生成 | — |
| T02-021 | 02-workbench-result-table.spec.ts | 工作台 - 结果数据表按钮 › 导入按钮和导出下拉菜单 | 316 | P0 | 自动生成 | — |
| T02-022 | 02-workbench-result-table.spec.ts | 工作台 - 结果数据表按钮 › 查看 DDL 按钮 | 341 | P0 | 自动生成 | — |
| T02-023 | 02-workbench-result-table.spec.ts | 工作台 - 结果数据表按钮 › 结果筛选输入和分页控件 | 363 | P0 | 自动生成 | — |
| T02-024 | 02-workbench-sql-console-deep-flows.spec.ts | SQL 控制台深度链路 - ${db.dbType} (${db.name}) › ${db.dbType} (${db.name}) 暂无方言配置，无法构造跨厂商夹具 | 196 | P0 | 自动生成 | 循环+条件 |
| T02-025 | 02-workbench-sql-console-deep-flows.spec.ts | SQL 控制台深度链路 - ${db.dbType} (${db.name}) › 运行选中：只执行选中的那一条，不波及脚本其余语句 | 247 | P0 | 自动生成 | 循环 |
| T02-026 | 02-workbench-sql-console-deep-flows.spec.ts | SQL 控制台深度链路 - ${db.dbType} (${db.name}) › 无选中时运行当前语句：按光标所在语句执行 | 266 | P0 | 自动生成 | 循环 |
| T02-027 | 02-workbench-sql-console-deep-flows.spec.ts | SQL 控制台深度链路 - ${db.dbType} (${db.name}) › 多条查询：每条一个结果集标签，切换后看到各自的数据 | 279 | P0 | 自动生成 | 循环 |
| T02-028 | 02-workbench-sql-console-deep-flows.spec.ts | SQL 控制台深度链路 - ${db.dbType} (${db.name}) › 有插入有查询：结果集标签按脚本顺序交替，写语句不产生网格 | 304 | P0 | 自动生成 | 循环 |
| T02-029 | 02-workbench-sql-console-deep-flows.spec.ts | SQL 控制台深度链路 - ${db.dbType} (${db.name}) › 分页：翻页与改每页条数都重新取数且行区间正确 | 345 | P0 | 自动生成 | 循环 |
| T02-030 | 02-workbench-sql-console-deep-flows.spec.ts | SQL 控制台深度链路 - ${db.dbType} (${db.name}) › 视图切换：Grid / Tree / JSON / 表单四种视图都能渲染同一份数据 | 394 | P0 | 自动生成 | 循环 |
| T02-031 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - 连接与数据库选择器 › 连接选择器存在且可点击展开 | 200 | P0 | 自动生成 | — |
| T02-032 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - 连接与数据库选择器 › 数据库选择器存在且可点击展开 | 224 | P0 | 自动生成 | — |
| T02-033 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - 执行控制按钮 › 运行当前 SQL 按钮执行 SELECT 并返回结果 | 253 | P0 | 自动生成 | — |
| T02-034 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - 执行控制按钮 › 全部运行按钮执行多条 SQL | 267 | P0 | 自动生成 | — |
| T02-035 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - 执行控制按钮 › 停止按钮在执行中出现 | 296 | P0 | 自动生成 | — |
| T02-036 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - 编辑器工具按钮 › 上部操作栏核心按钮全部可见 | 352 | P0 | 自动生成 | — |
| T02-037 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - 编辑器工具按钮 › 保存按钮保存当前 SQL 或提示无需保存 | 384 | P0 | 自动生成 | — |
| T02-038 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - 编辑器工具按钮 › 格式化 SQL 按钮格式化编辑器内容 | 412 | P0 | 自动生成 | — |
| T02-039 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - 编辑器工具按钮 › 插入片段按钮打开片段对话框 | 445 | P0 | 自动生成 | — |
| T02-040 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - 编辑器工具按钮 › 批量执行按钮打开批量 SQL 文件对话框 | 466 | P0 | 自动生成 | — |
| T02-041 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - 编辑器工具按钮 › 批量执行文件含 MySQL DELIMITER 存储过程时不被错误拆分 | 494 | P0 | 自动生成 | — |
| T02-042 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - AI 按钮 › AI 生成 SQL 按钮打开输入面板 | 544 | P0 | 自动生成 | — |
| T02-043 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - AI 按钮 › AI 设计表按钮打开设计表输入面板 | 566 | P0 | 自动生成 | — |
| T02-044 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - AI 按钮 › AI 更多下拉菜单包含解释/优化/改写/风险检查 | 588 | P0 | 自动生成 | — |
| T02-045 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - AI 按钮 › AI 更多下拉菜单每个 SQL 动作都能触发 | 628 | P0 | 自动生成 | — |
| T02-046 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - Monaco 内联 AI 工具栏 › 选中文本后 4 个迷你工具栏按钮都能触发 | 661 | P0 | 自动生成 | — |
| T02-047 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - Monaco 内联 AI 工具栏 › SQL 编辑器右键 AI 菜单项存在且可触发 | 702 | P0 | 自动生成 | — |
| T02-048 | 02-workbench-sql-window-buttons.spec.ts | SQL 窗口 - 执行后结果区域入口 › 执行 SELECT 后结果视图切换按钮可见 | 750 | P0 | 自动生成 | — |
| T02-049 | 02-workbench-sqlite-backup.spec.ts | 工作台 - SQLite 右键备份真实流程 › 从内置 SQLite 连接右键创建可下载的完整备份 | 118 | P0 | 自动生成 | — |
| T02-050 | 02-workbench-sqlite-backup.spec.ts | 工作台 - SQLite 右键备份真实流程 › schema-only option disables data export and produces DDL-only backup | 182 | P0 | 自动生成 | — |
| T02-051 | 02-workbench-sqlite-backup.spec.ts | 工作台 - SQLite 右键备份真实流程 › HTTP 500 closes the dialog, reports failure, and refreshes the list | 233 | P0 | 自动生成 | — |
| T02-052 | 02-workbench-table-designer.spec.ts | MySQL 工作台表设计器与表右键高频链路 › 右键表文件夹打开设计器，校验按钮状态，并创建新表 | 409 | P0 | 自动生成 | — |
| T02-053 | 02-workbench-table-designer.spec.ts | MySQL 工作台表设计器与表右键高频链路 › 从表右键菜单验证 DDL、打开数据、SQL 查询、设计保存和删除表 | 463 | P0 | 自动生成 | — |
| T02-054 | 02-workbench-table-designer.spec.ts | 表设计器 - 所有关系型数据库类型 › ${db.dbType} (${db.name}) 暂无表设计器方言配置 | 561 | P0 | 自动生成 | 循环+条件 |
| T02-055 | 02-workbench-table-designer.spec.ts | SQLite 设计表专用链路 › SQLite: 删除列、重命名列并保留数据 | 696 | P0 | 自动生成 | — |
| T02-056 | 02-workbench-tool-dialogs.spec.ts | 工作台 - 工具弹窗入口 › 顶部工具菜单可打开工具中心弹窗 | 129 | P0 | 自动生成 | — |
| T02-057 | 02-workbench-tool-dialogs.spec.ts | 工作台 - 工具弹窗入口 › 工具中心可打开服务器监控弹窗 | 136 | P0 | 自动生成 | — |
| T02-058 | 02-workbench-tool-dialogs.spec.ts | 工作台 - 工具弹窗入口 › 工具中心可打开数据备份与恢复弹窗 | 144 | P0 | 自动生成 | — |
| T02-059 | 02-workbench-tool-dialogs.spec.ts | 工作台 - 工具弹窗入口 › 工具中心可打开数据字典弹窗 | 152 | P0 | 自动生成 | — |
| T02-060 | 02-workbench-tool-dialogs.spec.ts | 工作台 - 工具弹窗入口 › 工具中心可打开数据生成器弹窗 | 160 | P0 | 自动生成 | — |
| T02-061 | 02-workbench-tool-dialogs.spec.ts | 工作台 - 工具弹窗入口 › 工具中心可打开 SQL 代码片段弹窗 | 168 | P0 | 自动生成 | — |
| T02-062 | 02-workbench-tool-dialogs.spec.ts | 工作台 - 工具弹窗入口 › 工具中心可打开可视化执行计划弹窗 | 176 | P0 | 自动生成 | — |
| T02-063 | 02-workbench-tool-dialogs.spec.ts | 工作台 - 工具弹窗入口 › 工具中心可打开 ER 建模弹窗 | 184 | P0 | 自动生成 | — |
| T02-064 | 02-workbench-tool-dialogs.spec.ts | 工作台 - 工具弹窗入口 › 数据库节点右键可打开数据同步弹窗 | 199 | P0 | 自动生成 | — |
| T02-065 | 02-workbench-tool-dialogs.spec.ts | 工作台 - 工具弹窗入口 › 数据库节点右键可打开数据对比弹窗 | 213 | P0 | 自动生成 | — |
| T02-066 | 02-workspace.spec.ts | 工作台 - 导航与布局 › 默认加载工作台页面 | 44 | P0 | 自动生成 | — |
| T02-067 | 02-workspace.spec.ts | 工作台 - 导航与布局 › 工作台包含编辑器区域 | 51 | P0 | 自动生成 | — |
| T02-068 | 02-workspace.spec.ts | 工作台 - 导航与布局 › 工作台包含对象树/侧边栏 | 57 | P0 | 自动生成 | — |
| T02-069 | 02-workspace.spec.ts | 工作台 - 导航与布局 › 工作台包含结果/输出面板 | 63 | P0 | 自动生成 | — |
| T02-070 | 02-workspace.spec.ts | 工作台 - 导航与布局 › 工作台包含 Tab 栏 | 69 | P0 | 自动生成 | — |
| T02-071 | 02-workspace.spec.ts | 工作台 - 多 Tab 操作 › 新建 Tab | 81 | P0 | 人工保留 | — |
| T02-072 | 02-workspace.spec.ts | 工作台 - 多 Tab 操作 › 切换 Tab | 97 | P0 | 人工保留 | — |
| T02-073 | 02-workspace.spec.ts | 工作台 - 多 Tab 操作 › 关闭 Tab | 111 | P0 | 人工保留 | — |
| T02-074 | 02-workspace.spec.ts | 工作台 - 多 Tab 操作 › 标签总览与 Ctrl+Tab 在 Monaco 聚焦时按冻结 MRU 连续循环 | 131 | P0 | 自动生成 | — |
| T02-075 | 02-workspace.spec.ts | 工作台 - SQL 执行 › [${db.dbType}] 执行 SELECT 查询 | 176 | P0 | 自动生成 | 循环 |
| T02-076 | 02-workspace.spec.ts | 工作台 - SQL 执行 › 执行结果包含列名 | 214 | P0 | 自动生成 | — |
| T02-077 | 02-workspace.spec.ts | 工作台 - SQL 执行 › 执行结果显示行数据 | 236 | P0 | 自动生成 | — |
| T02-078 | 02-workspace.spec.ts | 工作台 - SQL 执行 › 执行多条 SQL | 256 | P0 | 自动生成 | — |
| T02-079 | 02-workspace.spec.ts | 工作台 - 分页功能 › 分页控件存在 | 281 | P0 | 自动生成 | — |
| T02-080 | 02-workspace.spec.ts | 工作台 - 分页功能 › 切换分页页码 | 301 | P1 | 人工保留 | — |
| T02-081 | 02-workspace.spec.ts | 工作台 - 数据编辑 › 数据网格可点击行 | 330 | P0 | 自动生成 | — |
| T02-082 | 02-workspace.spec.ts | 工作台 - 数据编辑 › 新增行按钮存在 | 353 | P0 | 自动生成 | — |
| T02-083 | 02-workspace.spec.ts | 工作台 - AI 面板 › AI 面板可展开/折叠 | 406 | P0 | 自动生成 | — |
| T02-084 | 02-workspace.spec.ts | 工作台 - AI 面板 › AI 面板包含输入区域 | 411 | P0 | 自动生成 | — |
| T02-085 | 02-workspace.spec.ts | 工作台 - 对象树与元数据 › 对象树展示左侧面板 | 426 | P0 | 自动生成 | — |
| T02-086 | 02-workspace.spec.ts | 工作台 - 对象树与元数据 › 展开对象树节点 | 444 | P0 | 自动生成 | — |
| T02-087 | 02-workspace.spec.ts | 工作台 - 对象树与元数据 › 右键对象树节点显示上下文菜单 | 462 | P0 | 自动生成 | — |
| T02-088 | 02-workspace.spec.ts | 工作台 - 快捷键 › Ctrl+Enter 执行 SQL | 490 | P0 | 自动生成 | — |
| T02-089 | 02-workspace.spec.ts | 工作台 - 结果视图切换 › Grid/Tree/JSON/表单视图切换按钮存在 | 515 | P0 | 自动生成 | — |
| T02-090 | 02-workspace.spec.ts | 工作台 - 导出与保存 › 导出按钮存在 | 552 | P1 | 人工保留 | — |

#### T03 AI 助手（03-ai-assistant-agent-runtime.spec.ts、03-ai-assistant-mode-menu.spec.ts、03-ai-assistant.spec.ts、03-ai-execute-side-effect.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T03-001 | 03-ai-assistant-agent-runtime.spec.ts | AI 助手 Agent Runtime - mock 路由与状态机 › Agent · 查询数据 POST /api/ai/agent/runs 并携带当前上下文 payload | 226 | P1 | 自动生成 | — |
| T03-002 | 03-ai-assistant-agent-runtime.spec.ts | AI 助手 Agent Runtime - mock 路由与状态机 › 草稿模式 · 生成 SQL 只生成不执行（回落 generate SSE），且不请求 agent runs | 268 | P1 | 自动生成 | — |
| T03-003 | 03-ai-assistant-agent-runtime.spec.ts | AI 助手 Agent Runtime - mock 路由与状态机 › 智能模式（默认）下 /agent 命令强制进入 Agent Runtime 并剥离命令前缀 | 304 | P1 | 自动生成 | — |
| T03-004 | 03-ai-assistant-agent-runtime.spec.ts | AI 助手 Agent Runtime - mock 路由与状态机 › 工具模式下 /explain 不再回落旧端点，进入 Agent Runtime（2026-09-10 改版后实测） | 326 | P1 | 自动生成 | — |
| T03-005 | 03-ai-assistant-agent-runtime.spec.ts | AI 助手 Agent Runtime - mock 路由与状态机 › 同一 run 的重复 eventId 只应用一次，不重复追加回答 | 360 | P1 | 自动生成 | — |
| T03-006 | 03-ai-assistant-agent-runtime.spec.ts | AI 助手 Agent Runtime - mock 路由与状态机 › tool.started → tool.completed 合并为一张成功步骤卡 | 380 | P1 | 自动生成 | — |
| T03-007 | 03-ai-assistant-agent-runtime.spec.ts | AI 助手 Agent Runtime - mock 路由与状态机 › run.failed 在状态栏和当前 AI 消息显示后端失败原因 | 413 | P1 | 自动生成 | — |
| T03-008 | 03-ai-assistant-agent-runtime.spec.ts | AI 助手 Agent Runtime - mock 路由与状态机 › 点击运行状态栏停止按钮发送 DELETE /api/ai/agent/runs/{runId} | 433 | P1 | 自动生成 | — |
| T03-009 | 03-ai-assistant-agent-runtime.spec.ts | AI 助手 Agent Runtime - mock 路由与状态机 › run A 取消后启动 B，A 的迟到事件不污染 B 的消息和状态 | 459 | P1 | 自动生成 | — |
| T03-010 | 03-ai-assistant-mode-menu.spec.ts | AI 组合菜单 - 结构与默认态 › 弹层含 4 个模式项与 2 条分隔线，智能模式 7 个动作顺序正确，默认态唯一 active 与 check | 86 | P1 | 自动生成 | — |
| T03-011 | 03-ai-assistant-mode-menu.spec.ts | AI 组合菜单 - 模式与动作切换 › 切到工具模式：菜单保持打开、触发器变为 工具模式 · 通用问答、4 个动作顺序正确 | 132 | P1 | 自动生成 | — |
| T03-012 | 03-ai-assistant-mode-menu.spec.ts | AI 组合菜单 - 模式与动作切换 › 选择「生成 SQL」：菜单关闭、触发器与 placeholder 更新、焦点回到输入区 | 157 | P1 | 自动生成 | — |
| T03-013 | 03-ai-assistant-mode-menu.spec.ts | AI 组合菜单 - 模式与动作切换 › 关闭再打开菜单：保持已选动作；切模式再切回：动作重置为通用问答 | 179 | P1 | 自动生成 | — |
| T03-014 | 03-ai-assistant-mode-menu.spec.ts | AI 组合菜单 - 截图 › 组合菜单截图 ${viewport.width}x${viewport.height} ${theme} | 220 | P1 | 自动生成 | 循环 |
| T03-015 | 03-ai-assistant.spec.ts | AI 问数 - 导航与布局 › 从导航进入 AI 问数 | 34 | P1 | 自动生成 | — |
| T03-016 | 03-ai-assistant.spec.ts | AI 问数 - 导航与布局 › AI 问数页面包含问题输入区域 | 41 | P1 | 自动生成 | — |
| T03-017 | 03-ai-assistant.spec.ts | AI 问数 - 导航与布局 › AI 问数页面包含发送按钮 | 47 | P1 | 自动生成 | — |
| T03-018 | 03-ai-assistant.spec.ts | AI 问数 - 提供商 › 获取 AI 提供商列表 | 55 | P1 | 自动生成 | — |
| T03-019 | 03-ai-assistant.spec.ts | AI 问数 - SQL 生成 › [${db.dbType}] NL2SQL 生成 SQL 并执行只读查询 | 66 | P1 | 自动生成 | 循环 |
| T03-020 | 03-ai-assistant.spec.ts | AI 问数 - 结果工作区 › 页面展示问数工作区骨架（SQL 面板与结果 tabs 在首轮问答后挂载） | 115 | P1 | 自动生成 | — |
| T03-021 | 03-ai-assistant.spec.ts | AI 问数 - 结果工作区 › 输入为空时发送按钮不可用 | 124 | P1 | 自动生成 | — |
| T03-022 | 03-ai-execute-side-effect.spec.ts | AI 执行模式写库副作用核验 - 真实 Agent 循环 + 真实 MySQL + 本地 mock LLM › A 执行模式真实 SELECT：sql.execute_select 真执行，回答与独立回查逐字段一致 | 429 | P1 | 自动生成 | — |
| T03-023 | 03-ai-execute-side-effect.spec.ts | AI 执行模式写库副作用核验 - 真实 Agent 循环 + 真实 MySQL + 本地 mock LLM › B 执行模式写意图：仅生成 INSERT 草稿与人工审查卡，目标表零变化 | 514 | P1 | 自动生成 | — |

#### T04 元数据（04-metadata.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T04-001 | 04-metadata.spec.ts | 元数据 - hermetic 对象树用户旅程 › 展开连接与数据库会发送精确查询并展示响应表名 | 141 | P0 | 自动生成 | — |
| T04-002 | 04-metadata.spec.ts | 元数据 - hermetic 对象树用户旅程 › 从表右键生成 INSERT，table-detail payload 与列数据进入编辑器 | 155 | P0 | 自动生成 | — |
| T04-003 | 04-metadata.spec.ts | 元数据 - hermetic 对象树用户旅程 › 视图文件夹刷新会重新请求并展示新增响应项 | 184 | P0 | 自动生成 | — |
| T04-004 | 04-metadata.spec.ts | 元数据 - hermetic 对象树用户旅程 › 表元数据业务失败会显示具体错误且不伪造空表成功 | 220 | P0 | 自动生成 | — |
| T04-005 | 04-metadata.spec.ts | 元数据 - hermetic 对象树用户旅程 › 真实函数/存储过程/触发器终态需要可写外部数据库，当前 hermetic API 不提供对象创建能力 | 246 | P0 | 自动生成 | — |

#### T05 工具中心（05-tool-core-actions.spec.ts、05-tool-core-data.spec.ts、05-tool-core-ops-ai.spec.ts、05-tool-core-structure.spec.ts、05-tool-real-batch-sql.spec.ts、05-tool-real-big-data-export.spec.ts、05-tool-real-data-compare.spec.ts、05-tool-real-data-dictionary.spec.ts、05-tool-real-data-generator.spec.ts、05-tool-real-data-import.spec.ts、05-tool-real-data-sync.spec.ts、05-tool-real-data-transfer.spec.ts、05-tool-real-er-modeling.spec.ts、05-tool-real-export-hardening.spec.ts、05-tool-real-import-hardening.spec.ts、05-tool-real-schema-compare.spec.ts、05-tool-real-sql-snippets.spec.ts、05-tool-real-sync-hardening.spec.ts、05-tool-visual-audit.spec.ts、05-tool-visual-layout.spec.ts、05-tools.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T05-001 | 05-tool-core-actions.spec.ts | 工具中心 - 核心按钮与副作用 › SQL 代码片段新建保存后刷新列表并显示新片段 | 59 | P1 | 人工保留 | — |
| T05-002 | 05-tool-core-actions.spec.ts | 工具中心 - 核心按钮与副作用 › 执行计划分析会请求 explain 接口并展示统计结果 | 93 | P1 | 人工保留 | — |
| T05-003 | 05-tool-core-actions.spec.ts | 工具中心 - 核心按钮与副作用 › 备份恢复新建备份会请求创建接口并刷新备份列表 | 119 | P1 | 人工保留 | — |
| T05-004 | 05-tool-core-actions.spec.ts | 工具中心 - 核心按钮与副作用 › 数据同步：选择源目标后生成同步脚本 | 151 | P1 | 自动生成 | — |
| T05-005 | 05-tool-core-actions.spec.ts | 工具中心 - 核心按钮与副作用 › 数据对比：选择表后展示差异统计 | 216 | P1 | 自动生成 | — |
| T05-006 | 05-tool-core-actions.spec.ts | 工具中心 - 核心按钮与副作用 › 数据传输：配置源目标后执行任务并展示结果 | 273 | P1 | 自动生成 | — |
| T05-007 | 05-tool-core-actions.spec.ts | 工具中心 - 核心按钮与副作用 › 数据迁移：选择目标后展示迁移预检结果 | 318 | P1 | 自动生成 | — |
| T05-008 | 05-tool-core-actions.spec.ts | 工具中心 - 核心按钮与副作用 › ER 图：选择连接后渲染关系图节点 | 357 | P1 | 自动生成 | — |
| T05-009 | 05-tool-core-actions.spec.ts | 工具中心 - 核心按钮与副作用 › ER 建模：选择连接后加载画布与属性面板 | 384 | P1 | 自动生成 | — |
| T05-010 | 05-tool-core-actions.spec.ts | 工具中心 - 核心按钮与副作用 › 数据字典：连接数据源后加载表与字段详情 | 411 | P1 | 自动生成 | — |
| T05-011 | 05-tool-core-actions.spec.ts | 工具中心 - 核心按钮与副作用 › 导出任务：打开后展示任务列表与状态 | 449 | P1 | 自动生成 | — |
| T05-012 | 05-tool-core-data.spec.ts | 工具核心操作 - 数据工具 › 数据同步打开后显示配置界面 | 17 | P1 | 人工保留 | — |
| T05-013 | 05-tool-core-data.spec.ts | 工具核心操作 - 数据工具 › 数据对比打开后显示配置界面 | 25 | P1 | 人工保留 | — |
| T05-014 | 05-tool-core-data.spec.ts | 工具核心操作 - 数据工具 › 数据传输打开后显示配置界面 | 33 | P1 | 人工保留 | — |
| T05-015 | 05-tool-core-data.spec.ts | 工具核心操作 - 数据工具 › 大数据导出打开后显示 SQL 输入 | 41 | P1 | 人工保留 | — |
| T05-016 | 05-tool-core-data.spec.ts | 工具核心操作 - 数据工具 › 导出任务打开后显示任务列表 | 48 | P1 | 人工保留 | — |
| T05-017 | 05-tool-core-data.spec.ts | 工具核心操作 - 数据工具 › 数据导入打开后显示文件上传 | 55 | P1 | 人工保留 | — |
| T05-018 | 05-tool-core-data.spec.ts | 工具核心操作 - 数据工具 › 数据生成器打开后显示规则区域 | 62 | P1 | 人工保留 | — |
| T05-019 | 05-tool-core-data.spec.ts | 工具核心操作 - 数据工具 › 数据备份与恢复打开后显示连接入口 | 70 | P1 | 人工保留 | — |
| T05-020 | 05-tool-core-ops-ai.spec.ts | 工具核心操作 - 运维工具 › SQL 脚本执行器打开后显示文件选择与执行按钮 | 17 | P1 | 自动生成 | — |
| T05-021 | 05-tool-core-ops-ai.spec.ts | 工具核心操作 - 运维工具 › 服务器监控打开后显示数据源与指标区域 | 25 | P1 | 人工保留 | — |
| T05-022 | 05-tool-core-ops-ai.spec.ts | 工具核心操作 - AI & BI › SQL 代码片段打开后显示片段列表与新建按钮 | 43 | P1 | 人工保留 | — |
| T05-023 | 05-tool-core-ops-ai.spec.ts | 工具核心操作 - AI & BI › 可视化执行计划打开后显示 SQL 输入与分析按钮 | 51 | P1 | 人工保留 | — |
| T05-024 | 05-tool-core-structure.spec.ts | 工具核心操作 - 结构工具 › 结构对比打开后显示源目标选择 | 17 | P1 | 人工保留 | — |
| T05-025 | 05-tool-core-structure.spec.ts | 工具核心操作 - 结构工具 › ER 图打开后显示数据库与表选择 | 25 | P1 | 人工保留 | — |
| T05-026 | 05-tool-core-structure.spec.ts | 工具核心操作 - 结构工具 › DDL 导出打开后显示导出选项 | 33 | P1 | 人工保留 | — |
| T05-027 | 05-tool-core-structure.spec.ts | 工具核心操作 - 结构工具 › ER 建模打开后显示建模画布 | 41 | P1 | 人工保留 | — |
| T05-028 | 05-tool-core-structure.spec.ts | 工具核心操作 - 结构工具 › 数据字典打开后显示数据源与导出按钮 | 48 | P1 | 人工保留 | — |
| T05-029 | 05-tool-real-batch-sql.spec.ts | 真实 DB - SQL 脚本执行器 › MySQL 脚本写入唯一临时表并可回查 | 43 | P1 | 自动生成 | — |
| T05-030 | 05-tool-real-big-data-export.spec.ts | 真实 DB - 大数据导出 › MySQL 按 SQL 创建导出任务并下载验证文件内容 | 31 | P1 | 自动生成 | — |
| T05-031 | 05-tool-real-data-compare.spec.ts | 真实 DB - 数据对比 › MySQL 同库两表行级对比展示差异统计 | 92 | P1 | 自动生成 | — |
| T05-032 | 05-tool-real-data-compare.spec.ts | 真实 DB - 数据对比 › MySQL 跨数据源同名表对比差异行数与主键精确断言 | 197 | P1 | 自动生成 | — |
| T05-033 | 05-tool-real-data-dictionary.spec.ts | T6 数据字典真实导出 - ${dbType} › 对象树多入口导出内容与真实 metadata 一致 | 726 | P1 | 自动生成 | 循环 |
| T05-034 | 05-tool-real-data-generator.spec.ts | 真实 DB - 数据生成器加固 › 对象树进入、预览零副作用、任务统计、失败统计和刷新恢复均与数据库一致 | 305 | P1 | 自动生成 | — |
| T05-035 | 05-tool-real-data-generator.spec.ts | 真实 DB - 数据生成器 - ${engine} › 规则设置→预览→生成→库内行数回查 | 498 | P1 | 自动生成 | 循环 |
| T05-036 | 05-tool-real-data-import.spec.ts | 真实 DB - 数据导入 › 选择数据源后打开导入向导 | 14 | P1 | 自动生成 | — |
| T05-037 | 05-tool-real-data-sync.spec.ts | 真实 DB - 数据同步 - ${engine} › 跨库结构同步完成对比并生成脚本 | 97 | P1 | 自动生成 | 循环 |
| T05-038 | 05-tool-real-data-transfer.spec.ts | 真实 DB - 数据传输 - ${engine} › 同库表映射传输后展示行数 | 101 | P1 | 自动生成 | 循环 |
| T05-039 | 05-tool-real-er-modeling.spec.ts | T7 ER 真实逆向 - ${dbType} › 对象树上下文加载节点、PK/FK、索引和 parent→child 关系 | 377 | P1 | 自动生成 | 循环 |
| T05-040 | 05-tool-real-er-modeling.spec.ts | T8 ER 模型持久化与 JSON 往返 › 真实模型保存、重开、删除、导入及数据源隔离 | 510 | P1 | 自动生成 | — |
| T05-041 | 05-tool-real-er-modeling.spec.ts | 模型 DDL 下载、真实执行、metadata 回查、再次逆向与非空白 PNG | 803 | P1 | 自动生成 | 循环 |
| T05-042 | 05-tool-real-export-hardening.spec.ts | T3 real SQLite object-tree exports › downloads parseable data files and executable full schema DDL | 80 | P1 | 自动生成 | — |
| T05-043 | 05-tool-real-import-hardening.spec.ts | T2 真实 SQLite 数据导入加固 › 对象树导入真实写入、失败恢复和 overwrite 均可独立回查 | 35 | P1 | 自动生成 | — |
| T05-044 | 05-tool-real-schema-compare.spec.ts | 真实 DB - 结构对比 › MySQL 跨隔离数据源唯一表结构差异可见 | 238 | P1 | 自动生成 | — |
| T05-045 | 05-tool-real-sql-snippets.spec.ts | 真实 DB - SQL 代码片段 › 可新建、展示并删除 SQL 片段 | 5 | P1 | 自动生成 | — |
| T05-046 | 05-tool-real-sync-hardening.spec.ts | T1 真实 SQLite 数据同步加固 › 对象树同步真实执行、逐条耗时、二次比较和失败恢复闭环 | 49 | P1 | 自动生成 | — |
| T05-047 | 05-tool-visual-audit.spec.ts | Tool center full visual audit › ${scenario.id}: tools page grid and launcher | 456 | P2 | 自动生成 | 循环 |
| T05-048 | 05-tool-visual-audit.spec.ts | Tool center full visual audit › ${scenario.id}: all hosted tools | 609 | P2 | 自动生成 | 循环 |
| T05-049 | 05-tool-visual-audit.spec.ts | Tool center full visual audit › ${scenario.id}: all connection-context tools | 659 | P2 | 自动生成 | 循环 |
| T05-050 | 05-tool-visual-audit.spec.ts | Tool center full visual audit › launch mapping: AI tools open a real surface | 713 | P2 | 自动生成 | — |
| T05-051 | 05-tool-visual-layout.spec.ts | Tool center visual layout contracts › schema compare fills the desktop tool host | 206 | P2 | 自动生成 | — |
| T05-052 | 05-tool-visual-layout.spec.ts | Tool center visual layout contracts › schema compare stacks cleanly at the compact breakpoint | 233 | P2 | 自动生成 | — |
| T05-053 | 05-tools.spec.ts | 工具中心 - 导航与布局 › 从导航打开工具中心弹窗 | 24 | P1 | 自动生成 | — |
| T05-054 | 05-tools.spec.ts | 工具中心 - 导航与布局 › 展示工具分类 | 30 | P0 | 人工保留 | — |
| T05-055 | 05-tools.spec.ts | 工具中心 - 导航与布局 › 展示全部本地工具卡片 | 37 | P0 | 人工保留 | — |
| T05-056 | 05-tools.spec.ts | 工具中心 - 导航与布局 › 工具卡片显示上线状态标签 | 52 | P0 | 人工保留 | — |
| T05-057 | 05-tools.spec.ts | 工具中心 - 搜索过滤 › 搜索工具按名称过滤 | 61 | P1 | 人工保留 | — |
| T05-058 | 05-tools.spec.ts | 工具中心 - 搜索过滤 › 清空搜索后展示所有工具 | 69 | P1 | 人工保留 | — |
| T05-059 | 05-tools.spec.ts | 工具中心 - 工具点击 › 点击首个工具卡片出现响应 | 80 | P0 | 人工保留 | — |
| T05-060 | 05-tools.spec.ts | 工具中心 - 工具点击 › 已上线内嵌工具统一在插件市场弹窗内打开 | 91 | P0 | 人工保留 | — |
| T05-061 | 05-tools.spec.ts | 工具中心 - 工具使用记录 API › 获取工具使用记录列表 | 106 | P1 | 人工保留 | — |
| T05-062 | 05-tools.spec.ts | 工具中心 - 工具使用记录 API › 按工具类型筛选记录 | 113 | P1 | 人工保留 | — |
| T05-063 | 05-tools.spec.ts | 工具中心 - 工具使用记录 API › 按状态筛选记录 | 119 | P1 | 人工保留 | — |
| T05-064 | 05-tools.spec.ts | 工具中心 - 工具使用记录 API › 工具记录分页 | 125 | P1 | 人工保留 | — |

#### T06 结构对比（06-schema-compare.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T06-001 | 06-schema-compare.spec.ts | 结构对比 - 导航与布局 › 直接访问结构对比页面 | 14 | P1 | 自动生成 | — |
| T06-002 | 06-schema-compare.spec.ts | 结构对比 - 导航与布局 › 结构对比页面包含源/目标选择 | 21 | P1 | 自动生成 | — |
| T06-003 | 06-schema-compare.spec.ts | 结构对比 - 功能测试 › 选择数据源后显示数据库 | 33 | P1 | 自动生成 | — |
| T06-004 | 06-schema-compare.spec.ts | 结构对比 - 功能测试 › schema compare sends numeric ids and renders verified diff data | 63 | P1 | 自动生成 | — |

#### T07 SQL 历史与结构变更（07-schema-change-history-real-ddl.spec.ts、07-schema-change-history.spec.ts、07-sql-history.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T07-001 | 07-schema-change-history-real-ddl.spec.ts | Schema change history real DDL persistence (MySQL) › B06-1 真库 CREATE/ALTER DDL：变更历史页面行字段、风险分级与详情 | 218 | P1 | 自动生成 | — |
| T07-002 | 07-schema-change-history-real-ddl.spec.ts | Schema change history real DDL persistence (MySQL) › B06-2 API 独立回查：DDL 历史落库字段与风险解析 | 253 | P1 | 自动生成 | — |
| T07-003 | 07-schema-change-history.spec.ts | Schema Change History - DDL tracking › renders page, boundary notice, filters and DDL rows | 66 | P1 | 自动生成 | — |
| T07-004 | 07-schema-change-history.spec.ts | Schema Change History - DDL tracking › opens DDL detail dialog and copies SQL | 83 | P1 | 自动生成 | — |
| T07-005 | 07-schema-change-history.spec.ts | Schema Change History - DDL tracking › exports markdown and sql files | 95 | P1 | 自动生成 | — |
| T07-006 | 07-schema-change-history.spec.ts | Schema Change History - DDL tracking › SQL history shortcut opens schema change dialog without route navigation | 107 | P1 | 自动生成 | — |
| T07-007 | 07-sql-history.spec.ts | SQL 历史 - hermetic 用户旅程 › 从导航查询历史，筛选 payload 与失败详情数据一致 | 85 | P1 | 自动生成 | — |
| T07-008 | 07-sql-history.spec.ts | SQL 历史 - hermetic 用户旅程 › 复制按钮把响应中的 SQL 写入系统剪贴板 | 124 | P1 | 自动生成 | — |
| T07-009 | 07-sql-history.spec.ts | SQL 历史 - hermetic 用户旅程 › JSON 导出文件包含当前响应的完整记录终态 | 139 | P1 | 自动生成 | — |
| T07-010 | 07-sql-history.spec.ts | SQL 历史 - hermetic 用户旅程 › 历史查询业务失败会展示后端错误且不保留陈旧行 | 161 | P1 | 自动生成 | — |

#### T08 设置中心（08-settings-network-proxy.spec.ts、08-settings-runtime-diagnostics.spec.ts、08-settings.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T08-001 | 08-settings-network-proxy.spec.ts | 设置 - 网络代理与日期时间格式 › 三种代理模式、手动认证字段与保存后即时生效信息 | 113 | P1 | 自动生成 | — |
| T08-002 | 08-settings-network-proxy.spec.ts | 设置 - 网络代理与日期时间格式 › 已存密码显示为掩码并原样回传，SOCKS5 与后端告警都要提示 | 161 | P1 | 自动生成 | — |
| T08-003 | 08-settings-network-proxy.spec.ts | 设置 - 网络代理与日期时间格式 › 日期时间格式使用包含 7 个预设项的下拉框 | 196 | P1 | 自动生成 | — |
| T08-004 | 08-settings-runtime-diagnostics.spec.ts | Settings runtime & diagnostics sections (hermetic) › SET-039 运行时分区渲染 radio 全集与内存状态行 | 137 | P1 | 自动生成 | — |
| T08-005 | 08-settings-runtime-diagnostics.spec.ts | Settings runtime & diagnostics sections (hermetic) › SET-040 自定义堆 3.5 GB：PUT payload 字段值与成功反馈 | 156 | P1 | 自动生成 | — |
| T08-006 | 08-settings-runtime-diagnostics.spec.ts | Settings runtime & diagnostics sections (hermetic) › SET-041 预设与自动模式：PUT payload 精确字段值 | 174 | P1 | 自动生成 | — |
| T08-007 | 08-settings-runtime-diagnostics.spec.ts | Settings runtime & diagnostics sections (hermetic) › SET-042 「保存后需手动重启」分支：warning 文案且不触发重载 | 191 | P1 | 自动生成 | — |
| T08-008 | 08-settings-runtime-diagnostics.spec.ts | Settings runtime & diagnostics sections (hermetic) › SET-043 诊断分区日志行数切换：GET lines 参数与内容逐字渲染 | 207 | P1 | 自动生成 | — |
| T08-009 | 08-settings-runtime-diagnostics.spec.ts | Settings runtime & diagnostics sections (hermetic) › SET-044 日志级别 POST 参数、成功文案与导出诊断包降级提示 | 223 | P1 | 自动生成 | — |
| T08-010 | 08-settings.spec.ts | 设置 - 打开与导航 › SET-001 [无前置数据] 从顶部导航打开设置对话框，全部分区可见 | 470 | P1 | 自动生成 | — |
| T08-011 | 08-settings.spec.ts | 设置 - 打开与导航 › SET-001 [无前置数据] 直接访问 /settings 页面，全部分区可见 | 477 | P1 | 自动生成 | — |
| T08-012 | 08-settings.spec.ts | 设置 - 导入导出与恢复默认 › SET-002 [使用临时文件后删除] 导出设置为 JSON 并包含 UI/快捷键配置 | 490 | P1 | 自动生成 | — |
| T08-013 | 08-settings.spec.ts | 设置 - 导入导出与恢复默认 › SET-003 [使用临时文件后删除/修改设置后恢复] 导入合法 JSON 后配置生效并提示成功 | 508 | P1 | 自动生成 | — |
| T08-014 | 08-settings.spec.ts | 设置 - 导入导出与恢复默认 › SET-004 [使用临时文件后删除] 导入非法 JSON 显示错误且不破坏当前配置 | 537 | P1 | 自动生成 | — |
| T08-015 | 08-settings.spec.ts | 设置 - 导入导出与恢复默认 › SET-005 [修改设置后恢复] 点击恢复默认并确认后恢复 UI 默认值 | 555 | P1 | 自动生成 | — |
| T08-016 | 08-settings.spec.ts | 设置 - 通用 › SET-006 [修改设置后恢复] 切换界面密度后 localStorage 更新 | 585 | P1 | 自动生成 | — |
| T08-017 | 08-settings.spec.ts | 设置 - 外观 › SET-007 [修改设置后恢复] 切换主题模式（跟随/暗色/亮色）后全局主题生效 | 609 | P1 | 自动生成 | — |
| T08-018 | 08-settings.spec.ts | 设置 - 外观 › SET-008 [修改设置后恢复] 点击 8 个强调色后 accent 更新且 active 状态正确 | 626 | P1 | 自动生成 | — |
| T08-019 | 08-settings.spec.ts | 设置 - 外观 › SET-009 [修改设置后恢复] 调整基础字号 slider 后 localStorage 更新 | 642 | P1 | 自动生成 | — |
| T08-020 | 08-settings.spec.ts | 设置 - 外观 › SET-010 [修改设置后恢复] 切换背景氛围后 wallpaper 属性更新 | 660 | P1 | 自动生成 | — |
| T08-021 | 08-settings.spec.ts | 设置 - 外观 › SET-011 [使用临时文件后删除/修改设置后恢复] 上传自定义壁纸后生效，清除后恢复无壁纸 | 691 | P1 | 自动生成 | — |
| T08-022 | 08-settings.spec.ts | 设置 - 编辑器 › SET-012 [行为覆盖] 切换 Tab 缩进后设置项保存并影响 Monaco tabSize | 728 | P1 | 自动生成 | — |
| T08-023 | 08-settings.spec.ts | 设置 - 编辑器 › SET-013 [行为覆盖] 切换关键字大小写后设置项保存并影响格式化输出 | 747 | P1 | 自动生成 | — |
| T08-024 | 08-settings.spec.ts | 设置 - 编辑器 › SET-014 [修改设置后恢复] 切换自动保存开关后状态保存 | 768 | P1 | 自动生成 | — |
| T08-025 | 08-settings.spec.ts | 设置 - 查询与结果 › SET-015 [行为覆盖] 查询超时会中止工作台 SQL 请求并展示超时错误 | 790 | P1 | 自动生成 | — |
| T08-026 | 08-settings.spec.ts | 设置 - 查询与结果 › SET-016 [行为覆盖] 结果行上限会作为 SELECT 请求 limit 发送 | 802 | P1 | 自动生成 | — |
| T08-027 | 08-settings.spec.ts | 设置 - 查询与结果 › SET-017 [行为覆盖] AutoCommit 关闭时非查询 SQL 使用事务执行 | 810 | P1 | 自动生成 | — |
| T08-028 | 08-settings.spec.ts | 设置 - SQL 安全 › SET-018 [修改 API 设置后恢复] 切换服务端 SQL 安全守卫后 API 设置更新 | 823 | P1 | 自动生成 | — |
| T08-029 | 08-settings.spec.ts | 设置 - SQL 安全 › SET-019 [修改 API 设置后恢复] 切换服务端只读默认后 API 设置更新 | 840 | P1 | 自动生成 | — |
| T08-030 | 08-settings.spec.ts | 设置 - SQL 安全 › SET-020 [修改设置后恢复] 切换生产环境保护开关后状态保存 | 857 | P1 | 自动生成 | — |
| T08-031 | 08-settings.spec.ts | 设置 - SQL 安全 › SET-021 [修改设置后恢复] 切换危险 SQL 确认策略后设置保存 | 873 | P1 | 自动生成 | — |
| T08-032 | 08-settings.spec.ts | 设置 - AI 助手 › SET-022 [行为覆盖] 默认模型会进入工作台 AI 生成请求 | 895 | P1 | 自动生成 | — |
| T08-033 | 08-settings.spec.ts | 设置 - AI 助手 › SET-023 [行为覆盖] Temperature 会进入工作台 AI 生成请求 | 903 | P1 | 自动生成 | — |
| T08-034 | 08-settings.spec.ts | 设置 - AI 助手 › SET-024 [行为覆盖] 关闭流式输出后工作台 AI 使用非流式接口 | 911 | P1 | 自动生成 | — |
| T08-035 | 08-settings.spec.ts | 设置 - AI 助手 › SET-025 [行为覆盖] 开启显示用量后 AI 响应展示 tokenUsage | 921 | P1 | 自动生成 | — |
| T08-036 | 08-settings.spec.ts | 设置 - AI 供应商 › SET-026 [无前置数据] 打开 AI 供应商分区后表格、展开行、启用开关、编辑、更多菜单可见 | 935 | P1 | 自动生成 | — |
| T08-037 | 08-settings.spec.ts | 设置 - AI 供应商 › SET-027 [无前置数据/依赖内置模板] 添加内置供应商后已存在则启用/不存在则保存 | 947 | P1 | 自动生成 | — |
| T08-038 | 08-settings.spec.ts | 设置 - AI 供应商 › SET-028 [创建临时供应商后删除] 自定义添加供应商后新 provider 出现在列表 | 982 | P1 | 自动生成 | — |
| T08-039 | 08-settings.spec.ts | 设置 - AI 供应商 › SET-029 [创建临时供应商后删除] 编辑供应商后列表更新且不回显原 apiKey | 1019 | P1 | 自动生成 | — |
| T08-040 | 08-settings.spec.ts | 设置 - AI 供应商 › SET-030 [创建临时供应商后删除] 启用/禁用供应商开关状态更新 | 1060 | P1 | 自动生成 | — |
| T08-041 | 08-settings.spec.ts | 设置 - AI 供应商 › SET-031 [创建临时供应商后删除] 更多 -> 设为默认后默认标签切换 | 1089 | P1 | 自动生成 | — |
| T08-042 | 08-settings.spec.ts | 设置 - AI 供应商 › SET-032 [创建临时供应商后删除] 更多 -> 测试供应商后显示明确失败提示 | 1121 | P1 | 自动生成 | — |
| T08-043 | 08-settings.spec.ts | 设置 - AI 供应商 › SET-033 [创建临时供应商后删除] 删除自定义供应商后列表不再显示，内置供应商无删除项 | 1149 | P1 | 自动生成 | — |
| T08-044 | 08-settings.spec.ts | 设置 - 快捷键 › SET-034 [无前置数据] 打开快捷键分区后分组、绑定、录制、重置单项、恢复默认可见 | 1195 | P1 | 自动生成 | — |
| T08-045 | 08-settings.spec.ts | 设置 - 快捷键 › SET-035 [修改设置后恢复] 录制快捷键后绑定更新，重置单项后恢复默认 | 1206 | P1 | 自动生成 | — |
| T08-046 | 08-settings.spec.ts | 设置 - 虚拟主键 › SET-036 [无前置数据] 打开虚拟主键分区后表格加载且删除操作可用 | 1244 | P1 | 自动生成 | — |
| T08-047 | 08-settings.spec.ts | 设置 - 诊断与日志 › SET-037 [无前置数据/依赖后端日志] 打开诊断与日志并刷新后日志文本加载 | 1271 | P1 | 自动生成 | — |
| T08-048 | 08-settings.spec.ts | 设置 - 关于 › SET-038 [无前置数据] 打开关于分区后版本与产品信息可见 | 1301 | P1 | 自动生成 | — |
| T08-049 | 08-settings.spec.ts | 设置 - API 验证 › [无前置数据/修改 API 设置后恢复] 获取 SQL 安全设置 | 1317 | P1 | 自动生成 | — |
| T08-050 | 08-settings.spec.ts | 设置 - API 验证 › [修改 API 设置后恢复] 更新 SQL 安全设置 | 1324 | P1 | 自动生成 | — |

#### T09 多库对象浏览（09-multi-db-objects.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T09-001 | 09-multi-db-objects.spec.ts | 多数据库对象创建 - 可选环境未启用 › [${db.dbType}] optional environment is not enabled | 551 | P1 | 自动生成 | 循环 |
| T09-002 | 09-multi-db-objects.spec.ts | 多数据库对象创建 - 连接与建表 › [${db.dbType}-${idx}] 创建数据源并测试连接 | 559 | P1 | 自动生成 | — |
| T09-003 | 09-multi-db-objects.spec.ts | 多数据库对象创建 - 创建表与数据 › [${db.dbType}-${idx}] 创建测试表并插入数据 | 584 | P1 | 自动生成 | — |
| T09-004 | 09-multi-db-objects.spec.ts | 多数据库对象创建 - 创建视图 › [${db.dbType}-${idx}] 创建测试视图 | 643 | P1 | 自动生成 | — |
| T09-005 | 09-multi-db-objects.spec.ts | 多数据库对象创建 - 创建存储过程/函数 › [${db.dbType}-${idx}] 创建测试存储过程 | 695 | P1 | 自动生成 | — |
| T09-006 | 09-multi-db-objects.spec.ts | 多数据库对象创建 - 创建触发器 › [${db.dbType}-${idx}] 创建测试触发器 | 750 | P1 | 自动生成 | — |
| T09-007 | 09-multi-db-objects.spec.ts | 多数据库对象创建 - 表详情与元数据 › [${db.dbType}-${idx}] 获取表详情（含列信息） | 819 | P1 | 自动生成 | — |
| T09-008 | 09-multi-db-objects.spec.ts | 多数据库对象树 UI 适配 (NDB-010) › [${db.dbType} 连接可用] 对象树展开、右键菜单与数据预览/DDL 适配 | 1118 | P1 | 自动生成 | 循环 |

#### T10 NoSQL（10-nosql.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T10-001 | 10-nosql.spec.ts | Redis - 连接与数据操作 › [Redis 连接可用] Redis 连接测试 | 107 | P1 | 自动生成 | 条件 |
| T10-002 | 10-nosql.spec.ts | Redis - 连接与数据操作 › [Redis 连接可用] Redis 获取数据库列表 | 123 | P1 | 自动生成 | 条件 |
| T10-003 | 10-nosql.spec.ts | Redis - 连接与数据操作 › [Redis 连接可用] Redis 写入并读取 String 键值 | 132 | P1 | 自动生成 | 条件 |
| T10-004 | 10-nosql.spec.ts | Redis - 连接与数据操作 › [Redis 连接可用] Redis Hash 操作 | 153 | P1 | 自动生成 | 条件 |
| T10-005 | 10-nosql.spec.ts | Redis - 连接与数据操作 › [Redis 连接可用] Redis List 操作 | 168 | P1 | 自动生成 | 条件 |
| T10-006 | 10-nosql.spec.ts | Redis - 连接与数据操作 › [Redis 连接可用] Redis Set 写入并读取成员 (NDB-003) | 184 | P1 | 自动生成 | 条件 |
| T10-007 | 10-nosql.spec.ts | Redis - 连接与数据操作 › [Redis 连接可用] Redis ZSet 写入并读取成员 (NDB-003) | 208 | P1 | 自动生成 | 条件 |
| T10-008 | 10-nosql.spec.ts | Redis - 连接与数据操作 › [Redis 连接可用] Redis 删除 Key 后扫描确认消失（API 方式验证删除行为）(NDB-004) | 231 | P1 | 自动生成 | 条件 |
| T10-009 | 10-nosql.spec.ts | MongoDB - 连接与数据操作 › [Mongo 连接可用] MongoDB 连接测试 | 296 | P1 | 自动生成 | 条件 |
| T10-010 | 10-nosql.spec.ts | MongoDB - 连接与数据操作 › [Mongo 连接可用] MongoDB 获取数据库列表 | 308 | P1 | 自动生成 | 条件 |
| T10-011 | 10-nosql.spec.ts | MongoDB - 连接与数据操作 › [Mongo 连接可用] MongoDB 创建集合并插入文档 | 316 | P1 | 自动生成 | 条件 |
| T10-012 | 10-nosql.spec.ts | MongoDB - 连接与数据操作 › [Mongo 连接可用] MongoDB 聚合查询 | 340 | P1 | 自动生成 | 条件 |
| T10-013 | 10-nosql.spec.ts | MongoDB - 连接与数据操作 › [Mongo 连接可用] MongoDB 获取集合列表 | 364 | P1 | 自动生成 | 条件 |
| T10-014 | 10-nosql.spec.ts | MongoDB - UI 模板生成 (NDB-007) › NDB-007 [mock] MongoDB 集合右键生成 find/count 模板 | 515 | P1 | 自动生成 | — |
| T10-015 | 10-nosql.spec.ts | MongoDB - UI 模板生成 (NDB-007) › [Mongo 连接可用] 右键集合生成 find/count 模板 | 539 | P1 | 自动生成 | — |

#### T100 Oracle 工具页（100-oracle-common-tools-ui.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T100-001 | 100-oracle-common-tools-ui.spec.ts | Oracle 固定连接：数据导入与大数据导出完整 UI 闭环 | 328 | P1 | 自动生成 | — |

#### T101 Oracle 生成器与数据传输（101-oracle-generator-transfer-ui.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T101-001 | 101-oracle-generator-transfer-ui.spec.ts | Oracle ID=6 数据生成器与数据传输真实 headed UI 闭环 | 339 | P1 | 自动生成 | — |

#### T102 Oracle ER 图与数据字典（102-oracle-er-dictionary-ui.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T102-001 | 102-oracle-er-dictionary-ui.spec.ts | Oracle ID=6 ER 与数据字典真实 headed UI 全流程 | 635 | P1 | 自动生成 | — |

#### T11 已保存查询（11-saved-queries.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T11-001 | 11-saved-queries.spec.ts | 保存查询 - CRUD › 创建 SQL 代码片段 | 13 | P1 | 自动生成 | — |
| T11-002 | 11-saved-queries.spec.ts | 保存查询 - CRUD › 创建带数据源的 SQL 片段 | 24 | P1 | 自动生成 | — |
| T11-003 | 11-saved-queries.spec.ts | 保存查询 - CRUD › 按分类查询片段 | 34 | P1 | 自动生成 | — |
| T11-004 | 11-saved-queries.spec.ts | 保存查询 - CRUD › 关键字搜索片段 | 60 | P1 | 自动生成 | — |
| T11-005 | 11-saved-queries.spec.ts | 保存查询 - CRUD › 查询分类列表 | 72 | P1 | 自动生成 | — |
| T11-006 | 11-saved-queries.spec.ts | 保存查询 - UI 验证 › 片段管理页面可访问 | 82 | P1 | 自动生成 | — |

#### T12 工作台本地 MySQL 真库（12-workbench-local-mysql.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T12-001 | 12-workbench-local-mysql.spec.ts | 工作台 - 真实 MySQL 主流程 › 固定连接和数据库上下文可执行 SQL | 451 | P0 | 自动生成 | — |
| T12-002 | 12-workbench-local-mysql.spec.ts | 工作台 - 真实 MySQL 主流程 › Tab 操作和 SQL 编辑器 AI Prompt 入口可用 | 464 | P0 | 自动生成 | — |
| T12-003 | 12-workbench-local-mysql.spec.ts | 工作台 - 真实 MySQL 主流程 › 查询结果、视图切换、分页和导出菜单可用 | 480 | P0 | 自动生成 | — |
| T12-004 | 12-workbench-local-mysql.spec.ts | 工作台 - 真实 MySQL 主流程 › 数据编辑入口和结果 AI 问数抽屉可打开 | 629 | P0 | 自动生成 | — |
| T12-005 | 12-workbench-local-mysql.spec.ts | 工作台 - 真实 MySQL 主流程 › 对象树、快捷键、批量结果和执行历史入口可用 | 648 | P0 | 自动生成 | — |
| T12-006 | 12-workbench-local-mysql.spec.ts | 工作台 - 真实 MySQL 主流程 › 连接断开后可按需恢复并继续执行 SQL | 746 | P0 | 自动生成 | — |
| T12-007 | 12-workbench-local-mysql.spec.ts | 工作台 - 真实 MySQL 主流程 › 错误 SQL 执行失败并展示 AI 修复入口 | 776 | P0 | 自动生成 | — |
| T12-008 | 12-workbench-local-mysql.spec.ts | 工作台 - 真实 MySQL 主流程 › AI 一键修复可生成建议并应用到编辑器 | 806 | P0 | 自动生成 | — |
| T12-009 | 12-workbench-local-mysql.spec.ts | 工作台 - 真实 MySQL 主流程 › 临时表写入操作成功 | 844 | P0 | 自动生成 | — |
| T12-010 | 12-workbench-local-mysql.spec.ts | 工作台 - 真实 MySQL 主流程 › 危险 SQL 确认：取消不执行，确认后执行 | 870 | P0 | 自动生成 | — |
| T12-011 | 12-workbench-local-mysql.spec.ts | 工作台 - 真实 MySQL 主流程 › 结果单元格右键菜单可用 | 926 | P0 | 自动生成 | — |
| T12-012 | 12-workbench-local-mysql.spec.ts | 工作台 - 真实 MySQL 主流程 › 结果表头右键菜单可用 | 957 | P0 | 自动生成 | — |

#### T13 平台 API 契约（13-platform-api-contract.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T13-001 | 13-platform-api-contract.spec.ts | 平台 API 契约 - 只读冒烟 › [API smoke] 数据源列表返回数组 | 18 | P0 | 自动生成 | — |
| T13-002 | 13-platform-api-contract.spec.ts | 平台 API 契约 - 只读冒烟 › [API smoke] 数据库类型包含关系型和 NoSQL | 23 | P0 | 自动生成 | — |
| T13-003 | 13-platform-api-contract.spec.ts | 平台 API 契约 - 只读冒烟 › [API smoke] 驱动中心列表包含基础字段 | 32 | P0 | 自动生成 | — |
| T13-004 | 13-platform-api-contract.spec.ts | 平台 API 契约 - 只读冒烟 › [API smoke] SQL 安全设置契约稳定 | 39 | P0 | 自动生成 | — |
| T13-005 | 13-platform-api-contract.spec.ts | 平台 API 契约 - 只读冒烟 › [API smoke] 全局设置可读取并保持 JSON 字符串契约 | 45 | P0 | 自动生成 | — |
| T13-006 | 13-platform-api-contract.spec.ts | 平台 API 契约 - 只读冒烟 › [API smoke] AI 供应商列表和模板可读取 | 52 | P0 | 自动生成 | — |
| T13-007 | 13-platform-api-contract.spec.ts | 平台 API 契约 - 只读冒烟 › [API smoke] 工具使用记录分页契约稳定 | 59 | P0 | 自动生成 | — |

#### T14 用户视角·数据库覆盖（14-user-perspective-db-coverage.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T14-001 | 14-user-perspective-db-coverage.spec.ts | 用户视角 - Oracle / SQL Server 基础可用性 › ${dbType} 连接、元数据、Schema Hint 和多 SQL 返回结构合理 | 234 | P1 | 自动生成 | 循环 |
| T14-002 | 14-user-perspective-db-coverage.spec.ts | 用户视角 - Oracle / SQL Server 表操作与错误提示 › ${dbType} 建表、写入、更新、删除、重命名、表详情和错误 SQL | 268 | P1 | 自动生成 | 循环 |
| T14-003 | 14-user-perspective-db-coverage.spec.ts | 用户视角 - Redis 节点和值操作 › Redis 数据库、String/Hash/List/Set/ZSet、Key 详情和删除行为可用 | 340 | P1 | 自动生成 | — |

#### T15 用户视角·UI 覆盖（15-user-perspective-ui-coverage.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T15-001 | 15-user-perspective-ui-coverage.spec.ts | User perspective UI - Oracle and SQL Server object tree › ${dbType} table tree node context menu opens data and SQL query | 408 | P1 | 自动生成 | 循环 |
| T15-002 | 15-user-perspective-ui-coverage.spec.ts | User perspective UI - Redis object tree › Redis connection and DB context menus open friendly monitor/info pages | 456 | P1 | 自动生成 | — |
| T15-003 | 15-user-perspective-ui-coverage.spec.ts | User perspective UI - Redis object tree › Redis key node context menu can view value and delete key | 496 | P1 | 自动生成 | — |
| T15-004 | 15-user-perspective-ui-coverage.spec.ts | User perspective UI - MongoDB object tree › MongoDB connection editor enables write operations and runs insertOne from UI | 539 | P1 | 自动生成 | — |
| T15-005 | 15-user-perspective-ui-coverage.spec.ts | User perspective UI - MongoDB object tree › MongoDB collection context menu generates find and count queries | 613 | P1 | 自动生成 | — |

#### T16 AI 指标用户旅程（16-ai-metrics-user-journey.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T16-001 | 16-ai-metrics-user-journey.spec.ts | AI 使用统计 - 用户完整链路 › 加载统计后展示 KPI、分布、内联补全和最近调用终态 | 82 | P1 | 自动生成 | — |
| T16-002 | 16-ai-metrics-user-journey.spec.ts | AI 使用统计 - 用户完整链路 › 刷新会读取最新统计，确认重置后清空页面并显示成功反馈 | 106 | P1 | 自动生成 | — |

#### T17 AI 工具动作（17-ai-tool-actions.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T17-001 | 17-ai-tool-actions.spec.ts | 工具中心 - AI 工具用户闭环 › AI 推荐同步策略会携带同步上下文并展示可执行建议 | 48 | P1 | 自动生成 | — |
| T17-002 | 17-ai-tool-actions.spec.ts | 工具中心 - AI 工具用户闭环 › AI 解释差异原因会携带差异摘要并展示排查步骤 | 61 | P1 | 自动生成 | — |
| T17-003 | 17-ai-tool-actions.spec.ts | 工具中心 - AI 工具用户闭环 › AI 推断生成规则会应用规则并用于创建最终生成任务 | 74 | P1 | 自动生成 | — |

#### T18 工具文件导出（18-tool-file-exports.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T18-001 | 18-tool-file-exports.spec.ts | 工具中心 - 文件导出终态 › DDL 导出会传递对象选项并下载可读取的 SQL 文件 | 30 | P1 | 自动生成 | — |
| T18-002 | 18-tool-file-exports.spec.ts | 工具中心 - 文件导出终态 › 数据字典导出 HTML 和 Markdown 后文件包含表、字段与注释 | 69 | P1 | 自动生成 | — |

#### T19 任务取消与恢复（19-task-cancel-recovery.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T19-001 | 19-task-cancel-recovery.spec.ts | 后台任务 - 取消与恢复 › 数据生成任务运行中可取消，最终状态稳定为已取消 | 19 | P1 | 自动生成 | — |

#### T20 服务器监控（20-server-monitor-real-execution.spec.ts、20-server-monitor-recovery.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T20-001 | 20-server-monitor-real-execution.spec.ts | 真实 DB - 服务器监控与 Kill 加固 › [${dialect.dbType}] 连接节点七个入口、真实刷新、区域恢复、连接切换和定时器清理 | 376 | P1 | 自动生成 | 循环 |
| T20-002 | 20-server-monitor-real-execution.spec.ts | 真实 DB - 服务器监控与 Kill 加固 › [MySQL] 长查询被 UI Kill，仅终止本轮进程且连接恢复 | 552 | P1 | 自动生成 | — |
| T20-003 | 20-server-monitor-real-execution.spec.ts | 真实 DB - 服务器监控与 Kill 加固 › [${dialect.dbType}] 真实长查询能在 UI 进程列表里被 Kill 掉 | 632 | P1 | 自动生成 | 循环 |
| T20-004 | 20-server-monitor-recovery.spec.ts | 服务器监控 - 刷新与故障恢复 › 指标可刷新、进程可终止，断线后恢复无需重新打开工具 | 8 | P1 | 自动生成 | — |

#### T21 错误 UX 治理（21-error-ux-governance.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T21-001 | 21-error-ux-governance.spec.ts | 错误提示治理 P0-06 集成回归 › 场景1: 错误 SQL + AI 未配置 —— 自动修复静默降级、不弹抽屉、无全局通知/traceId | 216 | P1 | 自动生成 | — |

#### T22 AI 工作流加固（22-ai-workflows-hardening.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T22-001 | 22-ai-workflows-hardening.spec.ts | AI 问数 - 确定性真实执行闭环 › mock 模型生成 + 真实 SQLite 执行 + 页面与独立 API 四层核对 | 102 | P1 | 自动生成 | — |
| T22-002 | 22-ai-workflows-hardening.spec.ts | AI 问数 - 确定性真实执行闭环 › 图表右键菜单完整交互 + 真 PNG 下载契约 | 179 | P1 | 自动生成 | — |
| T22-003 | 22-ai-workflows-hardening.spec.ts | AI 问数 - 确定性真实执行闭环 › Provider 未配置时显示业务错误、恢复按钮且不执行 SQL | 300 | P1 | 自动生成 | — |
| T22-004 | 22-ai-workflows-hardening.spec.ts | AI 问数 - 确定性真实执行闭环 › 危险 AI SQL 被只读门禁拦截且不执行 | 327 | P1 | 自动生成 | — |
| T22-005 | 22-ai-workflows-hardening.spec.ts | AI 问数 - 确定性真实执行闭环 › 取消生成后恢复可再次发起，且取消期间不执行 SQL | 357 | P1 | 自动生成 | — |
| T22-006 | 22-ai-workflows-hardening.spec.ts | AI 设计表 - 多方言请求与编辑器落地 › [${dbType}] SSE 结构化结果包含正确方言上下文并写入新 SQL 窗口 | 409 | P1 | 自动生成 | 循环 |
| T22-007 | 22-ai-workflows-hardening.spec.ts | AI 设计表 - 多方言请求与编辑器落地 › SSE 错误后恢复输入状态且不创建 SQL 窗口 | 477 | P1 | 自动生成 | — |

#### T23 详情按钮覆盖（23-detail-buttons-coverage.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T23-001 | 23-detail-buttons-coverage.spec.ts | 细节按钮 - hermetic 用户终态 › 历史行“在工作台打开”创建带响应 SQL 与连接上下文的工作台标签 | 35 | P1 | 自动生成 | — |
| T23-002 | 23-detail-buttons-coverage.spec.ts | 细节按钮 - hermetic 用户终态 › 工具使用记录清空会发送 DELETE query、刷新列表并保持空终态 | 80 | P1 | 自动生成 | — |
| T23-003 | 23-detail-buttons-coverage.spec.ts | 细节按钮 - hermetic 用户终态 › 外观壁纸按钮写入 localStorage，关闭并重新打开后仍保持选中 | 142 | P1 | 自动生成 | — |

#### T24 工作台树菜单真实流（24-result-ai-workbench-chain.spec.ts、24-workbench-tree-menu-real-flows.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T24-001 | 24-result-ai-workbench-chain.spec.ts | 结果集 AI 工作台全链路（hermetic） › 结果网格 → 结果集 AI 抽屉 → /api/ai/execute 携带冻结上下文并渲染回答 | 60 | P1 | 自动生成 | — |
| T24-002 | 24-workbench-tree-menu-real-flows.spec.ts | 对象树表节点右键菜单 — SQLite 真实执行链路 › 重命名：树右键 → prompt 输入新名 → 树刷新 + 数据保留 | 179 | P1 | 自动生成 | — |
| T24-003 | 24-workbench-tree-menu-real-flows.spec.ts | 对象树表节点右键菜单 — SQLite 真实执行链路 › 删除表：树右键 → 确认弹窗 → DROP 真实执行 → 树与库双验证 | 248 | P1 | 自动生成 | — |
| T24-004 | 24-workbench-tree-menu-real-flows.spec.ts | 对象树表节点右键菜单 — SQLite 真实执行链路 › 生成 INSERT/UPDATE/SELECT：SQL 进编辑器 → 占位符改合法值真实执行 → API 回查数据变化 | 298 | P1 | 自动生成 | — |
| T24-005 | 24-workbench-tree-menu-real-flows.spec.ts | 对象树表节点右键菜单 — SQLite 真实执行链路 › 复制为 CSV/JSON/INSERT SQL：剪贴板内容与库中真实数据一致 | 379 | P1 | 自动生成 | — |
| T24-006 | 24-workbench-tree-menu-real-flows.spec.ts | 对象树表节点右键菜单 — SQLite 真实执行链路 › ER 图：树右键入口 → 弹窗真实渲染出包含该表的节点 | 470 | P1 | 自动生成 | — |

#### T25 数据库节点右键菜单（25-db-node-context-menu-real.spec.ts、25-inline-completion-monaco.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T25-001 | 25-db-node-context-menu-real.spec.ts | 数据库节点右键菜单真实回归 - ${dbType} › 库节点作用域 = 全部 schema 并集（前置口径校验） | 951 | P1 | 自动生成 | 循环 |
| T25-002 | 25-db-node-context-menu-real.spec.ts | 数据库节点右键菜单真实回归 - ${dbType} › 切换为当前数据库 / 打开 SQL 窗口 / 刷新 / 复制库名：真实生效而不只是能点 | 990 | P1 | 自动生成 | 循环 |
| T25-003 | 25-db-node-context-menu-real.spec.ts | 数据库节点右键菜单真实回归 - ${dbType} › ER 图：库级逆向渲染出两张表节点与外键关系 | 1111 | P1 | 自动生成 | 循环 |
| T25-004 | 25-db-node-context-menu-real.spec.ts | 数据库节点右键菜单真实回归 - ${dbType} › 快速导出 Schema / Schema·DDL 子菜单：导出文件含库级并集的真实 DDL | 1145 | P1 | 自动生成 | 循环 |
| T25-005 | 25-db-node-context-menu-real.spec.ts | 数据库节点右键菜单真实回归 - ${dbType} › 数据字典：库级快速导出 HTML / Markdown 内容含真实表结构 | 1271 | P1 | 自动生成 | 循环 |
| T25-006 | 25-db-node-context-menu-real.spec.ts | 数据库节点右键菜单真实回归 - ${dbType} › 批量数据生成 + 查看数据生成任务：真实写入行数与数据可回查 | 1322 | P1 | 自动生成 | 循环 |
| T25-007 | 25-db-node-context-menu-real.spec.ts | 数据库节点右键菜单真实回归 - ${dbType} › ER 建模：库级表清单进入建模器并可真实逆向出夹具表结构 | 1430 | P1 | 自动生成 | 循环 |
| T25-008 | 25-db-node-context-menu-real.spec.ts | 数据库节点右键菜单真实回归 - ${dbType} › 备份与恢复：库级备份表数=并集口径，且导出文件含真实数据 | 1475 | P1 | 自动生成 | 循环 |
| T25-009 | 25-db-node-context-menu-real.spec.ts | 数据库节点右键菜单真实回归 - ${dbType} › 数据同步 / 数据传输 / 数据对比：从库节点带入正确作用域并真实比对 | 1761 | P1 | 自动生成 | 循环 |
| T25-010 | 25-db-node-context-menu-real.spec.ts | 数据库节点右键菜单真实回归 - ${dbType} › 更多工具与插件：子菜单列出真实可用工具并能启动 | 1958 | P1 | 自动生成 | 循环 |
| T25-011 | 25-inline-completion-monaco.spec.ts | Monaco 内联补全（hermetic） › 键入前缀出现 ghost text，Tab 接受后进入编辑器内容 | 184 | P1 | 自动生成 | — |
| T25-012 | 25-inline-completion-monaco.spec.ts | Monaco 内联补全（hermetic） › Esc 拒绝：ghost 消失且不进入编辑器内容 | 208 | P1 | 自动生成 | — |

#### T26 连接节点与树表菜单（26-ai-history-dialog.spec.ts、26-connection-node-context-menu-real.spec.ts、26-workbench-tree-table-menu-multi-db.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T26-001 | 26-ai-history-dialog.spec.ts | AI 调用历史 › 顶栏入口打开对话框并渲染后端记录 | 10 | P1 | 自动生成 | — |
| T26-002 | 26-connection-node-context-menu-real.spec.ts | MySQL 连接节点右键菜单真实只读流程 › 复制主机：仅复制 datasource 1 的 MySQL 主机 | 247 | P1 | 自动生成 | — |
| T26-003 | 26-connection-node-context-menu-real.spec.ts | MySQL 连接节点右键菜单真实只读流程 › 断开连接后重新展开：折叠离线并按需重连 testdata | 265 | P1 | 自动生成 | — |
| T26-004 | 26-connection-node-context-menu-real.spec.ts | MySQL 连接节点右键菜单真实只读流程 › 刷新连接节点：真实重载 datasource 1 的 MySQL 元数据 | 291 | P1 | 自动生成 | — |
| T26-005 | 26-workbench-tree-table-menu-multi-db.spec.ts | 对象树表节点右键菜单 - ${db.dbType} › 重命名：树右键 → prompt 输入新名 → 树刷新 + 数据保留 | 196 | P1 | 自动生成 | 循环 |
| T26-006 | 26-workbench-tree-table-menu-multi-db.spec.ts | 对象树表节点右键菜单 - ${db.dbType} › 删除表：树右键 → 确认弹窗 → DROP 真实执行 → 树与库双验证 | 270 | P1 | 自动生成 | 循环 |
| T26-007 | 26-workbench-tree-table-menu-multi-db.spec.ts | 对象树表节点右键菜单 - ${dbType} [SKIPPED] › 环境变量 E2E_TREE_MENU_DB_TYPES 未包含此方言或无 -Clean 配置 | 352 | P1 | 自动生成 | 循环 |

#### T27 我的连接树交互（27-mcp-settings-ipc.spec.ts、27-my-connections-tree-interactions.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T27-001 | 27-mcp-settings-ipc.spec.ts | MCP 设置 → Electron IPC（hermetic） › 诊断与一键连接经 electronAPI 发起并渲染结果 | 44 | P1 | 自动生成 | — |
| T27-002 | 27-my-connections-tree-interactions.spec.ts | 我的连接对象树交互（真实连接） › T1 展开 A 再展开 B，A 不得被折叠（用户报告的 bug 回归） | 41 | P1 | 自动生成 | — |
| T27-003 | 27-my-connections-tree-interactions.spec.ts | 我的连接对象树交互（真实连接） › T2 多级钻取：连接 → 库 → 表文件夹 → 表 → 列，且中间层不折叠前序展开 | 73 | P1 | 自动生成 | — |
| T27-004 | 27-my-connections-tree-interactions.spec.ts | 我的连接对象树交互（真实连接） › T3 折叠再展开：状态保持且兄弟连接不受影响 | 102 | P1 | 自动生成 | — |
| T27-005 | 27-my-connections-tree-interactions.spec.ts | 我的连接对象树交互（真实连接） › T4 搜索对象：过滤命中、清空恢复、无结果边界 | 119 | P1 | 自动生成 | — |
| T27-006 | 27-my-connections-tree-interactions.spec.ts | 我的连接对象树交互（真实连接） › T5 右键连接节点：菜单出现并可关闭 | 144 | P1 | 自动生成 | — |
| T27-007 | 27-my-connections-tree-interactions.spec.ts | 我的连接对象树交互（真实连接） › T6 左侧面板刷新按钮：树刷新后连接列表完整 | 160 | P1 | 自动生成 | — |

#### T28 深度设计与表菜单（28-deep-designer-and-table-menu.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T28-001 | 28-deep-designer-and-table-menu.spec.ts | 表设计器深操作与表菜单深水区 - ${engine} › 设计器全页签：列操作全按钮 + 索引 + 外键 + CHECK + 复制 DDL | 76 | P1 | 自动生成 | 循环 |
| T28-002 | 28-deep-designer-and-table-menu.spec.ts | 表设计器深操作与表菜单深水区 - ${engine} › 表菜单深水区：查看 DDL + 快速生成 10 行 + 快速导出 CSV + 表数据字典 | 194 | P1 | 自动生成 | 循环 |

#### T29 多引擎·工作台核心（29-workbench-core-multi-engine.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T29-001 | 29-workbench-core-multi-engine.spec.ts | 工作台核心功能 - ${engine} › T1 SQL 执行与 CRUD 全链路（INSERT→UPDATE→DELETE 逐步行数验证） | 163 | P1 | 自动生成 | 循环 |
| T29-002 | 29-workbench-core-multi-engine.spec.ts | 工作台核心功能 - ${engine} › T2 多语句批量执行 + 执行历史面板 | 238 | P1 | 自动生成 | 循环 |
| T29-003 | 29-workbench-core-multi-engine.spec.ts | 工作台核心功能 - ${engine} › T3 服务端分页（12 行翻页页间不同）+ 打开数据网格 | 291 | P1 | 自动生成 | 循环 |
| T29-004 | 29-workbench-core-multi-engine.spec.ts | 工作台核心功能 - ${engine} › T4 执行计划端点方言级验证 | 360 | P1 | 自动生成 | 循环 |

#### T30 多引擎·三工具与数据正确性（30-three-tools-multi-engine.spec.ts、30-workbench-data-correctness.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T30-001 | 30-three-tools-multi-engine.spec.ts | 三工具九引擎 - ${engine} › T1 执行计划可视化：弹窗 + 分析 + 计划展示 | 124 | P1 | 自动生成 | 循环 |
| T30-002 | 30-three-tools-multi-engine.spec.ts | 三工具九引擎 - ${engine} › T2 数据导入完整链路：CSV 上传→预览→执行→回查 | 215 | P1 | 自动生成 | 循环 |
| T30-003 | 30-workbench-data-correctness.spec.ts | 工作台 - 数据正确性验证 › SQL 执行结果数据内容验证 | 206 | P1 | 自动生成 | — |
| T30-004 | 30-workbench-data-correctness.spec.ts | 工作台 - 数据正确性验证 › 分页数据完整性验证 - 翻页后数据变化 | 229 | P1 | 自动生成 | — |
| T30-005 | 30-workbench-data-correctness.spec.ts | 工作台 - 数据正确性验证 › 排序结果正确性验证 - 升序降序 | 261 | P1 | 自动生成 | — |
| T30-006 | 30-workbench-data-correctness.spec.ts | 工作台 - 数据正确性验证 › 筛选结果准确性验证 | 299 | P1 | 自动生成 | — |
| T30-007 | 30-workbench-data-correctness.spec.ts | 工作台 - 数据正确性验证 › 服务端分页参数传递验证 | 325 | P1 | 自动生成 | — |
| T30-008 | 30-workbench-data-correctness.spec.ts | 工作台 - 数据正确性验证 › NULL 值和空字符串显示正确性 | 369 | P1 | 自动生成 | — |

#### T31 多引擎·网格编辑（31-grid-edit-commit-multi-engine.spec.ts、31-grid-edit-multi-engine.spec.ts、31-workbench-data-edit-e2e.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T31-001 | 31-grid-edit-commit-multi-engine.spec.ts | 网格编辑提交落库九引擎 - ${engine} › C7 ${engine} 提交落库：UPDATE/INSERT/DELETE 四层核对 | 328 | P1 | 自动生成 | 循环 |
| T31-002 | 31-grid-edit-multi-engine.spec.ts | 数据编辑九引擎 - ${engine} › T1 单元格双击编辑激活 + 修改标记 updated | 181 | P1 | 自动生成 | 循环 |
| T31-003 | 31-grid-edit-multi-engine.spec.ts | 数据编辑九引擎 - ${engine} › T2 修改单元格的 SQL 预览生成 UPDATE（方言正确） | 204 | P1 | 自动生成 | 循环 |
| T31-004 | 31-grid-edit-multi-engine.spec.ts | 数据编辑九引擎 - ${engine} › T3 新增行生成 INSERT（含各方言值转义） | 231 | P1 | 自动生成 | 循环 |
| T31-005 | 31-workbench-data-edit-e2e.spec.ts | 工作台 - 数据编辑端到端验证 › 单元格双击编辑 - 验证编辑器激活 | 242 | P1 | 自动生成 | — |
| T31-006 | 31-workbench-data-edit-e2e.spec.ts | 工作台 - 数据编辑端到端验证 › 修改单元格后验证状态标记为 updated | 258 | P1 | 自动生成 | — |
| T31-007 | 31-workbench-data-edit-e2e.spec.ts | 工作台 - 数据编辑端到端验证 › 新增行验证 - INSERT SQL 生成正确性 | 274 | P1 | 自动生成 | — |
| T31-008 | 31-workbench-data-edit-e2e.spec.ts | 工作台 - 数据编辑端到端验证 › 修改行验证 - UPDATE SQL 生成正确性 | 315 | P1 | 自动生成 | — |
| T31-009 | 31-workbench-data-edit-e2e.spec.ts | 工作台 - 数据编辑端到端验证 › 删除行验证 - DELETE SQL 生成正确性 | 351 | P1 | 自动生成 | — |
| T31-010 | 31-workbench-data-edit-e2e.spec.ts | 工作台 - 数据编辑端到端验证 › 提交修改后数据库验证 - 真实更新检查 | 387 | P1 | 自动生成 | — |
| T31-011 | 31-workbench-data-edit-e2e.spec.ts | 工作台 - 数据编辑端到端验证 › 无主键表禁用编辑验证 | 436 | P1 | 自动生成 | — |
| T31-012 | 31-workbench-data-edit-e2e.spec.ts | 工作台 - 数据编辑端到端验证 › 撤销功能验证 - Ctrl+Z | 446 | P1 | 自动生成 | — |
| T31-013 | 31-workbench-data-edit-e2e.spec.ts | 工作台 - 数据编辑端到端验证 › 克隆行功能验证 | 472 | P1 | 自动生成 | — |

#### T32 多引擎·批量导出与导出验证（32-bigexport-batchsql-multi-engine.spec.ts、32-workbench-export-verification.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T32-001 | 32-bigexport-batchsql-multi-engine.spec.ts | 大数据导出/批量SQL四引擎 - ${engine} › T1 大数据导出：SQL 任务 → 完成 → 下载内容验证 | 60 | P1 | 自动生成 | 循环 |
| T32-002 | 32-bigexport-batchsql-multi-engine.spec.ts | 大数据导出/批量SQL四引擎 - ${engine} › T2 SQL 脚本执行器：多语句脚本真实执行并回查 | 139 | P1 | 自动生成 | 循环 |
| T32-003 | 32-workbench-export-verification.spec.ts | 工作台 - 导出功能验证 › 导出 CSV - 验证格式与内容 | 195 | P1 | 自动生成 | — |
| T32-004 | 32-workbench-export-verification.spec.ts | 工作台 - 导出功能验证 › 导出 JSON - 验证格式与内容 | 225 | P1 | 自动生成 | — |
| T32-005 | 32-workbench-export-verification.spec.ts | 工作台 - 导出功能验证 › 导出 INSERT SQL - 验证 SQL 语法 | 251 | P1 | 自动生成 | — |
| T32-006 | 32-workbench-export-verification.spec.ts | 工作台 - 导出功能验证 › 导出 Markdown - 验证表格格式 | 282 | P1 | 自动生成 | — |
| T32-007 | 32-workbench-export-verification.spec.ts | 工作台 - 导出功能验证 › 导出选中行 - 验证只导出选中的数据 | 305 | P1 | 自动生成 | — |
| T32-008 | 32-workbench-export-verification.spec.ts | 工作台 - 导出功能验证 › 导出当前页 - 分页后导出验证 | 335 | P1 | 自动生成 | — |
| T32-009 | 32-workbench-export-verification.spec.ts | 工作台 - 导出功能验证 › 全量导出 - 验证导出所有数据 | 362 | P1 | 自动生成 | — |
| T32-010 | 32-workbench-export-verification.spec.ts | 工作台 - 导出功能验证 › 导出空结果集 - 验证处理 | 379 | P1 | 自动生成 | — |
| T32-011 | 32-workbench-export-verification.spec.ts | 工作台 - 导出功能验证 › 导出特殊字符和 Unicode 数据 - 验证编码与转义 | 403 | P1 | 自动生成 | — |

#### T33 四库矩阵·DML 与结果查询 / 工作台分页过滤（33-four-db-grid-dml.spec.ts、33-four-db-result-query.spec.ts、33-workbench-server-paging-filters.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T33-001 | 33-four-db-grid-dml.spec.ts | 四库 DML 配置门禁 | 25 | P0 | 自动生成 | — |
| T33-002 | 33-four-db-grid-dml.spec.ts | [${engine}] 网格 UPDATE/INSERT/DELETE 真实提交与回查 | 32 | P0 | 自动生成 | 循环 |
| T33-003 | 33-four-db-result-query.spec.ts | 四库配置门禁：默认矩阵必须同时具备 MySQL/PostgreSQL/SQLServer/Oracle | 29 | P0 | 自动生成 | — |
| T33-004 | 33-four-db-result-query.spec.ts | [${engine}] result-query page/count + LIKE 特殊字符 + UI 数据库筛选 | 38 | P0 | 自动生成 | 循环 |
| T33-005 | 33-workbench-server-paging-filters.spec.ts | 工作台 - 服务端分页与数据库筛选验证 › 单条件筛选 - 等于操作符 SQL 生成 | 353 | P0 | 自动生成 | — |
| T33-006 | 33-workbench-server-paging-filters.spec.ts | 工作台 - 服务端分页与数据库筛选验证 › 多条件 AND 逻辑 - SQL 生成验证 | 372 | P0 | 自动生成 | — |
| T33-007 | 33-workbench-server-paging-filters.spec.ts | 工作台 - 服务端分页与数据库筛选验证 › 多条件 OR 逻辑 - SQL 生成验证 | 393 | P0 | 自动生成 | — |
| T33-008 | 33-workbench-server-paging-filters.spec.ts | 工作台 - 服务端分页与数据库筛选验证 › BETWEEN 操作符 - 参数绑定验证 | 420 | P0 | 自动生成 | — |
| T33-009 | 33-workbench-server-paging-filters.spec.ts | 工作台 - 服务端分页与数据库筛选验证 › IN 操作符 - 多值参数绑定 | 440 | P0 | 自动生成 | — |
| T33-010 | 33-workbench-server-paging-filters.spec.ts | 工作台 - 服务端分页与数据库筛选验证 › IS NULL 操作符 - 无参数验证 | 461 | P0 | 自动生成 | — |
| T33-011 | 33-workbench-server-paging-filters.spec.ts | 工作台 - 服务端分页与数据库筛选验证 › 包含操作符 - 模糊查询 | 479 | P0 | 自动生成 | — |
| T33-012 | 33-workbench-server-paging-filters.spec.ts | 工作台 - 服务端分页与数据库筛选验证 › 排序功能 - ORDER BY 生成 | 496 | P0 | 自动生成 | — |
| T33-013 | 33-workbench-server-paging-filters.spec.ts | 工作台 - 服务端分页与数据库筛选验证 › 筛选 + 排序组合 - 完整 SQL 生成 | 518 | P0 | 自动生成 | — |
| T33-014 | 33-workbench-server-paging-filters.spec.ts | 工作台 - 服务端分页与数据库筛选验证 › 清空筛选与排序 - 验证重置 | 541 | P0 | 自动生成 | — |
| T33-015 | 33-workbench-server-paging-filters.spec.ts | 工作台 - 服务端分页与数据库筛选验证 › SQL 预览与实际执行一致性验证 | 560 | P0 | 自动生成 | — |

#### T34 工作台边界场景（34-workbench-edge-cases.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T34-001 | 34-workbench-edge-cases.spec.ts | 工作台 - 边界情况与错误处理 › SQL 语法错误 - 验证错误提示清晰度 | 153 | P0 | 自动生成 | — |
| T34-002 | 34-workbench-edge-cases.spec.ts | 工作台 - 边界情况与错误处理 › 表不存在错误 - 验证友好提示 | 177 | P0 | 自动生成 | — |
| T34-003 | 34-workbench-edge-cases.spec.ts | 工作台 - 边界情况与错误处理 › 空结果集 - 验证 UI 状态正确 | 190 | P0 | 自动生成 | — |
| T34-004 | 34-workbench-edge-cases.spec.ts | 工作台 - 边界情况与错误处理 › 特殊字符处理 - Emoji 和 Unicode | 205 | P0 | 自动生成 | — |
| T34-005 | 34-workbench-edge-cases.spec.ts | 工作台 - 边界情况与错误处理 › SQL 注入防护 - 验证参数化查询 | 227 | P0 | 自动生成 | — |
| T34-006 | 34-workbench-edge-cases.spec.ts | 工作台 - 边界情况与错误处理 › 大数据集性能 - 1 万行加载 | 274 | P0 | 自动生成 | — |
| T34-007 | 34-workbench-edge-cases.spec.ts | 工作台 - 边界情况与错误处理 › 并发操作处理 - 快速切换查询 | 323 | P0 | 自动生成 | — |
| T34-008 | 34-workbench-edge-cases.spec.ts | 工作台 - 边界情况与错误处理 › 长时间查询超时处理 | 351 | P0 | 自动生成 | — |
| T34-009 | 34-workbench-edge-cases.spec.ts | 工作台 - 边界情况与错误处理 › 极长 SQL 语句处理 | 374 | P0 | 自动生成 | — |
| T34-010 | 34-workbench-edge-cases.spec.ts | 工作台 - 边界情况与错误处理 › 列名包含特殊字符 - 空格、中文、符号 | 396 | P0 | 自动生成 | — |
| T34-011 | 34-workbench-edge-cases.spec.ts | 工作台 - 边界情况与错误处理 › 快速切换数据库 - 状态清理验证 | 438 | P0 | 自动生成 | — |
| T34-012 | 34-workbench-edge-cases.spec.ts | 工作台 - 边界情况与错误处理 › 复制包含特殊字符的单元格内容 | 466 | P0 | 自动生成 | — |

#### T35 AI 集成与四库 AI 上下文（35-ai-integration-tests.spec.ts、35-four-db-ai-askdata-agent.spec.ts、35-four-db-ai-context.spec.ts、35-four-db-ai-design-table.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T35-001 | 35-ai-integration-tests.spec.ts | 工作台 - AI 功能集成验证 › AI 生成 SQL - 真实调用与语法验证 | 205 | P0 | 自动生成 | — |
| T35-002 | 35-ai-integration-tests.spec.ts | 工作台 - AI 功能集成验证 › AI 生成的 SQL 执行验证 - 结果正确性 | 214 | P0 | 自动生成 | — |
| T35-003 | 35-ai-integration-tests.spec.ts | 工作台 - AI 功能集成验证 › AI 解释 SQL - 准确性验证 | 225 | P0 | 自动生成 | — |
| T35-004 | 35-ai-integration-tests.spec.ts | 工作台 - AI 功能集成验证 › AI 优化 SQL - 验证优化建议 | 238 | P0 | 自动生成 | — |
| T35-005 | 35-ai-integration-tests.spec.ts | 工作台 - AI 功能集成验证 › AI 风险检查 - 高危 SQL 识别 | 257 | P0 | 自动生成 | — |
| T35-006 | 35-ai-integration-tests.spec.ts | 工作台 - AI 功能集成验证 › AI 修复 SQL - 修复后可执行性验证 | 268 | P0 | 自动生成 | — |
| T35-007 | 35-ai-integration-tests.spec.ts | 工作台 - AI 功能集成验证 › AI 改写 SQL - 验证等价性 | 296 | P0 | 自动生成 | — |
| T35-008 | 35-ai-integration-tests.spec.ts | 工作台 - AI 功能集成验证 › AI 设计表 - 生成的 DDL 可执行性 | 312 | P0 | 自动生成 | — |
| T35-009 | 35-ai-integration-tests.spec.ts | 工作台 - AI 功能集成验证 › AI 响应时间合理性 - 性能测试 | 351 | P0 | 自动生成 | — |
| T35-010 | 35-ai-integration-tests.spec.ts | 工作台 - AI 功能集成验证 › AI 连续对话 - 上下文保持验证 | 359 | P0 | 自动生成 | — |
| T35-011 | 35-four-db-ai-askdata-agent.spec.ts | 四库 AI 问数/Agent 配置门禁 | 41 | P0 | 自动生成 | — |
| T35-012 | 35-four-db-ai-askdata-agent.spec.ts | [${engine}] 真实 AskData 分析与 Agent 工具循环 | 75 | P0 | 自动生成 | 循环 |
| T35-013 | 35-four-db-ai-context.spec.ts | 四库 AI 上下文配置门禁 | 31 | P0 | 自动生成 | — |
| T35-014 | 35-four-db-ai-context.spec.ts | [${engine}] 真实 schema context + 精确 SQL 上下文 + 只读执行 | 38 | P0 | 自动生成 | 循环 |
| T35-015 | 35-four-db-ai-design-table.spec.ts | 四库 AI 设计表配置门禁 | 37 | P0 | 自动生成 | — |
| T35-016 | 35-four-db-ai-design-table.spec.ts | [${engine}] 真实 AI 设计表 DDL 生成、执行、metadata 回查与清理 | 80 | P0 | 自动生成 | 循环 |

#### T36 连接管理深测与四库 BI 看板（36-connection-management-deep.spec.ts、36-four-db-bi-dashboard.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T36-001 | 36-connection-management-deep.spec.ts | 连接管理 - 深度验证 › 连接创建完整流程 - 所有字段验证 | 53 | P0 | 自动生成 | — |
| T36-002 | 36-connection-management-deep.spec.ts | 连接管理 - 深度验证 › 连接测试失败 - 错误提示验证 | 92 | P0 | 自动生成 | — |
| T36-003 | 36-connection-management-deep.spec.ts | 连接管理 - 深度验证 › 连接编辑 - 修改后保存验证 | 114 | P0 | 自动生成 | — |
| T36-004 | 36-connection-management-deep.spec.ts | 连接管理 - 深度验证 › 连接删除 - 确认对话框验证 | 152 | P0 | 自动生成 | — |
| T36-005 | 36-connection-management-deep.spec.ts | 连接管理 - 深度验证 › 连接搜索 - 实时过滤验证 | 184 | P0 | 自动生成 | — |
| T36-006 | 36-connection-management-deep.spec.ts | 连接管理 - 深度验证 › 连接分组 - 创建和管理 | 225 | P0 | 自动生成 | — |
| T36-007 | 36-connection-management-deep.spec.ts | 连接管理 - 深度验证 › 连接导出 - JSON 格式验证 | 267 | P0 | 自动生成 | — |
| T36-008 | 36-connection-management-deep.spec.ts | 连接管理 - 深度验证 › 驱动中心 - 浏览和搜索 | 316 | P0 | 自动生成 | — |
| T36-009 | 36-connection-management-deep.spec.ts | 连接管理 - 深度验证 › 连接测试并发 - 多个连接同时测试 | 336 | P0 | 自动生成 | — |
| T36-010 | 36-connection-management-deep.spec.ts | 连接管理 - 深度验证 › 连接密码加密 - 查看不显示明文 | 371 | P0 | 自动生成 | — |
| T36-011 | 36-four-db-bi-dashboard.spec.ts | 四库 BI 配置门禁 | 48 | P0 | 自动生成 | — |
| T36-012 | 36-four-db-bi-dashboard.spec.ts | [${engine}] 查询 + 看板持久化 + 数据刷新 + 更新删除 | 55 | P0 | 自动生成 | 循环 |

#### T37 四库连接恢复与工具中心深测（37-four-db-connection-recovery.spec.ts、37-tools-center-deep.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T37-001 | 37-four-db-connection-recovery.spec.ts | 四库连接恢复配置门禁 | 19 | P0 | 自动生成 | — |
| T37-002 | 37-four-db-connection-recovery.spec.ts | [${engine}] 有效连接 + 错误凭据/端口 + 保存配置恢复 + 元数据恢复 | 26 | P0 | 自动生成 | 循环 |
| T37-003 | 37-tools-center-deep.spec.ts | 工具中心 - hermetic 深度用户旅程 › SQL 片段保存 payload、响应 UI 与重新打开持久化一致 | 46 | P0 | 自动生成 | — |
| T37-004 | 37-tools-center-deep.spec.ts | 工具中心 - hermetic 深度用户旅程 › 数据传输提交精确映射 payload，并展示响应统计终态 | 106 | P0 | 自动生成 | — |
| T37-005 | 37-tools-center-deep.spec.ts | 工具中心 - hermetic 深度用户旅程 › SQL 片段保存失败展示后端错误，编辑器保留且列表无伪数据 | 176 | P0 | 自动生成 | — |
| T37-006 | 37-tools-center-deep.spec.ts | 工具中心 - hermetic 深度用户旅程 › 真实备份/恢复文件与跨数据库传输终态需要隔离外部数据库和可写文件系统 | 205 | P0 | 自动生成 | — |

#### T38 驱动中心 Hive 真库（38-driver-center-hive-real.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T38-001 | 38-driver-center-hive-real.spec.ts | 38 驱动中心真实下载 - Hive › T1 UI 真实下载：reset → 未安装 → 下载驱动 → 任务完成 → INSTALLED | 31 | P0 | 自动生成 | — |
| T38-002 | 38-driver-center-hive-real.spec.ts | 38 驱动中心真实下载 - Hive › T2 Hive 连接验证：建源 → 测试通过 → SELECT 探针 | 76 | P0 | 自动生成 | — |

#### T39 元数据深测（39-metadata-deep.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T39-001 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › 数据库列表 - 查询和验证 | 271 | P0 | 自动生成 | — |
| T39-002 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › 表列表 - 查询和结构验证 | 291 | P0 | 自动生成 | — |
| T39-003 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › 表详情 - 完整结构验证 | 311 | P0 | 自动生成 | — |
| T39-004 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › Schema Hint - Monaco 补全数据 | 365 | P0 | 自动生成 | — |
| T39-005 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › DDL 导出 - 单表验证 | 400 | P0 | 自动生成 | — |
| T39-006 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › DDL 导出 - 全库验证 | 434 | P0 | 自动生成 | — |
| T39-007 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › 视图列表 - 查询验证 | 456 | P0 | 自动生成 | — |
| T39-008 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › 存储过程列表 - 查询验证 | 482 | P0 | 自动生成 | — |
| T39-009 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › 函数列表 - 查询验证 | 501 | P0 | 自动生成 | — |
| T39-010 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › 触发器列表 - 查询验证 | 520 | P0 | 自动生成 | — |
| T39-011 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › 元数据缓存清除 - 验证 | 539 | P0 | 自动生成 | — |
| T39-012 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › 外键关系 - 创建和验证 | 575 | P0 | 自动生成 | — |
| T39-013 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › 创建数据库 - 验证 | 612 | P0 | 自动生成 | — |
| T39-014 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › 连接策略 - 查询验证 | 662 | P0 | 自动生成 | — |
| T39-015 | 39-metadata-deep.spec.ts | 元数据操作 - 深度验证 › 对象 DDL 导出 - 视图/存储过程 | 680 | P0 | 自动生成 | — |

#### T40 四库类型边界与导出通知（40-four-db-type-boundaries.spec.ts、40-workbench-export-notification.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T40-001 | 40-four-db-type-boundaries.spec.ts | 四库类型边界配置门禁 | 53 | P0 | 自动生成 | — |
| T40-002 | 40-four-db-type-boundaries.spec.ts | [${engine}] 精度 + Unicode/Emoji + NULL + 长文本 + 二进制 + 时间 + 约束错误恢复 | 60 | P0 | 自动生成 | 循环 |
| T40-003 | 40-workbench-export-notification.spec.ts | 工作台导出通知 › 全量导出创建任务后右上角出现通知 | 6 | P0 | 自动生成 | — |

#### T41 跨库日期时间（41-datetime-cross-database.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T41-001 | 41-datetime-cross-database.spec.ts | 日期时间跨数据库 - 未启用的类型 › [${db.dbType}] 未纳入本次目标（用 E2E_DATETIME_DB_TYPES=all 开启） | 334 | P0 | 自动生成 | 循环 |
| T41-002 | 41-datetime-cross-database.spec.ts | 日期时间跨数据库 - 显示格式 › [${db.dbType}] DATETIME/TIMESTAMP 无 T 分隔符且无时区后缀 | 340 | P0 | 自动生成 | — |
| T41-003 | 41-datetime-cross-database.spec.ts | 日期时间跨数据库 - 显示格式 › [${db.dbType}] DATE 列输出纯日期 | 361 | P0 | 自动生成 | — |
| T41-004 | 41-datetime-cross-database.spec.ts | 日期时间跨数据库 - 显示格式 › [${db.dbType}] TIME 列输出纯时间 | 379 | P0 | 自动生成 | — |
| T41-005 | 41-datetime-cross-database.spec.ts | 日期时间跨数据库 - 精度与时区 › [${db.dbType}] 小数秒精度保留 | 405 | P0 | 自动生成 | — |
| T41-006 | 41-datetime-cross-database.spec.ts | 日期时间跨数据库 - 精度与时区 › [${db.dbType}] 无时区偏移（写入值 == 读出值） | 432 | P0 | 自动生成 | — |

#### T42 四库对象元数据与 AI 看板持久化（42-ai-askdata-dashboard-persistence.spec.ts、42-four-db-object-metadata.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T42-001 | 42-ai-askdata-dashboard-persistence.spec.ts | AI 问数两轮后加入看板，reload 后独立 GET 保留 SQL 与 widget payload | 92 | P0 | 自动生成 | — |
| T42-002 | 42-four-db-object-metadata.spec.ts | 四库对象元数据配置门禁 | 13 | P0 | 自动生成 | — |
| T42-003 | 42-four-db-object-metadata.spec.ts | [${engine}] 表/视图/列/主键/唯一索引/普通索引/外键/DDL/缓存 | 16 | P0 | 自动生成 | 循环 |

#### T43 四库 SQL 稳定性与迁移评估（43-four-db-sql-stability.spec.ts、43-migration-assess-execute-validate.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T43-001 | 43-four-db-sql-stability.spec.ts | 四库 SQL 稳定性配置门禁 | 22 | P0 | 自动生成 | — |
| T43-002 | 43-four-db-sql-stability.spec.ts | [${engine}] 多结果集 + timeout + executionId cancel + 两次恢复 | 25 | P0 | 自动生成 | 循环 |
| T43-003 | 43-migration-assess-execute-validate.spec.ts | 从插件市场依次完成迁移评估、执行向导和一致性校验，并精确遵守 API 契约 | 72 | P0 | 自动生成 | — |

#### T44 四库例程触发器与迁移报告（44-four-db-routines-triggers.spec.ts、44-migration-assessment-report-export.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T44-001 | 44-four-db-routines-triggers.spec.ts | 四库 routine/trigger 配置门禁 | 11 | P0 | 自动生成 | — |
| T44-002 | 44-four-db-routines-triggers.spec.ts | [${engine}] 函数 + 过程 + 触发器创建、枚举、执行和清理 | 14 | P0 | 自动生成 | 循环 |
| T44-003 | 44-migration-assessment-report-export.spec.ts | 评估结果的三块内容都能按 HTML / Markdown / JSON 导出并落盘 | 83 | P0 | 自动生成 | — |

#### T45 四库慢查询监控与网络代理回滚（45-four-db-slow-query-monitor.spec.ts、45-network-proxy-persistence-rollback.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T45-001 | 45-four-db-slow-query-monitor.spec.ts | 四库慢查询配置门禁 | 12 | P0 | 自动生成 | — |
| T45-002 | 45-four-db-slow-query-monitor.spec.ts | [${engine}] 慢查询采集返回本轮唯一对象 | 13 | P0 | 自动生成 | 循环 |
| T45-003 | 45-network-proxy-persistence-rollback.spec.ts | MANUAL 持久化后 DIRECT 业务失败保留编辑态，刷新从 GET 恢复旧配置 | 132 | P0 | 自动生成 | — |

#### T46 GBase8s 连接表单（46-gbase8s-connection-ui.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T46-001 | 46-gbase8s-connection-ui.spec.ts | GBase8s 从 UI 默认值、驱动属性、JDBC 预览到保存 payload 保持一致 | 12 | P1 | 自动生成 | — |

#### T47 驱动中心生命周期（47-driver-center-lifecycle.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T47-001 | 47-driver-center-lifecycle.spec.ts | 内置、国产与驱动库信息保持紧凑且无恢复入口 | 230 | P1 | 自动生成 | — |
| T47-002 | 47-driver-center-lifecycle.spec.ts | 下载源设置经 PUT 保存并由后续 GET 回显，未审核模板只允许本地上传 | 277 | P1 | 自动生成 | — |
| T47-003 | 47-driver-center-lifecycle.spec.ts | 下载任务展示 CNB 回退、熔断、SHA，并在完成后刷新到新 generation | 340 | P1 | 自动生成 | — |
| T47-004 | 47-driver-center-lifecycle.spec.ts | 运行中任务可取消；可恢复失败可重试；Registry 变化以真实 409 给出重建任务提示 | 402 | P1 | 自动生成 | — |
| T47-005 | 47-driver-center-lifecycle.spec.ts | renderer 启动恢复活动任务，离线 ZIP 通过 multipart 导入并激活当前 generation | 517 | P1 | 自动生成 | — |

#### T48 向量数据库连接表单（48-vector-database-connection-ui.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T48-001 | 48-vector-database-connection-ui.spec.ts | 向量数据库独立分类并按产品应用连接字段与 REST 测试路由 | 14 | P1 | 自动生成 | — |

#### T49 全类型连接 UI 静态契约（49-all-database-connection-ui.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T49-001 | 49-all-database-connection-ui.spec.ts | 逐一选择 98 种公开 canonical 数据库并核对分类、默认端口、核心字段和连接预览 | 218 | P0 | 自动生成 | — |
| T49-002 | 49-all-database-connection-ui.spec.ts | 连接对话框响应式布局 › ${viewport.width}x${viewport.height} 下正文可滚动且底部操作可见 | 264 | P0 | 自动生成 | 循环 |

#### T50 23 库真库复验与连接反馈恢复（50-connection-feedback-recovery-hermetic.spec.ts、50-test-server-database-ui-real.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T50-001 | 50-connection-feedback-recovery-hermetic.spec.ts | 首个类型失败反馈清理后仍记录失败并允许第二类型发出请求 | 73 | P0 | 自动生成 | — |
| T50-002 | 50-test-server-database-ui-real.spec.ts | 清单类型、连接中心和工作台在同一生命周期完成真实复验 | 88 | P0 | 自动生成 | — |

#### T51 23 库对象树真库（51-test-server-object-tree-real.spec.ts *）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T51-001 | 51-test-server-object-tree-real.spec.ts * | 22 条 test-server 正式连接逐一完成真实对象树左键与右键复验 | 277 | P1 | 自动生成 | — |

#### T52 MySQL 对象生命周期与 Qdrant 真库（52-mysql-object-lifecycle-real.spec.ts *、52-vector-qdrant-real-ui.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T52-001 | 52-mysql-object-lifecycle-real.spec.ts * | MySQL 对象从 catalog 到 metadata、对象树、DDL、执行及删除均真实闭环 | 340 | P1 | 自动生成 | — |
| T52-002 | 52-vector-qdrant-real-ui.spec.ts | 52 向量库真实UI - Qdrant › T1 连接中心真实建 Qdrant 连接并测试成功 | 55 | P1 | 自动生成 | — |
| T52-003 | 52-vector-qdrant-real-ui.spec.ts | 52 向量库真实UI - Qdrant › T2 对象树展开连接并打开 Collection 浏览 tab | 93 | P1 | 自动生成 | — |
| T52-004 | 52-vector-qdrant-real-ui.spec.ts | 52 向量库真实UI - Qdrant › T3 Browse 执行返回 fixture 向量点 | 140 | P1 | 自动生成 | — |
| T52-005 | 52-vector-qdrant-real-ui.spec.ts | 52 向量库真实UI - Qdrant › T4 Search 模式向量近邻查询 | 180 | P1 | 自动生成 | — |

#### T53 MySQL 数据工具真库（53-mysql-data-tools-real.spec.ts *）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T53-001 | 53-mysql-data-tools-real.spec.ts * | MySQL 严格清单数据源全平台数据工具真实闭环 › CSV 与 JSON 导入经对象树向导真实写入并逐字段回查 | 488 | P1 | 自动生成 | — |
| T53-002 | 53-mysql-data-tools-real.spec.ts * | MySQL 严格清单数据源全平台数据工具真实闭环 › XLSX 导入能力边界 | 526 | P1 | 自动生成 | — |
| T53-003 | 53-mysql-data-tools-real.spec.ts * | MySQL 严格清单数据源全平台数据工具真实闭环 › 对象树导出 CSV/JSON/XLSX/INSERT SQL 并解析核对真实数据 | 530 | P1 | 自动生成 | — |
| T53-004 | 53-mysql-data-tools-real.spec.ts * | MySQL 严格清单数据源全平台数据工具真实闭环 › 大数据导出创建 CSV zip 任务、下载解析并删除任务及服务端文件 | 572 | P1 | 自动生成 | — |
| T53-005 | 53-mysql-data-tools-real.spec.ts * | MySQL 严格清单数据源全平台数据工具真实闭环 › 数据生成器 UI 真实预览，随后同步执行真实插入且不遗留异步任务或工具记录 | 641 | P1 | 自动生成 | — |
| T53-006 | 53-mysql-data-tools-real.spec.ts * | MySQL 严格清单数据源全平台数据工具真实闭环 › 数据传输同库映射真实复制并核对目标表内容 | 706 | P1 | 自动生成 | — |
| T53-007 | 53-mysql-data-tools-real.spec.ts * | MySQL 严格清单数据源全平台数据工具真实闭环 › 数据对比在严格清单同库条件下执行同名表自对比并得到零差异 | 755 | P1 | 自动生成 | — |
| T53-008 | 53-mysql-data-tools-real.spec.ts * | MySQL 严格清单数据源全平台数据工具真实闭环 › 跨表数据对比能力边界 | 795 | P1 | 自动生成 | — |
| T53-009 | 53-mysql-data-tools-real.spec.ts * | MySQL 严格清单数据源全平台数据工具真实闭环 › 数据同步在严格清单同库条件下执行同库结构自比较并得到零差异 | 799 | P1 | 自动生成 | — |
| T53-010 | 53-mysql-data-tools-real.spec.ts * | MySQL 严格清单数据源全平台数据工具真实闭环 › 差异数据同步执行能力边界 | 843 | P1 | 自动生成 | — |

#### T54 MySQL 运维真库（54-mysql-ops-real.spec.ts *）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T54-001 | 54-mysql-ops-real.spec.ts * | MySQL 运维：监控恢复、隔离迁移评估执行与严格残留核验 | 351 | P1 | 自动生成 | — |

#### T55 MQ 中间件 UI（55-mq-middleware-ui.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T55-001 | 55-mq-middleware-ui.spec.ts | 55 消息中间件 - ${c.displayName} › T1 UI 建连全流程（专属字段 + 测试连接 + 保存 + 列表可见） | 72 | P1 | 自动生成 | 循环 |
| T55-002 | 55-mq-middleware-ui.spec.ts | 55 消息中间件 - ${c.displayName} › T2 工作台打开：对象树可见可展开 | 119 | P1 | 自动生成 | 循环 |
| T55-003 | 55-mq-middleware-ui.spec.ts | 55 消息中间件 - 消息级操作 › RocketMQ 建 topic → 发消息 → 查看 → 删 topic | 148 | P1 | 自动生成 | — |
| T55-004 | 55-mq-middleware-ui.spec.ts | 55 消息中间件 - 消息级操作 › RabbitMQ 探针 → 发消息 → 取回 | 176 | P1 | 自动生成 | — |
| T55-005 | 55-mq-middleware-ui.spec.ts | 55 消息中间件 - 消息级操作 › Pulsar 建 topic → 列出 → 删 topic | 232 | P1 | 自动生成 | — |

#### T56 Kafka UI 真库（56-kafka-ui-real.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T56-001 | 56-kafka-ui-real.spec.ts | Kafka UI 真实例 › T1 对象树展示 Kafka 结构（集群/Topic 分组） | 44 | P1 | 自动生成 | — |
| T56-002 | 56-kafka-ui-real.spec.ts | Kafka UI 真实例 › T2 集群拓扑 tab：broker 与 controller 标记 | 56 | P1 | 自动生成 | — |
| T56-003 | 56-kafka-ui-real.spec.ts | Kafka UI 真实例 › T3 Topic 浏览：分区数与副本可见 | 79 | P1 | 自动生成 | — |
| T56-004 | 56-kafka-ui-real.spec.ts | Kafka UI 真实例 › T4 消费组列表 API 级验证（UI tab 同数据源） | 112 | P1 | 自动生成 | — |
| T56-005 | 56-kafka-ui-real.spec.ts | Kafka UI 真实例 › T5 消息查询 API 级验证（UI tab 同数据源） | 120 | P1 | 自动生成 | — |

#### T57 BI 看板编辑器（57-bi-dashboard-editor.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T57-001 | 57-bi-dashboard-editor.spec.ts | BI 仪表盘编辑器 › T1 看板列表与新建入口 | 42 | P1 | 自动生成 | — |
| T57-002 | 57-bi-dashboard-editor.spec.ts | BI 仪表盘编辑器 › T2 图表配置与 widget 渲染 | 73 | P1 | 自动生成 | — |
| T57-003 | 57-bi-dashboard-editor.spec.ts | BI 仪表盘编辑器 › T3 布局几何持久化（reload 后保留） | 100 | P1 | 自动生成 | — |
| T57-004 | 57-bi-dashboard-editor.spec.ts | BI 仪表盘编辑器 › T4 看板删除（UI 或 API 确认契约） | 122 | P1 | 自动生成 | — |

#### T58 MySQL 分区真库（58-mysql-partition-real.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T58-001 | 58-mysql-partition-real.spec.ts | MySQL 兼容数据库分区表真实闭环 | 15 | P1 | 自动生成 | — |

#### T97 Oracle UI 基础（97-oracle-ui-test.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T97-001 | 97-oracle-ui-test.spec.ts | Oracle 完整 UI 流程 › Phase 1.1: 数据源连接测试 | 163 | P1 | 自动生成 | — |
| T97-002 | 97-oracle-ui-test.spec.ts | Oracle 完整 UI 流程 › Phase 1.2: 验证连接列表显示 | 169 | P1 | 自动生成 | — |
| T97-003 | 97-oracle-ui-test.spec.ts | Oracle 完整 UI 流程 › Phase 2.1: 打开工作台并连接 Oracle | 183 | P1 | 自动生成 | — |
| T97-004 | 97-oracle-ui-test.spec.ts | Oracle 完整 UI 流程 › Phase 2.2: 查询 Oracle 版本信息 | 195 | P1 | 自动生成 | — |
| T97-005 | 97-oracle-ui-test.spec.ts | Oracle 完整 UI 流程 › Phase 3.1: DUAL 表查询 | 205 | P1 | 自动生成 | — |
| T97-006 | 97-oracle-ui-test.spec.ts | Oracle 完整 UI 流程 › Phase 4.1: 创建包含所有类型的测试表 | 215 | P1 | 自动生成 | — |
| T97-007 | 97-oracle-ui-test.spec.ts | Oracle 完整 UI 流程 › Phase 4.2: 插入测试数据 | 240 | P1 | 自动生成 | — |
| T97-008 | 97-oracle-ui-test.spec.ts | Oracle 完整 UI 流程 › Phase 5.1: 查询所有数据 | 257 | P1 | 自动生成 | — |
| T97-009 | 97-oracle-ui-test.spec.ts | Oracle 完整 UI 流程 › Phase 14.1: 删除测试对象 | 267 | P1 | 自动生成 | — |

#### T98 Oracle 完整 UI 流程（98-oracle-complete-ui-test.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T98-001 | 98-oracle-complete-ui-test.spec.ts | 连接管理：API 创建、UI 表格验证、UI 行删除 | 242 | P1 | 自动生成 | — |
| T98-002 | 98-oracle-complete-ui-test.spec.ts | Oracle XE 11g 工作台完整 UI 生命周期 | 307 | P1 | 自动生成 | — |

#### T99 Oracle 全量验证与探针（99-oracle-full-verification.spec.ts、99-probe-bi.spec.ts、99-recreate-connections.spec.ts）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| T99-001 | 99-oracle-full-verification.spec.ts | Oracle 全功能验证 › Phase 0: 环境准备 - 创建 Oracle 数据源 | 233 | P1 | 自动生成 | — |
| T99-002 | 99-oracle-full-verification.spec.ts | Oracle 全功能验证 › Phase 1: 连接中心 - 验证 Oracle 数据源显示 | 278 | P1 | 自动生成 | — |
| T99-003 | 99-oracle-full-verification.spec.ts | Oracle 全功能验证 › Phase 2: 工作台 - 连接并查询版本信息 | 298 | P1 | 自动生成 | — |
| T99-004 | 99-oracle-full-verification.spec.ts | Oracle 全功能验证 › Phase 3: 对象树 - 验证 schemas 节点 | 320 | P1 | 自动生成 | — |
| T99-005 | 99-oracle-full-verification.spec.ts | Oracle 全功能验证 › Phase 4: SQL 工作台 - Oracle 特有类型查询 | 349 | P1 | 自动生成 | — |
| T99-006 | 99-oracle-full-verification.spec.ts | Oracle 全功能验证 › Phase 5: 创建测试表 | 371 | P1 | 自动生成 | — |
| T99-007 | 99-oracle-full-verification.spec.ts | Oracle 全功能验证 › Phase 6: 插入测试数据 | 396 | P1 | 自动生成 | — |
| T99-008 | 99-oracle-full-verification.spec.ts | Oracle 全功能验证 › Phase 7: 查询测试表数据 | 421 | P1 | 自动生成 | — |
| T99-009 | 99-oracle-full-verification.spec.ts | Oracle 全功能验证 › Phase 8: ROWNUM 分页查询 | 443 | P1 | 自动生成 | — |
| T99-010 | 99-oracle-full-verification.spec.ts | Oracle 全功能验证 › Phase 9: 对象树 - 验证表节点 | 465 | P1 | 自动生成 | — |
| T99-011 | 99-oracle-full-verification.spec.ts | Oracle 全功能验证 › Phase 10: DDL 导出 | 491 | P1 | 自动生成 | — |
| T99-012 | 99-oracle-full-verification.spec.ts | Oracle 全功能验证 › Phase 11: 数据网格编辑 | 521 | P1 | 自动生成 | — |
| T99-013 | 99-oracle-full-verification.spec.ts | Oracle 全功能验证 › Phase 12: 清理测试数据 | 550 | P1 | 自动生成 | — |
| T99-014 | 99-oracle-full-verification.spec.ts | Oracle 全功能验证 › Phase 99: 清理数据源 | 571 | P1 | 自动生成 | — |
| T99-015 | 99-probe-bi.spec.ts | 探测 BI 入口 | 2 | P1 | 自动生成 | — |
| T99-016 | 99-recreate-connections.spec.ts | delete old test connections and recreate from private E2E config | 126 | P1 | 自动生成 | — |

#### Tmysql-real MySQL AI/MCP 真库（无编号前缀）（mysql-ai-real.spec.ts *、mysql-mcp-real.spec.ts *）

| 编号 | 文件 | 用例（describe › test） | 行 | 优先级 | 优先级来源 | 参数化 |
|---|---|---|---|---|---|---|
| Tmysql-real-001 | mysql-ai-real.spec.ts * | MySQL AI boundary - real metadata/results with hermetic provider › SQL generation and repair use real MySQL metadata and sample rows | 398 | P1 | 自动生成 | — |
| Tmysql-real-002 | mysql-ai-real.spec.ts * | MySQL AI boundary - real metadata/results with hermetic provider › Answer result grid renders headers, cells and row badge from real MySQL rows | 502 | P1 | 自动生成 | — |
| Tmysql-real-003 | mysql-ai-real.spec.ts * | MySQL AI boundary - real metadata/results with hermetic provider › SQL explanation receives real MySQL schema context and hermetic provider selection | 581 | P1 | 自动生成 | — |
| Tmysql-real-004 | mysql-ai-real.spec.ts * | MySQL AI boundary - real metadata/results with hermetic provider › Agent mode selection carries the authorized datasource and recovers after cancellation | 626 | P1 | 自动生成 | — |
| Tmysql-real-005 | mysql-mcp-real.spec.ts * | MySQL MCP boundary - real datasource and writes › datasource.list exposes only the public MCP allowlist | 279 | P1 | 自动生成 | — |
| Tmysql-real-006 | mysql-mcp-real.spec.ts * | MySQL MCP boundary - real datasource and writes › write mode is opt-in and a dynamic table is fully removed | 308 | P1 | 自动生成 | — |

共 614 条用例声明：人工保留 35、沿用上次生成 578、本次按编号段规则推导 1。
> 优先级来源说明：「人工保留」= 沿用人工改过的值；「自动生成」= 按脚本内编号段规则推导。人工调整优先级后再次再生会保留该值。
<!-- regen:test-cases:end -->

## 四、测试执行策略

### 4.1 执行顺序

```
冒烟测试 → 连接管理 → 元数据 → 工作台 → AI 助手 → 工具中心 → 结构对比 → SQL 历史 → 设置中心
```

### 4.2 优先级策略

- **P0（阻塞）**：失败则阻止发布，必须 100% 通过
- **P1（重要）**：核心功能，应尽量通过
- **P2（一般）**：次要功能，允许部分失败

### 4.3 数据库覆盖策略

| 功能 | MySQL | PG | MariaDB | ClickHouse | SQLServer | TiDB | OpenGauss |
|------|-------|-----|---------|------------|-----------|------|-----------|
| 连接创建 | P0 | P0 | P0 | P1 | P1 | P1 | P1 |
| SQL 执行 | P0 | P0 | P0 | P1 | P1 | P1 | P1 |
| 元数据查询 | P0 | P1 | P1 | P1 | P1 | P1 | P1 |
| DDL 导出 | P1 | P1 | - | - | - | - | - |

---

## 五、测试报告

执行完成后，报告将生成在：

- HTML 报告：`e2e/report/index.html`
- JSON 结果：`e2e/report/results.json`
- 失败截图：`e2e/report/data/`
- 失败视频：`e2e/report/data/`

### 报告查看

```bash
npx playwright show-report e2e/report
```

## 结构变更追踪（Schema Change History）

> 阶段 1：基于 SQL 执行历史的 DDL 结构变更清单。只统计通过本系统 SQL 工具执行并记录成功的 DDL；不覆盖 Navicat、DBeaver、命令行、迁移工具或数据库后台执行的变更。

| ID | 场景 | 前置条件 | 操作 | 预期结果 | 层级 |
| --- | --- | --- | --- | --- | --- |
| SCH-DDL-001 | 工具中心入口可达 | 应用已启动 | 打开工具中心，定位 Schema Change History 卡片并点击 | 进入 `/schema-change-history` 页面 | E2E |
| SCH-DDL-002 | SQL 历史快捷入口 | SQL 历史页可打开 | 点击 View DDL Changes | 跳转到结构变更追踪页；已有数据源/时间参数可通过 query 传递 | E2E |
| SCH-DDL-003 | 页面基础渲染 | 无 | 直接访问 `/schema-change-history` | 标题、筛选区、边界提示、结果表格、导出按钮存在 | E2E |
| SCH-DDL-004 | 边界提示 | 无 | 查看页面顶部提示 | 明确提示仅统计本系统 SQL 工具成功执行的 DDL，不包含外部工具变更 | E2E |
| SCH-DDL-005 | 空态查询 | Mock 接口返回空 records | 点击 Search | 表格为空且页面不报错；分页 total 为 0 | E2E/API Mock |
| SCH-DDL-006 | DDL 记录展示 | Mock 接口返回 CREATE/ALTER/DROP/TRUNCATE 数据 | 查询列表 | 表格展示执行时间、数据源、数据库、DDL 类型、对象类型、对象名、风险说明、SQL 预览 | E2E/API Mock |
| SCH-DDL-007 | DDL 类型筛选 | Mock 接口可拦截请求 | 选择 ALTER 并查询 | 请求参数包含 `ddlType=ALTER` | E2E/API Mock |
| SCH-DDL-008 | 时间范围筛选 | Mock 接口可拦截请求 | 选择开始/结束时间并查询 | 请求参数包含 `startTime`、`endTime` | E2E/API Mock |
| SCH-DDL-009 | 详情弹窗 | 列表有数据 | 点击行或 View | 弹窗展示 SQL 原文、对象、风险、解析状态 | E2E |
| SCH-DDL-010 | 复制 SQL | 列表有数据，浏览器允许剪贴板 | 点击 Copy | 剪贴板内容为 SQL 原文，出现复制成功提示 | E2E |
| SCH-DDL-011 | 导出 Markdown | 列表有数据 | 点击 Export Markdown | 下载 `ddl-change-history.md`，内容包含 DDL 记录和 SQL 代码块 | E2E |
| SCH-DDL-012 | 导出 SQL | 列表有数据 | 点击 Export SQL | 下载 `ddl-change-history.sql`，内容包含 SQL 原文和注释头 | E2E |
| SCH-DDL-013 | 后端成功 DDL 查询 | `sql_history` 有成功 CREATE/ALTER 记录 | 调用 `GET /api/schema-change-ddl/history` | 返回 records，包含 ddlType/objectType/objectName/riskLevel | API |
| SCH-DDL-014 | 后端失败 SQL 排除 | `sql_history` 有失败 DDL 记录 | 调用查询接口 | 默认不返回失败记录 | API |
| SCH-DDL-015 | 风险等级识别 | 准备 DROP TABLE、TRUNCATE、DROP COLUMN、CREATE TABLE 等 SQL | 调用查询接口或解析服务 | 高风险/中高风险/中风险/低风险符合规则 | API/Unit |

### 建议新增自动化文件

- `magic-sql-ai-client/e2e/tests/07-schema-change-history.spec.ts`

建议优先使用 Playwright route mock 覆盖 UI 和参数断言；真实后端冒烟只保留少量临时表 DDL，避免破坏测试库。
