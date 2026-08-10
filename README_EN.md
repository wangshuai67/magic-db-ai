<div align="center">

<img src="https://magic-db.ssssssss.org/assets/logo.png" width="96" alt="MagicDB Studio" />

# MagicDB Studio

### Bringing the database workbench into the age of AI collaboration

**You describe the intent. AI does the rest.**

37 data sources · Cross-platform desktop client · Credentials encrypted locally · Your data never leaves your machine

[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg)](https://magic-db.ssssssss.org/download.html)
[![Data Sources](https://img.shields.io/badge/Data%20Sources-37-brightgreen.svg)](#supported-data-sources)
[![AI](https://img.shields.io/badge/AI-OpenAI%20%7C%20DeepSeek%20%7C%20Qwen-8A2BE2.svg)](#1-ai-collaboration-you-describe-the-intent-it-delivers)
[![MCP](https://img.shields.io/badge/MCP-Server%20Ready-orange.svg)](#8-mcp-server-hand-your-databases-to-any-ai-client)
[![i18n](https://img.shields.io/badge/i18n-English%20%7C%20中文-informational.svg)](#10-settings-and-personalization)

**English** · **[简体中文](README.md)**

**[⬇ Download](https://magic-db.ssssssss.org/download.html)** ·
**[🌐 Website & Screenshots](https://magic-db.ssssssss.org)** ·
**[📖 Docs](https://magic-db.ssssssss.org/docs.html)** ·
**[📝 Changelog](CHANGELOG.md)**

<img src="https://magic-db.ssssssss.org/screenshots/02-workbench/workbench-overview.png" alt="MagicDB Studio workbench" width="880" />

</div>

---

## Table of Contents

- [What This Tool Does](#what-this-tool-does)
- [What It Solves](#what-it-solves)
- [Capabilities in Full](#capabilities-in-full)
- [Supported Data Sources](#supported-data-sources)
- [Screenshots](#screenshots)
- [Download and Install](#download-and-install)
- [Running from Source](#running-from-source)
- [Keyboard Shortcuts](#keyboard-shortcuts)
- [Data and Privacy](#data-and-privacy)
- [Scope and Known Limitations](#scope-and-known-limitations)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)

---

## What This Tool Does

MagicDB Studio is an **AI-native database workbench**. It folds five jobs — connecting to databases, writing SQL, querying data, managing schemas, and running operations — into a single desktop client, and hands the most time-consuming parts to AI:

- **Describe what you need in plain language**, and it generates SQL that fits your real schema;
- **Ask questions directly about your data**, and it fetches, analyzes, and charts the answer;
- **Describe a business scenario**, and it designs a sound table structure with the DDL to create it;
- **Hit a slow query**, and it reads the execution plan, pinpoints the bottleneck, and proposes indexes and rewrites.

Unlike the common approach of bolting a chat box onto a sidebar, AI in MagicDB Studio sits **right where you work**: `Ctrl+K` generates inline in the editor, selecting SQL pops a mini toolbar, an insight panel is embedded under the result grid, and the execution plan page has one-click interpretation. You never paste schemas into a prompt — the schema of your current connection is extracted and attached as context automatically.

## What It Solves

| The old way | With MagicDB Studio |
| --- | --- |
| Half-remembered syntax, endless doc and search tabs | Generate straight from natural language, streamed token by token, edit and run on the spot |
| Digging through schemas to get column names right | AI reads the live schema of your connection, so output matches reality |
| One client per database, juggling seven or eight tools | 37 data sources in one workbench |
| Moving data across databases with hand-rolled scripts and manual diffing | Sync, compare, and transfer built in — row-level diffs with generated change scripts |
| Guessing at slow queries from experience | Visual execution plan plus AI diagnosis, down to the specific index and rewrite |
| Writing your own glue to let an AI assistant read your database | Built-in MCP server — any MCP client connects directly |
| Setting up environments and chasing dependencies | Desktop app runs out of the box, credentials encrypted locally, data stays on your machine |

---

## Capabilities in Full

### 1. AI Collaboration: You Describe the Intent, It Delivers

<img src="https://magic-db.ssssssss.org/screenshots/10-website/ai-qa-sql-result.png" alt="AI data Q&A" width="820" />

**Fully wired capabilities** (real model calls, not placeholders):

| Capability | What it does |
| --- | --- |
| **NL2SQL generation** | Natural language → executable SQL, streamed over SSE, with the live schema attached |
| **SQL explanation** | Breaks any statement down clause by clause: semantics, joins, and the traps |
| **SQL optimization** | Rewrite proposals informed by table structure and execution cost |
| **SQL repair** | Paste a failing statement; it locates the syntax or semantic error and returns a fixed version |
| **Dialect translation** | MySQL ↔ PostgreSQL ↔ Oracle ↔ SQL Server and more |
| **AI table design** | Describe the scenario → normalized schema plus DDL, with index and constraint suggestions |
| **Ask your data** | Question a result set directly; it analyzes and returns charts and conclusions |
| **AI insight panel** | Embedded in the result area, reads the current result set and explains what the data means |
| **Next-step SQL** | Suggests the follow-up query based on current results — copy or insert into the editor (never auto-executed) |
| **Execution plan interpretation** | A dedicated endpoint parses EXPLAIN output and explains which step is slow |
| **Index recommendations** | Emits index DDL along with expected gain and write-path cost |
| **Risk explanation** | Explains the blast radius of a dangerous statement before it runs, alongside the safety guard and human confirmation |
| **Monaco inline completion** | AI completion inside the editor, with debounce, cancellation, caching, and rate limiting |
| **Generation rule inference** | Infers mock-data rules from column names and types in the data generator |
| **AI usage metrics** | `/ai-metrics` shows KPIs plus breakdowns by feature, provider, and completion hit rate |

**Four entry points that sit where you already are:**

- `Ctrl+K` **Prompt Bar** — generate inline, no window switching
- **Selection mini toolbar** — highlight SQL for instant explain / optimize / rewrite / risk
- **Monaco right-click AI group** — AI actions in the editor's native context menu
- **Object tree right-click** — AI schema review and column comment generation

**Swappable models**: OpenAI, DeepSeek, Alibaba Qwen, and any OpenAI-compatible gateway. Multi-turn conversations support follow-ups, sessions persist locally, and providers and keys are managed centrally in settings.

### 2. SQL Workbench: IDE-Grade Editing

<img src="https://magic-db.ssssssss.org/screenshots/02-workbench/object-tree-expanded.png" alt="Object tree" width="820" />

- **Parallel tabs**: up to 20, each with its own SQL, connection, and undo stack
- **Smart editing**: syntax highlighting, schema-aware completion from real table and column names, formatting, syntax validation, snippets
- **Execution control**: `Ctrl+Enter` for the current statement, `Ctrl+Shift+Enter` / `F5` for all; multi-statement scripts split on semicolons and run sequentially with progress
- **Server-side pagination**: offset/limit paging with a separate count query, so large tables don't blow up memory
- **Four result views**: grid, tree, JSON, and single-row form with prev/next navigation
- **In-place result editing**: inserted / updated / deleted row states with batch commit; primary keys drive the WHERE clause, and keyless tables get a virtual `__vpk` row identifier plus a confirmation prompt
- **Export**: CSV, JSON, SQL INSERT, Excel, PDF
- **Execution history**: search by keyword, status, and date range; click to load a statement back into the editor

### 3. Metadata and Object Management

- **Complete object tree**: databases, schemas, tables, views, functions, stored procedures, triggers
- **Table details**: columns, indexes, foreign keys, CHECK constraints, triggers, and table options on one screen
- **Table designer**: visually maintain columns, indexes, foreign keys (ON DELETE / ON UPDATE), CHECK constraints, and table options; MySQL engine/charset/collation and PostgreSQL tablespace/fillfactor supported; DDL preview toggles between diff and full, with dialect quoting handled automatically
- **Routine source management**: Oracle and SQL Server support view, edit, and preview; MySQL, PostgreSQL, MariaDB, TiDB, and openGauss support viewing. SQL Server uses `CREATE OR ALTER` with a state machine for `GO` batch separators; PostgreSQL resolves same-name overloads by argument signature; MySQL-family sources strip `DEFINER` to avoid cross-environment permission errors
- **Metadata caching**: eight cache classes with tiered TTLs so repeat browsing doesn't hammer the database; prefix-based invalidation
- **Schema change history**: structural changes are recorded and traceable

### 4. Data Tools

<img src="https://magic-db.ssssssss.org/screenshots/04-data-tools/data-sync.png" alt="Data sync" width="820" />

| Tool | What it does |
| --- | --- |
| **Data sync** | Diffs source and target schemas (ADD / DROP / MODIFY), generates and runs the sync script, saves configurations as reusable profiles |
| **Data compare** | **Row-level** comparison keyed on primary keys (MD5 checksums with merge sort), single table or batch; expand any differing row to see source and target values; generates INSERT/UPDATE/DELETE for selective execution |
| **Data transfer** | Cross-database migration with automatic same-name table mapping you can adjust, type mapping preview (MySQL ↔ PG ↔ Oracle ↔ SQL Server), schema and data together |
| **Data import** | CSV (auto-detects comma, tab, semicolon), JSON (array or JSON Lines), SQL scripts; column mapping can skip columns, batch size configurable |
| **Data generator** | 12 rule types (name, email, phone, integer, decimal, date, time, dictionary, UUID, sequence, fixed, skip), inferred from column names and types, 10-row preview, up to 100,000 rows, adjustable null ratio |
| **Backup and restore** | Full or schema-only, optional data inclusion and GZIP compression, downloadable |

### 5. Schema Tools

<img src="https://magic-db.ssssssss.org/screenshots/05-structure-tools/er-diagram.png" alt="ER diagram" width="820" />

- **Schema compare**: full cross-database table diffs down to columns and indexes, with generated ALTER / CREATE / DROP sync SQL
- **ER diagram**: auto-laid-out relationship view for a quick read on how tables are distributed
- **ER modeling**: reverse engineer from a live database → edit visually (add tables, columns, foreign keys) → forward engineer into CREATE TABLE DDL, exportable as SVG
- **DDL export**: single table, single object, or whole database; full-database export can include views and stored procedures
- **Data dictionary**: one-click export to standalone HTML (inlined styles) or Markdown, searchable by table name, column name, or comment

### 6. Operations and Diagnostics

<img src="https://magic-db.ssssssss.org/screenshots/06-ops-tools/server-monitor.png" alt="Server monitor" width="820" />

- **Server monitor**: connection count, QPS, buffer pool and other status metrics; process list with kill; server variables; auto-refresh at 5s/10s/30s
- **Slow query analysis**: slow query list with execution time and rows scanned
- **Visual execution plan**: parses MySQL `EXPLAIN FORMAT=JSON` and PostgreSQL `EXPLAIN (ANALYZE, FORMAT JSON)` into a tree annotated with operation type, tables touched, estimated rows, cost, and warnings; uncovered dialects fall back to text parsing. Pairs with AI interpretation and index suggestions to close the loop
- **Batch SQL execution**: run multi-statement scripts with per-statement results
- **SQL snippets**: categorize and save frequently used SQL, keyword search, one-click copy
- **Tool usage records**: eight tool categories log automatically (parameters, results, duration, status), searchable by type, data source, status, and time range

### 7. Domestic Database Migration Suite

Four tools aimed at migrating onto Chinese domestic databases:

- **SQL compatibility rewriting** — rule-engine-driven dialect rewriting
- **Migration assessment** — type compatibility, object compatibility, recommended actions, and exportable reports (HTML / Markdown / JSON)
- **Migration execution** — carry out the migration against the assessment
- **Consistency validation** — verify data consistency after migration

Assessment reports separate two classes of finding: **version capability** and **in-database objects**. When a scan is incomplete, the report leads with a degradation warning **before** the body, so a partial report can't be misread as a clean bill of health. Once the count of objects requiring manual rewriting hits the threshold, the risk is rated CRITICAL.

> ⚠️ The assessment has explicit boundaries: it does not scan views, indexes, foreign keys, CHECK constraints, or partitions; same-family types are treated as compatible; PostgreSQL is fixed to the `public` schema. **Passing the assessment does not mean you can migrate as-is** — see `docs/xinchuang-real-status.md`.

### 8. MCP Server: Hand Your Databases to Any AI Client

<img src="https://magic-db.ssssssss.org/screenshots/10-website/settings-mcp-service.png" alt="MCP server settings" width="820" />

A built-in **Model Context Protocol server**. Enable it in settings and MCP clients like Claude Desktop or Cursor can use your already-configured data sources as tools — inspecting schemas, running queries, reading metadata — with no glue code of your own. Tool-level access control, origin policy checks, and protocol version negotiation are all in place.

### 9. Connection Management

<img src="https://magic-db.ssssssss.org/screenshots/01-connection/connection-center-overview.png" alt="Connection center" width="820" />

- **Connection CRUD**: 37 types; passwords encrypted with AES-256-GCM at rest and masked on read; test connectivity before or after saving (5-second timeout)
- **Migrating from another client**: import from Navicat (`.ncx`), DBeaver (project JSON), or DataGrip (paste JSON)
- **Connection backup**: export, inspect (with conflict counts), and restore — moving machines doesn't mean reconfiguring
- **Secure channels**: SSH tunneling (password or key) and SSL configuration
- **Cloud presets**: AWS RDS, Alibaba Cloud, Tencent Cloud, and Azure prefill host, port, and type
- **Driver center**: 34 extensible JDBC driver templates; create, edit, clone, disable, and restore custom drivers
- **Network proxy**: off / follow system / manual, with host, port, bypass list, and credentials; Windows registry and environment variables detected automatically; saving takes effect immediately without a backend restart; proxy authentication punches through HTTPS CONNECT tunnels. Proxy passwords are encrypted and never returned by the API

### 10. Settings and Personalization

<img src="https://magic-db.ssssssss.org/screenshots/10-website/settings-appearance.png" alt="Appearance settings" width="820" />

- **Appearance**: dark, light, or follow system; font size 12–16px
- **Interface language**: English and Simplified Chinese
- **Query behavior**: timeout 1–600s, result rows 100–100000, autocommit, tab size, keyword casing, datetime format (7 presets including "keep the database's own value")
- **Security policy**: SQL safety guard toggle, read-only mode, dangerous-SQL confirmation (always / production only / never)
- **AI configuration**: default provider, streaming toggle, multi-provider key management
- **Shortcuts**: nine customizable groups with one-click reset
- **Config portability**: export and import all settings as JSON
- **Virtual primary keys**: review and clear editing strategies saved for keyless tables

---

## Supported Data Sources

**Relational**
MySQL · PostgreSQL · MariaDB · SQL Server · Oracle · SQLite · TiDB · openGauss · CockroachDB · DB2 · Informix · H2 · DuckDB · Greenplum

**Analytical / Big Data**
ClickHouse · Hive · Doris · StarRocks · Presto · Apache Kylin · BigQuery · Redshift · Elasticsearch · TDengine

**Chinese Domestic Databases**
Dameng (DM) · Kingbase · KingbaseES · GBase 8a · GBase 8s · OceanBase · OceanBase Oracle mode · GaussDB · XuGu · SUNDB

**NoSQL and Messaging**
Redis (key scanning, command execution) · MongoDB (native collection and document operations) · Kafka (topic management, produce/consume, consumer group offsets)

<img src="https://magic-db.ssssssss.org/screenshots/09-nosql/redis-key-detail.png" alt="Redis support" width="820" />

> **On how to read that number** — we'd rather be precise: **11 categories are E2E-verified** in the shipped build; **34 JDBC templates are extensible** through the driver center; specialized capabilities like Kafka are experimental and need per-environment verification. Please don't collapse the three tiers into a single figure.

---

## Screenshots

| AI SQL generation | Ask your data |
| --- | --- |
| <img src="https://magic-db.ssssssss.org/screenshots/03-ai-assistant/ai-generate-sql.png" alt="AI SQL generation" width="420" /> | <img src="https://magic-db.ssssssss.org/screenshots/10-website/ai-qa-interface.png" alt="Ask your data interface" width="420" /> |

| Data generator | SQL snippets |
| --- | --- |
| <img src="https://magic-db.ssssssss.org/screenshots/04-data-tools/data-generator.png" alt="Data generator" width="420" /> | <img src="https://magic-db.ssssssss.org/screenshots/06-ops-tools/sql-snippets.png" alt="SQL snippets" width="420" /> |

| Execution history | Safety guard |
| --- | --- |
| <img src="https://magic-db.ssssssss.org/screenshots/07-history-and-settings/sql-history.png" alt="SQL execution history" width="420" /> | <img src="https://magic-db.ssssssss.org/screenshots/07-history-and-settings/sql-safety.png" alt="SQL safety guard" width="420" /> |

More real screenshots on the **[website](https://magic-db.ssssssss.org)**.

---

## Download and Install

**Free beta download: <https://magic-db.ssssssss.org/download.html>**

| Platform | Format | Notes |
| --- | --- | --- |
| Windows 10 / 11 | NSIS installer / portable | Custom install directory supported |
| macOS | DMG (Intel / Apple Silicon) | See the note below |
| Ubuntu / Linux | AppImage | Mark executable and run |

The runtime is bundled — **nothing to install beforehand**.

> **macOS note**: builds are currently unsigned and un-notarized. On Intel you can right-click → Open to get past Gatekeeper. On **Apple Silicon the app reports as "damaged" with no user-side workaround**, so arm64 remains a hard blocker — use the Windows or Linux build for now.

---

## Running from Source

Use the startup scripts in the repository root. The backend script safely
generates the required `MAGIC_SQL_AI_DATASOURCE_SECRET` and keeps the database,
logs, backups, and drivers outside the source tree:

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

The backend defaults to `http://localhost:18080`, the frontend to
`http://localhost:3000` (it proxies `/api` automatically).

To bypass the scripts and run a packaged jar directly, pick the right artifact:

```powershell
cd magic-sql-ai-server
mvn package -DskipTests
java -jar target\magic-sql-ai-server-1.0.0-boot.jar --spring.profiles.active=dev
```

The runnable one carries the **`-boot` classifier** (`spring-boot-maven-plugin`
sets `<classifier>boot</classifier>` in `pom.xml`). The plain
`magic-sql-ai-server-1.0.0.jar` is a thin jar — `java -jar` on it fails with "no
main manifest attribute". Starting by hand also means injecting
`MAGIC_SQL_AI_DATASOURCE_SECRET` yourself, see below.

Desktop development and packaging:

```bash
cd magic-sql-ai-client
npm run electron:dev          # desktop dev mode
```

**Note**: `electron:build` and `electron:build:full` depend on build assets (icons,
installer scripts, JRE bundling toolchain under `build/`) that are excluded from the
public repository snapshot. Desktop installer builds must be done from the development
repository. The public repository supports source development (`npm run dev` /
`electron:dev`) and production builds (`vite build`), but cannot complete the desktop
packaging workflow.

**AI features need a model key** (pick one, or enter it under Settings → AI Providers):

```bash
AI_MODEL_API_KEY=...      # OpenAI-compatible gateway
DEEPSEEK_API_KEY=...      # DeepSeek
QWEN_API_KEY=...          # Qwen
```

The encryption key for stored data source passwords is required for backend
startup; the startup scripts generate it for you. When starting manually, inject
a secure random value as described in
[`docs/开发启动说明.md`](docs/开发启动说明.md) — never hardcode it into the
repository:

```bash
MAGIC_SQL_AI_DATASOURCE_SECRET=...
```

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl` + `Enter` | Run current statement |
| `Ctrl` + `Shift` + `Enter` / `F5` | Run all statements |
| `Ctrl` + `K` | Open the AI Prompt Bar |
| `Ctrl` + `Shift` + `F` | Format SQL |
| `Ctrl` + `S` | Save |
| `Ctrl` + `D` | Duplicate current line |

All nine shortcut groups are customizable in settings, with one-click reset.

---

## Data and Privacy

- **Credentials stay local**: data source and proxy passwords are encrypted with AES-256-GCM in the local store, and APIs always return them masked (`********`)
- **Query data never goes to the cloud**: SQL execution and result handling happen entirely in the local process
- **AI requests carry only what's needed**: the model receives a schema summary and your question; schema extraction is scoped to the SQL at hand rather than dumping an entire database into the prompt
- **Log redaction**: desktop logs are redacted before they hit disk
- **Safety guard**: dangerous keyword interception (DROP / TRUNCATE / ALTER), read-only connection mode, result row caps, pre-execution risk confirmation, and a full audit trail

---

## Scope and Known Limitations

We'd rather write the boundaries down than let you discover them:

- **Large-table transfers are slow** — row-by-row INSERT, not yet batched; split very large tables
- **Backups are memory-resident** — backup content is held in memory, so very large databases risk OOM
- **ER diagrams don't draw foreign keys** — layout only for now; relationships aren't read
- **ER export produces SVG** — the button says PNG, the file is SVG
- **Schema completion caps at 200 tables** — anything beyond is truncated silently
- **Inline completion needs polish** — technically complete, but real-world latency, hit rate, and false-completion rate are still being measured
- **AI schema review and comment generation are borrowed implementations** — usable, but the output is unstructured and not yet wired into DDL preview or per-column apply
- **No SOCKS5 proxy support** — the underlying client silently ignores it and connects directly, so we warn explicitly instead of pretending it works
- **Migration assessment has scan boundaries** — see [Domestic Database Migration Suite](#7-domestic-database-migration-suite) above
- **macOS Apple Silicon is unsigned** — see [Download and Install](#download-and-install) above

---

## Roadmap

**Shipped and usable**: connection management, SQL workbench, the full AI collaboration chain, metadata and table designer, data sync / compare / transfer / import / generation / backup, schema compare, ER modeling, data dictionary, server monitoring, visual execution plans, the domestic migration suite, MCP server, and multi-platform desktop packaging.

**In progress:**

- A dedicated result-set question task (currently routed through the unified snapshot path)
- Purpose-built structured endpoints for schema review and comment generation, with an apply loop
- Dedicated token and cost configuration for inline completion, plus a productized toggle
- AI column mapping in the import wizard, and AI summaries for data sync
- Visual query builder
- Additional import/export formats (XML, HTML)
- AI-enhanced data generation
- Multi-workspace and project management

---

## Contributing

Issues and pull requests are welcome. Please read **[CONTRIBUTING.md](CONTRIBUTING.md)** first. For security issues, follow the process in **[SECURITY.md](SECURITY.md)** and report privately rather than opening a public issue.

When reporting a bug, please include: database type and version, operating system, client version (visible on the About page), and reproduction steps.

### Running the tests

Unit tests ship with the repository and need no database:

```powershell
cd magic-sql-ai-server; mvn test          # backend unit tests
cd magic-sql-ai-client; npx vitest run    # frontend unit tests
cd magic-sql-ai-client; npx vue-tsc --noEmit
```

The layers that need a real database (Python API regression, cross-database
cases) run against the bundled `docker-compose.test.yml` — six containers
(MySQL / PostgreSQL / ClickHouse / MariaDB / SQL Server / Oracle) bound to
`127.0.0.1` only, with publicly known throwaway credentials that must never be
used for anything real:

```bash
docker compose -f docker-compose.test.yml up -d
python -m tests.run_all --env local
```

All three layers at once:

```powershell
.\scripts\test-all.ps1                 # database-dependent layers skip explicitly when no containers are up
.\scripts\test-all.ps1 -TestEnv local
```

Ports, the `config/python-local.env` defaults, and how to point the suites at
your own databases are documented in
**[`docs/本地测试环境搭建.md`](docs/本地测试环境搭建.md)**.

The end-to-end suite (`magic-sql-ai-client/e2e/`) is bound to an internal
environment and is not published, so E2E results are not expected on a pull
request. State what you verified by hand instead — which database type and
version, and which flows you walked through.

Third-party dependency notices are in **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)**.

---

## License

[MIT](LICENSE)

<div align="center">

**If this project helps you, a Star ⭐ goes a long way**

[Website](https://magic-db.ssssssss.org) · [Download](https://magic-db.ssssssss.org/download.html) · [Docs](https://magic-db.ssssssss.org/docs.html) · [Changelog](CHANGELOG.md)

</div>
