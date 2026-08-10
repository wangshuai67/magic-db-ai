#!/usr/bin/env node
/**
 * 后端 API 冒烟验证（Node 版）。
 *
 * 存在的原因：本机 Python 3.11 装机的 Lib/ 标准库被删，`python -m tests.run_all`
 * 起不来（ModuleNotFoundError: encodings）。这个脚本用 Node 直连 18080，
 * 覆盖 tests/ 里各模块的主要只读端点，作为 Python 回归不可用时的替代验证。
 * 它不替代 tests/run_all.py —— 不做写操作，不生成 bug_report。
 *
 * 用法：node scripts/api-smoke.mjs [--base http://127.0.0.1:18080]
 * 注意用 127.0.0.1 而不是 localhost：后端只绑 127.0.0.1，Node 18+ 会先试 ::1。
 */

const argv = process.argv.slice(2)
const baseIdx = argv.indexOf('--base')
const BASE = baseIdx >= 0 ? argv[baseIdx + 1] : 'http://127.0.0.1:18080'
const TIMEOUT = 30_000

let pass = 0
let fail = 0
let skip = 0
const failures = []

async function call(method, path, body) {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), TIMEOUT)
  try {
    const res = await fetch(BASE + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ac.signal,
    })
    const text = await res.text()
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      /* 非 JSON 响应（如文件下载），保留原文 */
    }
    return { status: res.status, json, text, headers: res.headers }
  } finally {
    clearTimeout(timer)
  }
}

/** 断言一个 Result<T> 响应：HTTP 200 且 code=200。check 可再校验 data。 */
async function check(name, method, path, opts = {}) {
  const { body, data: dataCheck, allowCodes = [200] } = opts
  try {
    const r = await call(method, path, body)
    if (r.status !== 200) throw new Error(`HTTP ${r.status} ${r.text.slice(0, 200)}`)
    if (!r.json) throw new Error(`响应不是 JSON: ${r.text.slice(0, 200)}`)
    if (!allowCodes.includes(r.json.code)) {
      throw new Error(`code=${r.json.code} message=${r.json.message}`)
    }
    for (const key of ['code', 'message', 'timestamp']) {
      if (!(key in r.json)) throw new Error(`Result 缺字段 ${key}`)
    }
    if (dataCheck) {
      const msg = dataCheck(r.json.data, r.json)
      if (msg) throw new Error(msg)
    }
    pass++
    console.log(`  [ OK ] ${name}`)
    return r.json.data
  } catch (e) {
    fail++
    failures.push(`${name} :: ${e.message}`)
    console.log(`  [FAIL] ${name} -> ${e.message}`)
    return null
  }
}

function skipped(name, why) {
  skip++
  console.log(`  [SKIP] ${name} (${why})`)
}

function section(title) {
  console.log(`\n== ${title} ==`)
}

const nonEmptyArray = (d) => (Array.isArray(d) && d.length > 0 ? null : `期望非空数组，实际 ${JSON.stringify(d)?.slice(0, 120)}`)
const isArray = (d) => (Array.isArray(d) ? null : `期望数组，实际 ${typeof d}`)

