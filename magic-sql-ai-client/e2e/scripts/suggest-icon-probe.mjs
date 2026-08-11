/**
 * suggest 候选项 icon 探针。
 *
 * 为什么需要它：候选项的 icon 完全由 CompletionItemKind 经 monaco 内部 byKind 表决定，
 * 代码里看不出最终长啥样；而 codicon 的字形 CSS 是运行时由 standaloneThemeService 生成的，
 * 静态文件里也搜不到。所以只能把 suggest 面板真的渲染出来，再去读计算样式。
 *
 * 用法（需要 dev server 在 3000，或用 PROBE_BASE 指定）：
 *   node e2e/scripts/suggest-icon-probe.mjs
 *   node e2e/scripts/suggest-icon-probe.mjs --baseline   # 不注入项目覆盖样式，看 monaco 原生观感
 *
 * 输出：logs/suggest-icon-probe/*.png + 每行 icon 的 class / 字形码位 / 字体 / 颜色。
 */
import { chromium } from 'playwright'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const BASE = process.env.PROBE_BASE || 'http://localhost:3000'
const OUT = 'logs/suggest-icon-probe'
const baseline = process.argv.includes('--baseline')

// 直接读项目里那份覆盖样式喂给探针页，保证探到的就是线上效果，不是手抄的副本
const overrideCss = baseline
  ? ''
  : readFileSync(resolve('src/styles/monaco-suggest.css'), 'utf8')

const HTML = `<!doctype html>
<html><head><meta charset="utf-8"><style>
  html,body{margin:0;height:100%;background:#1e1e1e}
  #ed{position:absolute;inset:0}
  ${overrideCss}
</style></head>
<body><div id="ed"></div>
<script type="module">
import * as monaco from '/node_modules/monaco-editor/esm/vs/editor/editor.main.js'
// 必须是 editor.main.js：editor.api.js 不含 contributions，
// 既没有 suggest widget 也没有 editor.action.triggerSuggest 命令。
const K = monaco.languages.CompletionItemKind
monaco.languages.registerCompletionItemProvider('sql', {
  provideCompletionItems(model, position) {
    const range = {
      startLineNumber: position.lineNumber, endLineNumber: position.lineNumber,
      startColumn: 1, endColumn: position.column
    }
    const mk = (label, kind, detail, sortText) =>
      ({ label, kind, detail, range, insertText: label, sortText })
    return { suggestions: [
      mk('SELECT ... FROM ...', K.Snippet, '片段', '0'),
      mk('SHOW TABLES', K.Snippet, '片段', '1'),
      mk('🤖 AI: 生成 SQL', K.Snippet, 'AI 命令', '2'),
      mk('SELECT', K.Keyword, '关键字', '3'),
      mk('COUNT()', K.Function, '函数', '4'),
      mk('users', K.Struct, '表', '5'),
      mk('shop', K.Module, '数据库', '6'),
      mk('id', K.Field, '列 · users', '7'),
      mk('VARCHAR', K.TypeParameter, '数据类型', '8')
    ] }
  }
})
window.editor = monaco.editor.create(document.getElementById('ed'), {
  value: '', language: 'sql', theme: 'vs-dark', fontSize: 13,
  // 与 WorkbenchView.vue 生产配置保持一致
  suggest: { showKeywords: true, showSnippets: true, localityBonus: true },
  snippetSuggestions: 'inline',
  extraEditorClassName: ${baseline ? "''" : "'magic-sql-editor'"}
})
window.__ready = true
</script></body></html>`

mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 900, height: 420 } })
page.on('console', m => { if (m.type() === 'error') console.log('[page error]', m.text()) })

await page.route('**/probe.html', route =>
  route.fulfill({ status: 200, contentType: 'text/html', body: HTML }))
await page.goto(`${BASE}/probe.html`)
await page.waitForFunction(() => window.__ready)

await page.evaluate(() => {
  // 不能 click：.view-line 会截走 pointer 事件，click 必然超时
  window.editor.focus()
  window.editor.trigger('probe', 'editor.action.triggerSuggest', {})
})
await page.waitForSelector('.suggest-widget .monaco-list-row', { timeout: 10000 })

const rows = await page.$$eval('.suggest-widget .monaco-list-row', els => els.map(el => {
  const icon = el.querySelector('.suggest-icon')
  const cs = icon ? getComputedStyle(icon, ':before') : null
  const glyph = cs?.content?.replace(/"/g, '') ?? ''
  return {
    label: el.querySelector('.label-name')?.textContent?.trim() ?? '',
    detail: el.querySelector('.details-label')?.textContent?.trim() ?? '',
    iconClass: icon?.className ?? '(none)',
    codepoint: glyph ? 'U+' + glyph.codePointAt(0).toString(16) : '(none)',
    font: cs?.fontFamily ?? '',
    color: cs?.color ?? ''
  }
}))

// suggest 面板挂在哪：决定项目覆盖样式能不能用 .monaco-editor 作用域限定
const inEditor = await page.$eval('.suggest-widget',
  el => !!el.closest('.monaco-editor') && !!el.closest('.magic-sql-editor'))

const pad = (s, n) => String(s).padEnd(n)
console.log(`\nmode: ${baseline ? 'BASELINE (monaco 原生)' : 'WITH OVERRIDE'}`)
console.log(`suggest 面板在 .monaco-editor.magic-sql-editor 内: ${inEditor}\n`)
console.log(pad('label', 22), pad('detail', 12), pad('codepoint', 10), pad('color', 20), 'iconClass')
for (const r of rows) {
  console.log(pad(r.label, 22), pad(r.detail, 12), pad(r.codepoint, 10), pad(r.color, 20), r.iconClass)
  if (!/codicon/.test(r.iconClass) || r.codepoint === '(none)') console.log('   !! icon 缺失')
  if (r.font && !/codicon/.test(r.font)) console.log(`   !! 字体不是 codicon: ${r.font}`)
}

const suffix = baseline ? '-baseline' : ''
await page.locator('.suggest-widget').screenshot({ path: `${OUT}/suggest-widget${suffix}.png` })
await page.screenshot({ path: `${OUT}/full${suffix}.png` })
console.log(`\n截图: ${OUT}/suggest-widget${suffix}.png`)
await browser.close()
