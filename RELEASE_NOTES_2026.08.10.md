# Magic DB AI - Release 2026.08.10-01

**发布日期**: 2026-08-10  
**版本号**: `2026.8.601` (package.json) / `v2026.8.601` (git tag)  
**Git 提交**: `a0bc095`

---

## 发布概述

本次发布的核心变化：**测试代码首次公开发布**，开发者可在本地容器环境中零配置运行全部三层测试（后端 Maven / 前端 Vitest / Python API 回归），同时完成私有配置层的清理（移除启动脚本对 `backend.env` 的自动加载）与文档同步。

---

## 主要变更

### 1. 测试代码公开发布（578 文件，+114k 行）

快照策略更新，放开测试代码与测试基础设施：

- **后端测试**：203 个 JUnit 测试类（`magic-sql-ai-server/src/test/`），2017 个用例
  - 单元测试：服务层、工具类、数据访问层
  - 集成测试：Kafka（可选）、数据源连接、Schema 操作
  
- **前端测试**：269 个测试文件（`magic-sql-ai-client/src/**/*.spec.ts` / `*.test.ts`），4106 个用例
  - 单元测试：Vitest + Vue Test Utils，组件/工具/状态管理
  - 集成测试：API 客户端、AI 会话、工作台上下文
  
- **Python API 回归**：112 个测试文件（`tests/`），26 个编号子目录
  - 连接/表/查询/AI/导入导出/迁移/工具等 API 端到端验证
  - 支持 `office` / `home` / `local` 三档位（本次新增 `local` 零配置档位）

**验证通过**：
- Maven: 2017 tests passed, 0 failures, 0 errors, 0 skipped
- Vitest: 269 test files, 4106 passed, 2 skipped
- Vue-tsc: 类型检查通过（0 errors）

### 2. 本地测试环境支持（容器 + 零配置）

新增基础设施，让公开克隆可用 Docker 容器直接跑测试：

- **`docker-compose.test.yml`**：6 个数据库容器
  - 默认 profile：MySQL (13306) / MariaDB (13307) / PostgreSQL (15432) / ClickHouse (18123)
  - `heavy` profile：SQL Server (11433) / Oracle (11521)
  - 全部监听 `127.0.0.1`，使用公开的一次性 throwaway 凭据 `Sample_Magic_2026`
  
- **`config/python-local.env`** 与 **`config/datasources.local.json`**：本地档位配置
  - 指向 docker-compose 容器地址与口令
  - 供 `tests/run_all.py --env local` 与 `tests/12_multi_db` 多库导入测试使用
  
- **`scripts/test-all.{ps1,sh}`**：一键跑全部三层测试
  - 顺序：Maven → Vitest → 启动后端 → Python API → Playwright E2E（可选）
  - 容器缺失时，依赖数据库的层显式标记 SKIPPED（Python 层检测配置文件不存在）
  - E2E 套件不在公开仓库时跳过（`e2e/` 目录仍属内部）
  
- **`scripts/testdb/`**：初始化脚本与种子数据
  - 6 个 `init-*.sql`（各容器的 initdb 目录挂载点）
  - `seed-sqlserver.ps1`（SQL Server 镜像无 initdb 支持，独立脚本补种）
  
- **`docs/本地测试环境搭建.md`**：各库端口、profile 切换、如何接入自有测试库

**使用示例**：
```bash
# 启动容器（默认 4 个库）
docker compose -f docker-compose.test.yml up -d

# 一键跑全部（含 Python local 档位）
.\scripts\test-all.ps1 -TestEnv local

# 单独跑 Python 回归
python -m tests.run_all --env local
```

### 3. 快照策略与验证器更新

**`scripts/public-snapshot-manifest.json`** (+267 行)：
- `allow.directories`: 新增 `tests`, `magic-sql-ai-server/src/test`, `magic-sql-ai-client/tests`, `scripts/testdb`
- `allow.files`: 新增 `test-all.{ps1,sh}`, `docker-compose.test.yml`, `config/python-local.env`, `config/datasources.local.json`, `docs/本地测试环境搭建.md`
- `verify.requiredPaths`: 上述入口文件与目录标记为必需（缺失时验证失败）
- `verify.allowedTopLevel`: 新增 `config`, `docker-compose.test.yml`（顶层出现合法）
- **`verify.reviewedTestFindingExemptions`**：37 条针对测试路径的豁免记录
  - 类型：`secret-assignment`（测试凭据赋值）、`credential-url`（测试连接串）、`windows-absolute-path`（本地路径）
  - 每条附理由（`"Test fixture throwaway credential"`、`"Local test environment path reference"` 等）
  - `private-ip` 与 `internal-research-*` 仍不可豁免（验证器强制检查）