async function main() {
  console.log(`API 冒烟验证 base=${BASE}`)

  section('01 连接管理')
  const dsList = await check('数据源列表 GET /api/datasource/list', 'GET', '/api/datasource/list', {
    data: isArray,
  })
  const dsArr = Array.isArray(dsList) ? dsList : []
  console.log(`       数据源 ${dsArr.length} 个: ${dsArr.map((d) => `${d.id}/${d.dbType}`).join(', ') || '(无)'}`)

  // 挑一个可连通的数据源做后续元数据/SQL 验证
  let target = null
  for (const ds of dsArr) {
    const r = await call('POST', `/api/datasource/${ds.id}/test`)
    if (r.status === 200 && r.json?.code === 200 && r.json.data !== false) {
      target = ds
      pass++
      console.log(`  [ OK ] 连通性测试 ds=${ds.id} (${ds.dbType})`)
      break
    }
  }
  if (!target) skipped('连通性测试', '没有可连通的数据源')

  section('02 SQL 工作台')
  if (target) {
    const dialectSelect =
      target.dbType === 'oracle' ? 'SELECT 1 AS n FROM dual' : 'SELECT 1 AS n'
    await check('执行 SELECT POST /api/sql/execute/select', 'POST', '/api/sql/execute/select', {
      body: { dataSourceId: target.id, sql: dialectSelect, limit: 10 },
      data: (d) => (d && (d.rows || d.data || d.columns) ? null : `无结果集字段: ${JSON.stringify(d)?.slice(0, 200)}`),
    })
    await check('执行历史 GET /api/sql/history', 'GET', `/api/sql/history?pageNum=1&pageSize=5`, {
      data: (d) => (d ? null : '无返回'),
    })
    await check('历史搜索 GET /api/sql/history/search', 'GET', '/api/sql/history/search?pageNum=1&pageSize=5', {
      data: (d) => (d ? null : '无返回'),
    })
  } else {
    skipped('SQL 执行 / 历史', '无可用数据源')
  }

  section('03 元数据')
  if (target) {
    const dbs = await check('数据库列表 GET /api/metadata/databases', 'GET', `/api/metadata/databases?dataSourceId=${target.id}`, {
      data: isArray,
    })
    await check('连接策略 GET /api/metadata/strategy', 'GET', `/api/metadata/strategy?dataSourceId=${target.id}`)
    const dbName = Array.isArray(dbs) && dbs.length ? (dbs[0].name ?? dbs[0]) : target.databaseName
    if (dbName) {
      // 参数名是 databaseName / tableName（不是 database / table）——
      // 写错时 databaseName 是 required=false，SQLite 下会被静默忽略照样返回 200，
      // 只有 tableName 缺失才报 400。别拿「通过了」当成参数名对了。
      const db = encodeURIComponent(dbName)
      const tables = await check(
        '表列表 GET /api/metadata/tables',
        'GET',
        `/api/metadata/tables?dataSourceId=${target.id}&databaseName=${db}`,
        { data: isArray },
      )
      await check(
        '视图列表 GET /api/metadata/views',
        'GET',
        `/api/metadata/views?dataSourceId=${target.id}&databaseName=${db}`,
        { data: isArray },
      )
      await check(
        'SchemaHint GET /api/metadata/schema-hint',
        'GET',
        `/api/metadata/schema-hint?dataSourceId=${target.id}&databaseName=${db}`,
        { data: (d) => (d ? null : '无返回') },
      )
      const tName = Array.isArray(tables) && tables.length ? (tables[0].name ?? tables[0].tableName ?? tables[0]) : null
      if (tName) {
        const tbl = encodeURIComponent(tName)
        await check(
          '表详情 GET /api/metadata/table-detail',
          'GET',
          `/api/metadata/table-detail?dataSourceId=${target.id}&databaseName=${db}&tableName=${tbl}`,
          { data: (d) => (d && (d.columns || d.foreignKeys) ? null : '无 columns/foreignKeys') },
        )
        await check(
          '单表 DDL GET /api/metadata/ddl/table',
          'GET',
          `/api/metadata/ddl/table?dataSourceId=${target.id}&databaseName=${db}&tableName=${tbl}`,
          { data: (d) => (typeof d === 'string' && d.length > 0 ? null : 'DDL 为空') },
        )
      } else {
        skipped('表详情 / DDL', '库内无表')
      }
    } else {
      skipped('表/视图/SchemaHint', '拿不到库名')
    }
    await check('清缓存 POST /api/metadata/cache/evict', 'POST', `/api/metadata/cache/evict?dataSourceId=${target.id}`)
  } else {
    skipped('元数据全组', '无可用数据源')
  }

  section('04 AI')
  await check('AI 提供商 GET /api/ai/providers', 'GET', '/api/ai/providers', { data: (d) => (d ? null : '无返回') })
  await check('AI 统计 GET /api/ai/metrics', 'GET', '/api/ai/metrics', { data: (d) => (d ? null : '无返回') })

  section('08 SQL 片段')
  await check('片段列表 GET /api/snippets', 'GET', '/api/snippets', { data: isArray })
  await check('片段分类 GET /api/snippets/categories', 'GET', '/api/snippets/categories', { data: isArray })

  section('07 备份')
  await check('备份列表 GET /api/backup/list', 'GET', '/api/backup/list', { data: (d) => (d ? null : '无返回') })

  section('09 配置档案')
  await check('同步 Profile GET /api/profile/sync', 'GET', '/api/profile/sync', { data: isArray })
  await check('传输 Profile GET /api/profile/transfer', 'GET', '/api/profile/transfer', { data: isArray })

  section('10 工具使用记录')
  await check('记录列表 GET /api/tool-records', 'GET', '/api/tool-records?pageNum=1&pageSize=5', {
    data: (d) => (d ? null : '无返回'),
  })

  section('11 设置')
  const safety = await check('SQL 安全设置 GET /api/settings/sql-safety', 'GET', '/api/settings/sql-safety', {
    data: (d) => (d && 'guardEnabled' in d ? null : `缺 guardEnabled: ${JSON.stringify(d)}`),
  })
  if (safety) console.log(`       guardEnabled=${safety.guardEnabled} readOnlyDefault=${safety.readOnlyDefault}`)

  section('异常处理契约')
  // 缺必填参数应返回 Result 而不是裸 500/HTML —— GlobalExceptionHandler 的回归点
  await check('缺参返回 Result（非 500 HTML）', 'GET', '/api/metadata/tables', {
    allowCodes: [400, 500],
    data: (_d, j) => (typeof j.message === 'string' && j.message.length > 0 ? null : 'message 为空'),
  })

  console.log(`\n---- 汇总 ----`)
  console.log(`通过 ${pass} / 失败 ${fail} / 跳过 ${skip}`)
  if (failures.length) {
    console.log('\n失败明细:')
    failures.forEach((f) => console.log(`  - ${f}`))
  }
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error('冒烟脚本自身异常:', e)
  process.exit(2)
})
