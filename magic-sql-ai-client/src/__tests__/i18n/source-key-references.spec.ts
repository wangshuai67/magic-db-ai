/**
 * 源码里引用的词条 key 必须真实存在。
 *
 * `translateOr(key, fallback)` 设计上是「缺词条就回落到兜底文案」，这个容错让拼错
 * key 完全静默：中文环境下界面正常（兜底就是中文），只有切到英文才会看到某几行
 * 还是中文，而那时已经很难定位是哪个 key 写错了。
 *
 * 这一类错误在改 MainLayout 时实际发生过 6 次：凭印象写了 `userSignout`、
 * `dialogAccount`、`fullscreenExit` 之类的 key，而词条里其实叫 `userSignOut`、
 * `accountTitle`、`exitFullscreen`。类型系统挡不住（key 是 string），
 * 结构对齐测试也挡不住（zh / en 两边都不存在这个 key，集合仍然相等）。
 *
 * 所以这里反向扫一遍源码：把所有字面量 key 抽出来，逐个在两个语言包里 resolve。
 * 只覆盖字面量调用；`translateOr(tool.nameKey || '', ...)` 这种动态 key 由
 * locale-parity.spec.ts 从 catalog 侧保证。
 */
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
// 关键：校验 localeMessages（合并 parts 之后的结果），而不是 locales/zh-CN 原文件。
// 校验原文件会漏掉「parts 写好了但没被 index.ts 合并」这一整类问题。
import { localeMessages } from '../../i18n'

const zhCN = localeMessages['zh-CN']
const enUS = localeMessages['en-US']

type Dict = Record<string, unknown>

const SRC_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

/** 递归收集 src 下的 .ts / .vue，跳过测试自身。 */
function collectSources(dir: string): string[] {
  return readdirSync(dir).flatMap(entry => {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      return entry === '__tests__' || entry === 'node_modules' ? [] : collectSources(full)
    }
    if (!/\.(ts|vue)$/.test(entry) || /\.(test|spec)\.ts$/.test(entry)) return []
    return [full]
  })
}

/** 按 `a.b.c` 取值。 */
function lookup(dict: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, part) => {
    if (!acc || typeof acc !== 'object') return undefined
    return (acc as Dict)[part]
  }, dict)
}

interface Reference {
  key: string
  file: string
}

/** 同时抽 key 和兜底字面量，用于逐字一致校验。只匹配两个参数都是单引号字面量的调用。 */
const LITERAL_PAIR_PATTERN =
  /translateOr(?:With)?\(\s*'([A-Za-z0-9_.]+)'\s*,\s*'((?:[^'\\]|\\.)*)'/g

/** 还原源码字面量里的转义：`\'`、`\\` 和 `\uXXXX`（有的文件里中文是以 \u 形式落盘的）。 */
function decodeLiteral(raw: string): string {
  return raw
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\')
}

