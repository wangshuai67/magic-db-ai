/**
 * 实时探针：在真 monaco + 真 provider 上验证「逐词前缀预过滤 + incomplete」的最终观感。
 *
 * 为什么不能只靠单测：单测直接调 provideCompletionItems，看到的是我们返回的集合；
 * 而用户看到的是 monaco 在此之上再过滤 + 排序后的结果。尤其 `incomplete: true` 的
 * 重查询时机（suggestModel 的 TriggerForIncompleteCompletions 分支）和退格路径，
 * 只有真的敲键盘才能验。
 *
 * 探针页通过 vite dev server 直接 import 项目里的 sqlCompletion.ts，
 * 所以测的就是线上那份代码，不是手抄副本。
 *
 * 用法（需要 dev server 在 3000，或用 PROBE_BASE 指定）：
 *   node e2e/scripts/suggest-live-filter-probe.mjs
 *   node e2e/scripts/suggest-live-filter-probe.mjs sele ins "create table"
 */
import { chromium } from 'playwright'

const BASE = process.env.PROBE_BASE || 'http://localhost:3000'
const patterns = process.argv.slice(2).length ? process.argv.slice(2) : ['sele', 'ins', 'crea']

// 页面逻辑放在 suggest-live-filter-entry.ts，由 vite 转译后加载 —— 详见该文件头部注释，
// 内联 script 会拿到与 sqlCompletion.ts 不同的 monaco 实例，provider 根本不会被调用。
const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><style>
  html,body{margin:0;height:100%;background:#1e1e1e}
  #ed{position:absolute;inset:0}
</style></head>
<body><div id="ed"></div>
<script type="module" src="/e2e/scripts/suggest-live-filter-entry.ts"></script>
</body></html>`

/** 读 suggest 面板当前渲染出的每一行。 */
const readRows = () => {
  const rows = [...document.querySelectorAll('.suggest-widget .monaco-list-row')]
  return rows.map(r => ({
    label: r.querySelector('.label-name')?.textContent?.trim() ?? '',
    detail: r.querySelector('.details-label')?.textContent?.trim() ?? '',
  }))
}

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1100, height: 700 } })
page.on('pageerror', e => console.error('  [page error]', e.message))
await page.route('**/probe.html', route =>
  route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: HTML })
)
await page.goto(`${BASE}/probe.html`)
await page.waitForFunction('window.ready === true', { timeout: 30000 })

/** 逐字符敲入，模拟真实输入（每键都会走 incomplete 重查询）。 */
async function typeAndRead(text) {
  await page.evaluate(() => {
    window.editor.setValue('')
    window.editor.focus()
  })
  await page.keyboard.type(text, { delay: 60 })
  await page.waitForTimeout(300)
  // 逐字符输入不一定自动弹面板（quickSuggestions 时机 + 无焦点时不弹），显式触发一次兜底
  const opened = await page.evaluate(() => !!document.querySelector('.suggest-widget.visible'))
  if (!opened) {
    await page.evaluate(() => window.editor.trigger('probe', 'editor.action.triggerSuggest', {}))
  }
  await page.waitForTimeout(500)
  const typed = await page.evaluate(() => window.editor.getValue())
  if (typed !== text) console.error(`  [警告] 编辑器内容 "${typed}" != 期望 "${text}"`)
  return page.evaluate(readRows)
}

const isNoise = (label, typed) => {
  const words = label.toLowerCase().split(/[ \t]+/).filter(Boolean)
  const tw = typed.toLowerCase().split(/[ \t]+/).filter(Boolean)
  if (!tw.length) return false
  const startsWith = (w, t) =>
    w.startsWith(t) || w.split(/[^a-z0-9]+/).some(p => p && p.startsWith(t))
  for (let s = 0; s <= words.length - tw.length; s++) {
    if (tw.every((t, i) => startsWith(words[s + i], t))) return false
  }
  return true
}

for (const pattern of patterns) {
  const rows = await typeAndRead(pattern)
  const snippets = rows.filter(r => r.detail && !/关键字|函数|数据类型|^表$|数据库|^列/.test(r.detail))
  console.log(`\n=== 真实渲染：输入 "${pattern}" → 面板 ${rows.length} 行（片段 ${snippets.length}）===`)
  for (const r of rows.slice(0, 14)) {
    const noise = isNoise(r.label, pattern) ? ' ★噪音' : ''
    console.log(`  ${r.label.padEnd(42)} ${r.detail}${noise}`)
  }
  if (rows.length > 14) console.log(`  … 其余 ${rows.length - 14} 行`)
  const noisy = rows.filter(r => isNoise(r.label, pattern))
  console.log(`  片段类噪音: ${snippets.filter(r => isNoise(r.label, pattern)).length} 个` +
    `（含关键字/表/列等原生匹配项共 ${noisy.length} 个非逐词前缀行）`)
}

// 退格路径：incomplete 的已知风险点。monaco 在光标左移时走的是整体 retrigger
// （suggestModel.js:560），不是 incomplete 重查询，所以候选集应该回宽而不是卡窄。
console.log('\n=== 退格行为（incomplete 的风险点，必须实测）===')
await page.evaluate(() => { window.editor.setValue(''); window.editor.focus() })
await page.keyboard.type('select', { delay: 60 })
await page.waitForTimeout(400)
const before = (await page.evaluate(readRows)).length
for (const _ of [1, 2, 3]) await page.keyboard.press('Backspace')
await page.waitForTimeout(500)
const afterRows = await page.evaluate(readRows)
console.log(`  "select"(${before} 行) → 退 3 格到 "sel"(${afterRows.length} 行)`)
console.log(`  退格后仍含 SELECT 系片段: ${afterRows.some(r => r.label.startsWith('SELECT'))}`)
console.log(`  退格后噪音: ${afterRows.filter(r => isNoise(r.label, 'sel')).length} 个`)

await browser.close()