**`scripts/verify-public-snapshot.mjs`** (+67 行)：
- `reviewableFindingCodes` 白名单：显式列举可豁免的 finding 类型
- `getReviewedTestExemptions()` / `validateReviewedTestExemptions()`：从策略加载豁免清单并验证结构
- `scanTextContent()` 内按路径+码匹配豁免，通过的 finding 不计入错误

### 4. 启动脚本移除私有配置加载

**`scripts/start-backend.{ps1,sh}`** 各删除 ~30 行：
- 删除：检测 `$privateRoot/config/backend.env` → source / Import-CliXml → 变量计数输出
- 保留：`MAGIC_DB_PRIVATE_ROOT` 检测（runtime 目录外置仍需要）
- 新行为：只负责生成 `MAGIC_SQL_AI_DATASOURCE_SECRET` 并把运行目录外置到私有仓库 `runtime/`，**不再读取任何 `config/*.env`**
- AI 模型 key 与测试库地址等私有配置改由 Studio 界面设置或显式环境变量传入（开发档位）

**私有仓 `README.md` 同步更新**：
- `config/backend.env` 的"谁读它"列从"公开仓库的启动脚本"改为"已无自动读取方（手工 source 或自行 export）"
- 原"backend.env 的加载规则"段落替换为明确说明：该逻辑已在 commit `e5f4584` 删除，现在启动脚本只负责密钥生成与 runtime 外置
- "待你补充" 一节的 AI Key 提示补充"该文件现在没有自动读取方，配置 Key 请走 Studio 界面或手工 export"

### 5. 导入向导回退到调用方指定表

**`magic-sql-ai-client/src/components/workbench/ImportWizard.vue`**：
- 移除：第一步内置的目标表下拉（`selectedTable` / `onTableChange` / `loadingTableDetail` / `tables` prop）
- 恢复：`tableName` 为必填 prop，`tableColumns` 由父组件传入
- 行为：表结构只在打开时取一次，向导内部不再各自发请求，换表由调用方重开对话框负责

**调用方更新**（`ToolLauncherDialog.vue` / `ToolsPage.vue`）：
- 打开入口重新默认选中表清单第一张表
- 在 `importWizard` 场景预取 `getTableDetail`，把列名与列类型一并传进来

**i18n 清理**：
- 删除不再引用的 `dataImport.targetTableLabel` / `selectTable` / `table.*` 文案（中英双语）

### 6. 文档同步更新

**`CONTRIBUTING.md`**：
- "贡献前先跑测试" 一节从"本仓库无测试代码"改为完整验证步骤：
  - `mvn test` / `npx vitest run` / `npx vue-tsc --noEmit`
  - `.\scripts\test-all.ps1` 一键跑全部
  - 容器启动指引：`docker compose -f docker-compose.test.yml up -d` + `python -m tests.run_all --env local`
  - 指向 `docs/本地测试环境搭建.md` 完整说明
- 说明 E2E 仍属内部，提 PR 时附手工验证步骤即可

**`README.md` / `README_EN.md`**：
- "### 跑测试" 一节从"测试代码不在快照"改为：
  - 单元测试随仓库发布，`mvn test` / `vitest run` 不依赖数据库直接可跑
  - 需真库的那部分用 `docker-compose.test.yml` 一套六容器 localhost-only 测试库
  - `.\scripts\test-all.ps1` 一键跑全部三层（容器缺失时依赖数据库的层显式跳过）
  - 指向 `docs/本地测试环境搭建.md`
- "## 从源码运行" 一节：
  - 补全 `scripts/start-backend.{ps1,sh}` 启动脚本用法
  - 说明脚本负责生成 `MAGIC_SQL_AI_DATASOURCE_SECRET` 并外置 runtime 目录
  - 如何直接 `java -jar`（需手工注入 `DATASOURCE_SECRET`、注意 `-boot` 与普通 jar 的区别）
- **"桌面端开发与打包" 一节新增醒目说明**：
  - 删除 `npm run electron:build` 与 `electron:build:full` 命令示例
  - 明确：桌面打包依赖的构建资源（`build/` 目录图标/安装脚本、JRE 工具链）不在公开仓库快照
  - 桌面安装包构建需从开发仓库进行
  - 公开仓库支持源码开发（`npm run dev` / `electron:dev`）与生产构建（`vite build`），无法完成打包流程

**`docs/开发启动说明.md`**：
- 删除 `config/backend.env` / `python-<档位>.env` / `e2e.env` 文件清单表
- 删除"启动脚本会注入 config/backend.env"段落与 `AI_MODEL_API_KEY` 等 key 列举
- 删除"## 测试代码与测试数据"整节（声称测试代码不在快照的那段）

**`CHANGELOG.md`** 新增 `2026.08.10-01` 条目（本文档前半部分内容）

