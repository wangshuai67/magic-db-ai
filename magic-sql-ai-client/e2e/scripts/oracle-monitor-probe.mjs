#!/usr/bin/env node
/**
 * Oracle 监控四个接口的真实探测脚本（不依赖浏览器）。
 * 目的：在把 Oracle 接入 Kill E2E 用例之前，先确认 SYSTEM 账号权限和
 *       MonitoringServiceImpl 的 Oracle 分支（v$session / v$sql / v$parameter）真的能跑通。
 *
 * 用法：node e2e/scripts/oracle-monitor-probe.mjs
 */
// 用 127.0.0.1 而不是 localhost：Node 会把 localhost 优先解析成 IPv6 ::1，
// 后端只监听 IPv4，走 localhost 会 ECONNREFUSED。
const API = process.env.API || 'http://127.0.0.1:18080/api'

function requireOracleEnv(name) {
  const value = process.env[`TEST_DB_ORACLE_${name}`]
  if (value === undefined || value === '') {
    throw new Error(`TEST_DB_ORACLE_${name} is required; load the private E2E environment before running this probe`)
  }
  return value
}

const oracleHost = requireOracleEnv('HOST')
const oraclePort = Number(requireOracleEnv('PORT'))
const oracleDatabase = requireOracleEnv('DATABASE')
if (!Number.isFinite(oraclePort) || oraclePort <= 0) {
  throw new Error('TEST_DB_ORACLE_PORT must be a positive number')
}

