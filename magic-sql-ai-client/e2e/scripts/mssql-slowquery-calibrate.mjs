/**
 * 给 SQL Server 挑一条真正够慢的只读查询（E2E Kill 用例要它在进程列表里存活够久）。
 * 逐条实测耗时；SELECT TOP 1 COUNT_BIG(*) 的三表自交叉被优化器直接算掉了，秒回。
 *
 * 用法：API=http://127.0.0.1:18081/api npx tsx e2e/scripts/mssql-slowquery-calibrate.mjs
 */
import { getActiveDatabases } from '../config/databases.ts'

const API = process.env.API || 'http://127.0.0.1:18081/api'

const call = async (method, path, body) => {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}

// 两表自交叉（3368² ≈ 1130 万行）+ ORDER BY NEWID() 实测 4.6s。
// 用有界的第三表按倍数放大，找一个 30~60s 的档位。
const CANDIDATES = [
  `SELECT TOP 1 a.name /* cal4 */ FROM sys.all_objects a, sys.all_objects b, (SELECT TOP 4 name FROM sys.all_objects) c ORDER BY NEWID()`,
  `SELECT TOP 1 a.name /* cal8 */ FROM sys.all_objects a, sys.all_objects b, (SELECT TOP 8 name FROM sys.all_objects) c ORDER BY NEWID()`,
]

const db = getActiveDatabases().find(d => d.dbType === 'SQLServer')
if (!db) {
  console.log('SQLServer 无可用配置')
  process.exit(0)
}

const created = await call('POST', '/datasource', {
  name: `CALIB-SQLServer-${Date.now()}`,
  dbType: db.dbType, host: db.host, port: db.port,
  databaseName: db.databaseName, username: db.username, password: db.password,
  url: db.url, driverClass: db.driverClass, properties: db.properties,
})
const dsId = created.json?.data?.id
if (!dsId) {
  console.log('建数据源失败:', JSON.stringify(created.json).slice(0, 300))
  process.exit(1)
}
console.log(`数据源 id=${dsId}\n`)

try {
  // sys.all_objects 有多少行，决定自交叉的规模
  const cnt = await call('POST', '/sql/execute/select', {
    dataSourceId: dsId, databaseName: db.databaseName,
    sql: 'SELECT COUNT_BIG(*) AS c FROM sys.all_objects', limit: 1,
  })
  console.log('sys.all_objects 行数:', JSON.stringify(cnt.json?.data?.data))

  for (const sql of CANDIDATES) {
    const started = Date.now()
    const res = await call('POST', '/sql/execute/select', {
      dataSourceId: dsId, databaseName: db.databaseName, sql, limit: 1,
    })
    const elapsed = ((Date.now() - started) / 1000).toFixed(1)
    const ok = res.json?.data?.success
    const msg = ok ? 'ok' : String(res.json?.data?.message || res.json?.message).slice(0, 140)
    console.log(`${elapsed.padStart(6)}s  ${ok ? 'OK ' : 'ERR'}  ${msg}`)
    console.log(`         ${sql.slice(0, 150)}`)
  }
} finally {
  const del = await call('DELETE', `/datasource/${dsId}`)
  console.log(`\ncleanup: 删除数据源 ${dsId} -> ${del.json?.data}`)
}