### 7. 快照清单刷新

**`PUBLIC_SNAPSHOT_MANIFEST.json`**：
- `fileCount`: 1592 → 1581（差异 11 个文件，来源可能是之前暂存文件或已清理路径）
- `totalBytes`: 32319010 → 32306393（差异 12617 字节）
- `generatedAtUtc`: 刷新为 `2026-08-10T06:41:15.7010791Z`
- `policySha256`: 保持 `eec4fe985a5aee1046e68119b51831214290ea5bdff8b77d01e4f28f7c805603`（策略文件哈希）

当前值对应 `git ls-files --cached --others --exclude-standard` 实际可见内容，经 `scripts/verify-public-snapshot.mjs` 验证通过（1582 files checked 含清单本身）。

---

## 提交历史

共 7 个新提交（基于 `eb88f4b`）：

1. **`3aa560a`** `revert(client): 导入向导回到由调用方指定目标表`
   - 5 files changed, 39 insertions(+), 139 deletions(-)

2. **`7633e0e`** `test: 快照策略放开测试代码，容器+本地跑全套三层`
   - 578 files changed, 113983 insertions(+), 15 deletions(-)
   - 策略 +281 行、验证器 +68 行、实装测试代码、容器定义、本地配置

3. **`e5f4584`** `refactor(scripts): 移除 backend.env 私有覆盖层加载`
   - 2 files changed, 66 deletions(-)

4. **`753f13a`** `docs: 同步测试代码发布与启动脚本变更`
   - 4 files changed, 131 insertions(+), 84 deletions(-)
   - CONTRIBUTING / README 两语言 / 开发启动说明

5. **`38a1f13`** `chore(snapshot): 刷新清单为实际文件数与字节数`
   - 1 file changed, 6 insertions(+), 6 deletions(-)

6. **`bdddd5b`** `chore(snapshot): 同步上游 local profile 零配置提示`
   - 3 files changed, 22 insertions(+), 6 deletions(-)
   - tests/config.py 报错指向仓库自带 local profile
   - README_EN 数据源密钥说明改为启动脚本自动生成

7. **`a0bc095`** `docs: 补充 CHANGELOG 2026.08.10-01 与桌面打包限制说明`
   - 3 files changed, 44 insertions(+), 10 deletions(-)
   - CHANGELOG 新增本版条目
   - README 两语言版本明确桌面打包限制

**Git Tag**: `v2026.8.601`

---

## 验证结果

### 构建与测试（全部通过）

- **后端**：`mvn test` → 2017 tests, 0 failures, 0 errors, 0 skipped
- **前端单元**：`npx vitest run` → 269 files, 4106 passed, 2 skipped
- **前端类型**：`npx vue-tsc --noEmit` → 0 errors
- **生产构建**：
  - `vite build` → ✓ built in 1m 20s（5 chunks 超 500KB，已知）
  - `mvn package -DskipTests` → `magic-sql-ai-server-1.0.0-boot.jar` (120MB)

### 快照验证（通过）

- **生成器**：`.\scripts\create-public-snapshot.ps1 -Destination <scratch> -Confirm:$false`
  - ✓ 1582 files checked, 1581 files in snapshot, 32306393 bytes
- **文件集一致性**：`git ls-files --cached --others --exclude-standard` 与生成的快照文件清单完全一致（1582 = 1581 + 清单本身）
- **无泄漏**：工作树的 `__pycache__` / `tests/bugs` / `tests/logs` 均被 `.gitignore` 排除，不会进入 git 历史

### 已知问题（非阻塞）

1. **桌面打包不可用**（已在 README 明确说明）
   - 26 个 npm script 引用被拒文件（`electron/stage-*.cjs`, `scripts/*.mjs`, `e2e/scripts/*.mjs`, `playwright.*.config.ts` 等）
   - `electron-builder` 配置依赖 `build/icon.*`, `build/installer.nsh`, `build/entitlements.mac.*`, `jre-${arch}` 等被 deny 路径
   - **影响范围**：公开克隆无法执行 `npm run electron:build`，只能用 `electron:dev` 开发或 `vite build` 生产构建
   - **缓解措施**：README 两语言版本已明确说明桌面安装包构建需从开发仓库进行

2. **Python 测试层假绿风险**（已在 CHANGELOG 标记为已知限制）
   - `tests/run_all.py` 在多数测试 ENV-SKIP 时仍返回 exit 0（只要 ≥1 个通过）
   - 控制台输出显示 `INCOMPLETE`（黄色）并打印 ENV-SKIP 计数
   - 但 `test-all.ps1` 因为看到 exit 0 而记录 `Python API tests : PASS`
   - **影响范围**：容器未启动时，层级汇总可能掩盖跳过状态，用户需查看控制台详细输出
   - **缓解措施**：CHANGELOG 已标记为已知限制，后续可修改 `run_all.py` 在 `total_skipped > 0` 时返回非零退出码（如 3）