/** 抽出 translateOr / translateOrWith 的字面量 key。 */
function extractReferences(files: string[]): Reference[] {
  const pattern = /translateOr(?:With)?\(\s*'([A-Za-z0-9_.]+)'/g
  return files.flatMap(file => {
    const text = readFileSync(file, 'utf8')
    const relative = file.slice(SRC_ROOT.length + 1).replace(/\\/g, '/')
    return [...text.matchAll(pattern)].map(match => ({ key: match[1], file: relative }))
  })
}

/**
 * 已知悬空前缀：源码里写了 `translateOr` 引用、但词条还没进 `messages` 的域。
 * 悬空的表现是运行时两种语言都回落中文兜底 —— i18n 等于没生效，且不报错。
 *
 * **当前为空，请保持为空。** 曾经登记过 sqlHistory / toolMarket / workbenchOutput /
 * aiPanel / driverCenter / settings.mcp / common 三个 key，均已在
 * `locales/parts/*` 补齐并由 `i18n/index.ts` 的 `mergeMessages` 合并进来。
 *
 * 只在「引用先落地、词条随后补」这种确实需要分两步走的情况下临时加一项，
 * 并在补齐后立刻删掉——`未清理的登记项` 用例会盯着这件事。
 */
const KNOWN_DANGLING_PREFIXES: string[] = []

const domainOf = (key: string) => key.split('.')[0]

const isKnownDangling = (key: string) =>
  KNOWN_DANGLING_PREFIXES.some(prefix => key === prefix || key.startsWith(`${prefix}.`))

describe('源码引用的词条 key', () => {
  const references = extractReferences(collectSources(SRC_ROOT))
  const live = references.filter(ref => !isKnownDangling(ref.key))

  it('确实扫到了引用（防止 glob 写错导致空跑假绿）', () => {
    expect(references.length).toBeGreaterThan(30)
    // MainLayout 是引用最密集的文件，扫不到它说明收集逻辑坏了。
    expect(references.some(ref => ref.file === 'layouts/MainLayout.vue')).toBe(true)
  })

  it('每个 key 在 zh-CN 和 en-US 里都能 resolve 成非空字符串', () => {
    const problems: string[] = []
    for (const { key, file } of live) {
      const zhValue = lookup(zhCN, key)
      const enValue = lookup(enUS, key)
      if (typeof zhValue !== 'string' || !zhValue) problems.push(`zh-CN 缺 ${key}（${file}）`)
      if (typeof enValue !== 'string' || !enValue) problems.push(`en-US 缺 ${key}（${file}）`)
    }
    expect([...new Set(problems)]).toEqual([])
  })

  it('没有名单外的新悬空域（新页面接 i18n 时忘记加词条会红在这里）', () => {
    const unknown = new Set<string>()
    for (const { key } of live) {
      if (typeof lookup(zhCN, key) !== 'string') unknown.add(domainOf(key))
    }
    expect([...unknown]).toEqual([])
  })

  it('SQL 工作台执行与 AI 生成按钮具备中英文文案', () => {
    expect(lookup(zhCN, 'workbench.runCurrentBtn')).toBe('运行')
    expect(lookup(enUS, 'workbench.runCurrentBtn')).toBe('Run')
    expect(lookup(zhCN, 'workbench.runAllBtn')).toBe('运行全部')
    expect(lookup(enUS, 'workbench.runAllBtn')).toBe('Run All')
    expect(lookup(zhCN, 'workbench.aiGenerateTitle')).toBe('AI 生成 SQL')
    expect(lookup(enUS, 'workbench.aiGenerateTitle')).toBe('AI Generate SQL')
    expect(lookup(zhCN, 'workbench.aiExplainSql')).toBe('AI 解释 SQL')
    expect(lookup(enUS, 'workbench.aiExplainSql')).toBe('AI Explain SQL')
    expect(lookup(zhCN, 'workbench.aiOptimizeSql')).toBe('AI 优化 SQL')
    expect(lookup(enUS, 'workbench.aiOptimizeSql')).toBe('AI Optimize SQL')
    expect(lookup(zhCN, 'workbench.aiRewriteSql')).toBe('AI 改写 SQL')
    expect(lookup(enUS, 'workbench.aiRewriteSql')).toBe('AI Rewrite SQL')
    expect(lookup(zhCN, 'miscViews.startAssessment')).toBe('开始评估')
    expect(lookup(enUS, 'miscViews.startAssessment')).toBe('Start Assessment')
  })

  it('locales/parts 的词条确实被合并进 messages（去掉 index.ts 的合并会红）', () => {
    // 这些域只存在于 parts 文件里，能 resolve 就说明对应的 part 被合并进来了。
    // 每个 part 挑一个 key 钉住，漏 import 某一个 part 时能直接看出是哪个。
    const partProbes = [
      'miscViews.tabCompare',
      'askData.pageTitle',
      'sqlHistory.pageTitle',
      'toolMarket.launcherTitle',
      'workbenchOutput.dataTabLoading',
      'aiPanel.queryResult',
      'driverCenter.title',
      'dataSync.title',
      'dataCompare.title',
      'dataTransfer.transferTitle',
      'bigDataExport.title',
      'dataImport.title',
      'dataToolsShared.toolNames.dataSync',
    ]
    for (const key of partProbes) {
      expect(typeof lookup(zhCN, key), `zh-CN 缺 ${key}`).toBe('string')
      expect(typeof lookup(enUS, key), `en-US 缺 ${key}`).toBe('string')
    }
    // 合并不能把 base 已有的域挤掉。
    expect(typeof lookup(zhCN, 'nav.workspace')).toBe('string')
    expect(typeof lookup(zhCN, 'layout.accountTitle')).toBe('string')
  })

  it('往已有域里补子树的 part 用深合并，不整域覆盖', () => {
    // parts/mcpSettings.* 往已存在的 settings / common 域里塞子树。
    // 浅展开（`{ ...base, ...part }`）会把 base 里 settings 下十几个子域一起抹掉，
    // 且不报任何错，只表现为「设置页某一片突然回落中文」。这里两边都钉住。
    for (const messages of [zhCN, enUS]) {
      expect(typeof lookup(messages, 'settings.mcp.title')).toBe('string')
      expect(typeof lookup(messages, 'common.accountLabel')).toBe('string')
      // base 侧的同域邻居必须还在。
      expect(typeof lookup(messages, 'settings.query.countTotal')).toBe('string')
      expect(typeof lookup(messages, 'settings.about.title')).toBe('string')
      expect(typeof lookup(messages, 'common.cancel')).toBe('string')
    }
  })

  it('未清理的登记项（词条补齐后要把前缀从 KNOWN_DANGLING_PREFIXES 删掉）', () => {
    const stale: string[] = []
    for (const prefix of KNOWN_DANGLING_PREFIXES) {
      const matched = references.filter(
        ref => ref.key === prefix || ref.key.startsWith(`${prefix}.`)
      )
      if (!matched.length) {
        stale.push(`${prefix}（已无引用，可删）`)
        continue
      }
      if (matched.every(ref => typeof lookup(zhCN, ref.key) === 'string')) {
        stale.push(`${prefix}（词条已补齐，可删）`)
      }
    }
    expect(stale).toEqual([])
  })

  it('zh-CN 取值与源码兜底字面量逐字一致', () => {
    // e2e 大量按中文原文定位元素（`hasText: '在线'`、`[aria-label="打开工作台"]`），
    // 部分单测也直接断言 .vue 源码里的字面量。所以词条的中文值必须和兜底完全相同，
    // 包括全角/半角标点和空格——差一个字符，中文环境下界面会从兜底切到词条，
    // e2e 就找不到元素了，而这里不校验的话完全没人挡。
    const problems: string[] = []
    for (const file of collectSources(SRC_ROOT)) {
      const text = readFileSync(file, 'utf8')
      const relative = file.slice(SRC_ROOT.length + 1).replace(/\\/g, '/')
      for (const match of text.matchAll(LITERAL_PAIR_PATTERN)) {
        const [, key, raw] = match
        const fallback = decodeLiteral(raw)
        const zhValue = lookup(zhCN, key)
        if (typeof zhValue !== 'string') continue // 缺 key 由上面的用例负责报
        if (zhValue !== fallback) {
          problems.push(`${key}（${relative}）zh="${zhValue}" 兜底="${fallback}"`)
        }
      }
    }
    expect([...new Set(problems)]).toEqual([])
  })

  it('带插值的调用，两个语言包的占位符一致', () => {
    const problems: string[] = []
    for (const { key } of live) {
      const zhValue = lookup(zhCN, key)
      const enValue = lookup(enUS, key)
      if (typeof zhValue !== 'string' || typeof enValue !== 'string') continue
      const holders = (value: string) => [...value.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()
      const zhHolders = holders(zhValue)
      const enHolders = holders(enValue)
      if (zhHolders.join(',') !== enHolders.join(',')) {
        problems.push(`${key}: zh=[${zhHolders}] en=[${enHolders}]`)
      }
    }
    expect([...new Set(problems)]).toEqual([])
  })
})
