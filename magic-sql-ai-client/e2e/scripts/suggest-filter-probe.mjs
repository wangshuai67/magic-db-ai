/**
 * 诊断脚本：用 monaco 自己的模糊打分函数，复现「输入 sele 却把 SHOW CREATE TABLE 匹上」。
 *
 * monaco 的 suggest 过滤是子序列匹配（isPatternInWord）：只要 pattern 的字母按顺序
 * 散落在 filterText 里就算命中，不要求连续、不要求在词首。所以片段的 filterText 越长、
 * 词越多，越容易被无关输入撞上。
 *
 * 用法：node e2e/scripts/suggest-filter-probe.mjs [pattern...]
 */
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const filtersUrl = pathToFileURL(
  resolve('node_modules/monaco-editor/esm/vs/base/common/filters.js')
).href
const { fuzzyScore, fuzzyScoreGracefulAggressive, isPatternInWord, FuzzyScoreOptions } =
  await import(filtersUrl)

// suggest.filterGraceful 决定用哪个打分函数（completionModel.js:84）。
// 顺手验一下关掉它能不能解决问题 —— 如果能，改一行就完事了。
const SCORERS = {
  'filterGraceful:true(默认)': fuzzyScoreGracefulAggressive,
  'filterGraceful:false': fuzzyScore,
}

const snippetsUrl = pathToFileURL(resolve('src/utils/workbench/sqlSnippets.ts')).href
// sqlSnippets.ts 引入了 monaco 本体，node 里跑不动，所以只解析出 label/filterText 文本
const { readFileSync } = await import('node:fs')
const src = readFileSync('src/utils/workbench/sqlSnippets.ts', 'utf8')
const defs = []
for (const m of src.matchAll(/label:\s*'([^']+)'(?:,\s*\n\s*filterText:\s*'([^']+)')?/g)) {
  defs.push({ label: m[1], filterText: m[2] ?? m[1] })
}

const patterns = process.argv.slice(2).length ? process.argv.slice(2) : ['sele', 'sel', 'show', 'crea']

/**
 * 与 sqlCompletion.ts 的 `matchesWordPrefix` 等价的实现。
 *
 * 本脚本跑在 node 里，而 sqlCompletion.ts 引入 monaco 本体，没法直接 import，
 * 所以这里手抄一份。真正的行为由 sql-completion.spec.ts 里针对 matchesWordPrefix
 * 的单测保证；这份副本只用来出「改前 / 改后」的噪音数对比。
 * 改动 matchesWordPrefix 时记得同步这里，否则对比数字会失真。
 */
const wordStartsWith = (word, typed) =>
  word.startsWith(typed) ||
  word.split(/[^a-z0-9]+/).some(p => p.length > 0 && p.startsWith(typed))

function matchesWordPrefix(filterText, typed) {
  const typedWords = typed.toLowerCase().split(/[ \t]+/).filter(Boolean)
  if (!typedWords.length) return true
  const words = filterText.toLowerCase().split(/[ \t]+/).filter(Boolean)
  if (typedWords.length > words.length) return false
  for (let start = 0; start <= words.length - typedWords.length; start++) {
    if (typedWords.every((t, i) => wordStartsWith(words[start + i], t))) return true
  }
  return false
}

/**
 * 噪音判定。单词输入就看有没有词以它开头；多词输入（"create table"）得逐词对齐着比，
 * 否则「有没有哪个词以整串 create table 开头」永远是 false，全部会被误记成噪音。
 * 定义与下面 matchesWordPrefix 一致 —— 所以「改后噪音 0」是这条规则的必然结果，
 * 有意义的是「改前有多少」和「改后还剩多少真候选」。
 */
const isNoise = (filterText, typed) => !matchesWordPrefix(filterText, typed)

console.log('=== filterGraceful 开关对比（噪音 = 没有任何词以输入开头却仍被匹上）===')
for (const pattern of patterns) {
  const low = pattern.toLowerCase()
  const row = [`"${pattern}"`.padEnd(10)]
  for (const [name, scorer] of Object.entries(SCORERS)) {
    const hits = defs.filter(d =>
      scorer(pattern, low, 0, d.filterText, d.filterText.toLowerCase(), 0, FuzzyScoreOptions.default)
    )
    row.push(`${name}: 命中${String(hits.length).padStart(3)} 噪音${String(hits.filter(d => isNoise(d.filterText, low)).length).padStart(3)}`)
  }
  console.log('  ' + row.join('   '))
}

console.log('\n=== 方案 B（provider 侧逐词前缀预过滤）效果 ===')
for (const pattern of patterns) {
  const low = pattern.toLowerCase()
  const before = defs.filter(d =>
    fuzzyScoreGracefulAggressive(pattern, low, 0, d.filterText, d.filterText.toLowerCase(), 0, FuzzyScoreOptions.default)
  )
  // 预过滤后剩下的，再过一遍 monaco 自己的过滤（它跑在我们返回的结果之上）
  const after = before.filter(d => matchesWordPrefix(d.filterText, pattern))
  const noiseOf = arr => arr.filter(d => isNoise(d.filterText, pattern)).length
  console.log(
    `  ${`"${pattern}"`.padEnd(16)}` +
    `改前: 命中${String(before.length).padStart(3)} 噪音${String(noiseOf(before)).padStart(3)}` +
    `   →   改后: 命中${String(after.length).padStart(3)} 噪音${String(noiseOf(after)).padStart(3)}`
  )
}

for (const pattern of patterns) {
  const low = pattern.toLowerCase()
  const hits = []
  for (const d of defs) {
    const wordLow = d.filterText.toLowerCase()
    const subseq = isPatternInWord(low, 0, low.length, wordLow, 0, wordLow.length)
    const score = fuzzyScoreGracefulAggressive(
      pattern, low, 0, d.filterText, wordLow, 0, FuzzyScoreOptions.default
    )
    if (score) hits.push({ ...d, score: score[0], subseq })
  }
  hits.sort((a, b) => b.score - a.score)
  console.log(`\n=== 输入 "${pattern}" → monaco 判定命中 ${hits.length} / ${defs.length} 个片段 ===`)
  for (const h of hits) {
    const prefixOk = h.filterText.toLowerCase().startsWith(low)
    const wordPrefixOk = matchesWordPrefix(h.filterText, pattern)
    const tag = prefixOk ? '整体前缀' : wordPrefixOk ? '某词前缀' : '★仅子序列(噪音)'
    console.log(`  score=${String(h.score).padStart(4)} ${tag.padEnd(16)} ${h.label}`)
    if (!wordPrefixOk) console.log(`${' '.repeat(25)}filterText="${h.filterText}"`)
  }
  const noise = hits.filter(h => isNoise(h.filterText, pattern)).length
  console.log(`  噪音（无任何词以 "${pattern}" 开头）: ${noise} 个`)
}