3. **CHANGELOG 工具缺失**
   - `npm run version:bump`（自动生成版本号与 CHANGELOG 条目）引用的 `scripts/version-bump.mjs` 不在公开仓库（被 deny）
   - **影响范围**：版本号更新需手工编辑 `package.json` 与 `CHANGELOG.md`
   - **缓解措施**：本次已手工补充 CHANGELOG 条目

---

## 发布清单

### 可推送（公开仓库源码发布）

✅ **所有提交已完成，工作树干净，快照验证通过，Git tag 已打**

推送命令：
```bash
git push origin main
git push origin v2026.8.601
```

推送后用户可：
- Clone 公开仓库并运行 `mvn test` / `npx vitest run`（不依赖数据库）
- 用 `docker compose -f docker-compose.test.yml up -d` 启动容器环境
- 运行 `.\scripts\test-all.ps1 -TestEnv local` 完整验证三层
- 执行 `npm run dev` / `npm run electron:dev` 进行源码开发
- 构建生产前端（`vite build`）与后端 jar（`mvn package`）

### 不可从公开仓库完成（需从开发仓库操作）

❌ **桌面安装包构建**：
- Windows: `Magic-DB-AI-Setup-*.exe` / `Magic-DB-AI-Portable-*.zip`
- macOS: `Magic-DB-AI-*-{x64,arm64}.dmg`
- Linux: `*.AppImage` / `*.deb` / `*.rpm`
- 依赖：`build/` 资源、`jre-${arch}` 捆绑、`electron/stage-*.cjs` 工具链
- **从开发仓库执行**：`npm run electron:build:full`（先 `mvn package` 再 electron-builder）

❌ **版本号更新**：
- `npm run version:bump` 不可用（`scripts/version-bump.mjs` 缺失）
- 手工编辑 `package.json` 与 `CHANGELOG.md`，或从私有仓库同步版本工具

---

## 安全审计

### 已接受的风险（按你的判断）

1. **私有仓 `.git/config` 的 `origin` URL 含明文 Gitee token**
   - 位置：`E:\g7-taibao-magic-db-ai\.git\config`
   - 建议：轮换该 token 并改用凭据管理器

2. **私有 `config/backend.env` 的 `DEEPSEEK_API_KEY` 曾明文存储**
   - 该 Key 从 `tests/data/ai_config.json` 提取，报告日期 2026-04-24
   - 建议：到 DeepSeek 控制台轮换

### 已修复

3. ✅ **私有仓 README 过时说明**
   - 已更新：`backend.env` 不再被启动脚本自动加载、测试代码已公开发布

### 无风险

- 公开仓库测试代码中的凭据全部是 throwaway 一次性凭据（`Sample_Magic_2026`）
- 容器仅监听 `127.0.0.1`，不暴露到外网
- 37 条豁免记录均经人工审核（每条附理由），不涉及真实内网地址或生产凭据

---

## 下一步建议

### 立即可做

1. **推送到公开远端**：
   ```bash
   git push origin main
   git push origin v2026.8.601
   ```

2. **更新官网下载页**（如果维护中）：
   - 指向 `v2026.8.601` 的 release 页面或直链
   - 补充"源码构建"一节链接到 README

3. **发布公告**（可选）：
   - 标题：「Magic DB AI 测试代码公开发布 - 2026.08.10-01」
   - 亮点：578 文件 / 三层全覆盖 / 容器环境零配置 / 本地可验证

### 后续改进（非紧急）

4. **修复 Python 测试层假绿**：
   - `tests/run_all.py` 在 `total_skipped > 0` 时返回非零退出码（如 3）
   - 或修改 `test-all.ps1` 解析 run_all 的控制台输出识别 INCOMPLETE

5. **补充版本工具到公开仓库**：
   - 考虑将 `scripts/version-bump.mjs` 纳入快照（如果不含敏感逻辑）
   - 或在 CONTRIBUTING.md 说明手工更新版本号的流程

6. **评估 E2E 公开可行性**：
   - `e2e/` 当前绑定内网，评估是否可脱敏后发布
   - 或提供 hermetic / visual 等子集（不依赖真库）

---

## 联系与反馈

- **Issue 跟踪**：[仓库 Issues](https://github.com/<org>/<repo>/issues)（替换为实际地址）
- **讨论区**：[仓库 Discussions](https://github.com/<org>/<repo>/discussions)

---

**发布责任人**: 冰点 & Claude Fable 5  
**发布时间**: 2026-08-10 16:20 CST
