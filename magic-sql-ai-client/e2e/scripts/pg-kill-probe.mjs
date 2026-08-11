/**
 * PG Kill 语义探针：跑一条长查询，拿到 pid，调 kill-process，再轮询进程列表看那个
 * pid 到底有没有消失。用来把「UI 找不到那行」和「后端没真杀掉」两种失败区分开。
 * 用法：TEST_BASE_URL=http://127.0.0.1:18081 node e2e/scripts/pg-kill-probe.mjs <dsId>
 */
const BASE = `${process.env.TEST_BASE_URL || 'http://127.0.0.1:18081'}/api`
const dsId = process.argv[2]
if (!dsId) throw new Error('用法: node pg-kill-probe.mjs <dataSourceId>')

const post = async (path, body) => {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return r.json()
}
const procList = async () => {
  const r = await fetch(`${BASE}/monitoring/process-list?dataSourceId=${dsId}`)
  const j = await r.json()
  return j.data || []
}

const marker = `pgkill_${Date.now()}`
console.log(`marker=${marker}`)

const running = post('/sql/execute/select', {
  dataSourceId: Number(dsId),
  databaseName: process.env.PROBE_DB || 'postgres',
  sql: `SELECT pg_sleep(60) /* ${marker} */`,
  maxRows: 10,
}).catch(e => ({ success: false, message: String(e) }))

let target = null
for (let i = 0; i < 15 && !target; i++) {
  await new Promise(r => setTimeout(r, 1500))
  target = (await procList()).find(p => (p.info || '').includes(marker))
}
if (!target) throw new Error('长查询没出现在 process-list，探针无法继续')
console.log(`命中 pid=${target.id} state=${target.state} time=${target.time}`)

const killed = await fetch(`${BASE}/monitoring/kill-process?dataSourceId=${dsId}&processId=${target.id}`, {
  method: 'POST',
})
console.log('kill 响应:', JSON.stringify(await killed.json()))

for (let i = 1; i <= 10; i++) {
  await new Promise(r => setTimeout(r, 2000))
  const rows = await procList()
  const still = rows.find(p => String(p.id) === String(target.id))
  const byMarker = rows.find(p => (p.info || '').includes(marker))
  console.log(
    `  第 ${i} 次: ${rows.length} 行 | pid ${target.id} ${still ? `仍在 state=${still.state} info="${(still.info || '').slice(0, 60)}"` : '已消失'}` +
    ` | marker ${byMarker ? `仍在 pid=${byMarker.id}` : '已消失'}`,
  )
  if (!still && !byMarker) break
}

console.log('长查询返回:', JSON.stringify(await running).slice(0, 200))