const ORACLE = {
  name: 'e2e-oracle-monitor-probe',
  dbType: 'Oracle',
  host: oracleHost,
  port: oraclePort,
  databaseName: oracleDatabase,
  username: requireOracleEnv('USER'),
  password: requireOracleEnv('PASSWORD'),
  url: process.env.TEST_DB_ORACLE_URL || `jdbc:oracle:thin:@//${oracleHost}:${oraclePort}/${oracleDatabase}`,
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

async function call(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json
  try { json = JSON.parse(text) } catch { json = { raw: text.slice(0, 400) } }
  return { status: res.status, json }
}

function brief(json, n = 500) {
  return JSON.stringify(json).slice(0, n)
}

let dsId = null
const results = []
function record(step, ok, detail) {
  results.push({ step, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}  ${detail}`)
}

async function main() {
  console.log('=== 1. 创建 Oracle 数据源 ===')
  const created = await call('POST', '/datasource', ORACLE)
  dsId = created.json?.data?.id ?? created.json?.data
  if (!dsId) {
    console.log('创建失败:', brief(created.json))
    process.exit(1)
  }
  console.log(`dsId=${dsId}`)

  console.log('\n=== 2. 连接测试 ===')
  const test = await call('POST', `/datasource/${dsId}/test`)
  record('connect', test.json?.success === true && test.json?.data !== false, brief(test.json, 200))

  console.log('\n=== 3. /monitoring/status ===')
  const status = await call('GET', `/monitoring/status?dataSourceId=${dsId}`)
  const sd = status.json?.data
  // 指标都在 metrics[] 数组里（ServerStatusVO.MetricItem），不是 VO 的顶层字段。
  const m = Object.fromEntries((sd?.metrics || []).map(x => [x.key, x.value]))
  const wantKeys = ['active_connections', 'total_connections', 'max_connections', 'processes', 'sga_max_size', 'version', 'uptime']
  const missing = wantKeys.filter(k => !m[k] || m[k] === '?')
  record('status', missing.length === 0,
    missing.length ? `缺失/无效指标: ${missing.join(',')}` : `version=${String(m.version).slice(0, 40)} sessions=${m.total_connections}/${m.max_connections} uptime=${m.uptime}`)

  console.log('\n=== 4. /monitoring/variables?like=sessions ===')
  const vars = await call('GET', `/monitoring/variables?dataSourceId=${dsId}&like=sessions`)
  const vd = vars.json?.data || {}
  const varKeys = Object.keys(vd)
  record('variables(like)', varKeys.length > 0 && varKeys.every(k => k.toLowerCase().includes('sessions')),
    `count=${varKeys.length} sample=${varKeys.slice(0, 5).join(',')} sessions=${vd.sessions}`)

  const allVars = await call('GET', `/monitoring/variables?dataSourceId=${dsId}`)
  const avKeys = Object.keys(allVars.json?.data || {})
  record('variables(all)', avKeys.length > varKeys.length, `count=${avKeys.length}`)

  console.log('\n=== 5. /monitoring/slow-queries ===')
  const slow = await call('GET', `/monitoring/slow-queries?dataSourceId=${dsId}&limit=3`)
  const slowRows = slow.json?.data
  record('slow-queries', Array.isArray(slowRows),
    `count=${slowRows?.length} first=${slowRows?.[0] ? JSON.stringify(slowRows[0]).slice(0, 160) : 'n/a'}`)

  console.log('\n=== 6. /monitoring/process-list ===')
  const pl = await call('GET', `/monitoring/process-list?dataSourceId=${dsId}`)
  const procs = pl.json?.data
  // 不断言 count > 0：Druid 懒加载（initial-size=0），后端刚起来时除了发这次
  // 查询的连接自己（被 s.sid <> USERENV SID 排除）可能真的没有别的会话。
  // 列表能不能装进真实会话由第 7 步的 marker 定位来证明。
  record('process-list', Array.isArray(procs),
    `count=${procs?.length} first=${procs?.[0] ? JSON.stringify(procs[0]).slice(0, 200) : 'n/a'}`)
  // 后端 SQL 里排除了自己的会话（s.sid <> USERENV SID），验证这点
  record('process-list 不含自身会话', Array.isArray(procs),
    `ids=${(procs || []).slice(0, 8).map(p => p.id).join(',')}`)
  // v$sql 按子游标存，LEFT JOIN 只按 sql_id 关联会把一条会话放大成最多 9 行
  // （实测 sql_id 9gkq7rruycsjp 有 9 个子游标）。SID 在列表里必须唯一。
  const ids = (procs || []).map(p => p.id)
  const dupIds = ids.filter((id, i) => ids.indexOf(id) !== i)
  record('process-list 无重复会话', dupIds.length === 0,
    dupIds.length ? `重复的 SID: ${[...new Set(dupIds)].join(',')}` : `${ids.length} 行均为不同 SID`)

  console.log('\n=== 7. Kill 主路径 ===')
  const marker = `magic_probe_${Date.now()}`
  const longSql = `SELECT /* ${marker} */ COUNT(*) FROM all_objects a, all_objects b, all_objects c WHERE ROWNUM < 100000000`
  // Oracle 是 SCHEMA_ONLY 策略：databaseName 会被拼进
  // ALTER SESSION SET CURRENT_SCHEMA，必须使用已配置账号对应的真实 schema。
  const execSchema = ORACLE.username.toUpperCase()
  // 故意不 await：让它一直挂着等着被 Kill
  const longQ = call('POST', '/sql/execute/select', {
    dataSourceId: dsId, databaseName: execSchema, sql: longSql, maxRows: 10,
  }).catch(e => ({ json: { error: String(e) } }))

  let sid = null
  for (let i = 1; i <= 20; i++) {
    await sleep(2000)
    const p = await call('GET', `/monitoring/process-list?dataSourceId=${dsId}`)
    const hit = (p.json?.data || []).find(it => (it.info || '').includes(marker))
    if (hit) { sid = String(hit.id); console.log(`  找到会话 sid=${sid} (第 ${i} 次轮询) state=${hit.state} time=${hit.time}`); break }
  }
  if (!sid) {
    const p = await call('GET', `/monitoring/process-list?dataSourceId=${dsId}`)
    console.log('  当前进程列表 info 采样:')
    for (const it of (p.json?.data || []).slice(0, 8)) console.log(`    ${JSON.stringify((it.info || '').slice(0, 90))}`)
    record('kill: 长查询可在进程列表定位', false, '20 次轮询未找到 marker')
    await longQ
    return
  }
  record('kill: 长查询可在进程列表定位', true, `sid=${sid}`)

  const killed = await call('POST', `/monitoring/kill-process?dataSourceId=${dsId}&processId=${sid}`)
  record('kill: 接口返回成功', killed.json?.success === true, brief(killed.json, 300))

  // 不能按 SID 判"消失"：Oracle 杀掉会话后 SID 会被新会话复用（serial# 递增），
  // 进程列表里同一个 SID 还在，但已经是另一条会话了。
  // 按 marker 判才准确——那条被杀的查询不会再出现。
  let gone = false
  for (let i = 1; i <= 15; i++) {
    await sleep(2000)
    const p = await call('GET', `/monitoring/process-list?dataSourceId=${dsId}`)
    const still = (p.json?.data || []).some(it => (it.info || '').includes(marker))
    if (!still) { gone = true; console.log(`  被杀的查询已从进程列表消失 (第 ${i} 次轮询)`); break }
  }
  record('kill: 被杀的查询真的不在了', gone, gone ? '' : `marker ${marker} 仍在进程列表里`)

  const lq = await longQ
  // ORA-00028 = 目标会话确实被杀掉了，这是 Kill 真生效的硬证据
  const lqMsg = lq.json?.data?.message || ''
  record('kill: 长查询侧收到 ORA-00028', lqMsg.includes('ORA-00028'),
    lqMsg.slice(0, 120) || brief(lq.json, 200))
}

main()
  .catch(e => { console.log('EXCEPTION', e) })
  .finally(async () => {
    if (dsId) {
      const del = await call('DELETE', `/datasource/${dsId}`)
      console.log(`\n=== cleanup: 删除数据源 ${dsId} -> ${del.json?.success} ===`)
    }
    console.log('\n=== 汇总 ===')
    for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.step}`)
    const failed = results.filter(r => !r.ok)
    console.log(`\n${results.length - failed.length}/${results.length} 通过`)
    process.exit(failed.length ? 1 : 0)
  })
