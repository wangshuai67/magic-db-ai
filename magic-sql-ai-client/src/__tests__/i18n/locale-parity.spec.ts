/**
 * 词条对齐测试。
 *
 * 这一组用例挡的是三类真实发生过的漂移：
 *
 * 1. **zh-CN / en-US 结构不一致** —— 只在一边加词条，另一边缺 key。运行时表现是
 *    切到英文后某几处突然变中文（fallbackLocale 生效），不报错、只是难看，
 *    review 时几乎看不出来。
 *
 * 2. **catalog 兜底文案与 zh-CN 词条不一致** —— `TOOL_CATALOG` 的 `name` /
 *    `description` 同时是 i18n 缺失时的兜底，也是 `e2e/tests/05-tool-visual-audit.spec.ts`
 *    推导期望界面文本的来源。zh-CN 词条一旦和它差一个字，中文环境下界面文本
 *    与 e2e 期望值就不再相等，那条 e2e 会以"UI 文案错了"的面目失败，
 *    而真正的原因是词条漂移。所以这里要求逐字相等。
 *
 * 3. **key 拼错 / 词条漏加** —— `nameKey` / `descKey` / `labelKey` 是从 `id`、`key`
 *    机械推导出来的，推导规则改了但词条没跟上，`translateOr` 会静默回落到中文兜底，
 *    英文环境下同样只是"看起来没翻译"。这里逐个 resolve 一遍，缺一个就红。
 */
import { describe, expect, it } from 'vitest'
import { i18n } from '../../i18n'
import zhCN from '../../i18n/locales/zh-CN'
import enUS from '../../i18n/locales/en-US'
import dataSyncZhCN from '../../i18n/locales/parts/dataSync.zh-CN'
import dataSyncEnUS from '../../i18n/locales/parts/dataSync.en-US'
import dataCompareZhCN from '../../i18n/locales/parts/dataCompare.zh-CN'
import dataCompareEnUS from '../../i18n/locales/parts/dataCompare.en-US'
import dataTransferZhCN from '../../i18n/locales/parts/dataTransfer.zh-CN'
import dataTransferEnUS from '../../i18n/locales/parts/dataTransfer.en-US'
import bigDataExportZhCN from '../../i18n/locales/parts/bigDataExport.zh-CN'
import bigDataExportEnUS from '../../i18n/locales/parts/bigDataExport.en-US'
import dataImportZhCN from '../../i18n/locales/parts/dataImport.zh-CN'
import dataImportEnUS from '../../i18n/locales/parts/dataImport.en-US'
import dataToolsSharedZhCN from '../../i18n/locales/parts/dataToolsShared.zh-CN'
import dataToolsSharedEnUS from '../../i18n/locales/parts/dataToolsShared.en-US'
import { TOOL_CATALOG, TOOL_CATEGORIES } from '../../tool-center/catalog'

type Dict = Record<string, unknown>

/** 把嵌套对象拍平成 `a.b.c` 形式的 key 列表，便于做集合比较。 */
function flattenKeys(input: unknown, prefix = ''): string[] {
  if (!input || typeof input !== 'object') return prefix ? [prefix] : []
  return Object.entries(input as Dict).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return value && typeof value === 'object' && !Array.isArray(value)
      ? flattenKeys(value, path)
      : [path]
  })
}

/** 按 `a.b.c` 取值，取不到返回 undefined。 */
function lookup(dict: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, part) => {
    if (!acc || typeof acc !== 'object') return undefined
    return (acc as Dict)[part]
  }, dict)
}

const DATA_PART_PAIRS = [
  ['dataSync', dataSyncZhCN, dataSyncEnUS],
  ['dataCompare', dataCompareZhCN, dataCompareEnUS],
  ['dataTransfer', dataTransferZhCN, dataTransferEnUS],
  ['bigDataExport', bigDataExportZhCN, bigDataExportEnUS],
  ['dataImport', dataImportZhCN, dataImportEnUS],
  ['dataToolsShared', dataToolsSharedZhCN, dataToolsSharedEnUS]
] as const

const CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
}

function translate(locale: 'zh-CN' | 'en-US', key: string, params: Record<string, string>): string {
  const previous = i18n.global.locale.value
  i18n.global.locale.value = locale
  try {
    return i18n.global.t(key, params)
  } finally {
    i18n.global.locale.value = previous
  }
}

function interpolate(value: string, params: Record<string, string>): string {
  return value.replace(/\{(\w+)\}/g, (_, name: string) => params[name])
}

describe('六组数据工具分片真实装配', () => {
  it('全部 key 经 i18n.global.t 解析，双语 key/占位符一致且英文无 CJK', () => {
    const problems: string[] = []

    for (const [partName, zhPart, enPart] of DATA_PART_PAIRS) {
      const zhKeys = flattenKeys(zhPart).sort()
      const enKeys = flattenKeys(enPart).sort()
      if (zhKeys.join('\n') !== enKeys.join('\n')) {
        problems.push(`${partName}: zh-CN / en-US key 集合不一致`)
        continue
      }

      for (const key of zhKeys) {
        const zhValue = lookup(zhPart, key)
        const enValue = lookup(enPart, key)
        if (typeof zhValue !== 'string' || typeof enValue !== 'string') {
          problems.push(`${key}: 分片值不是字符串`)
          continue
        }
        const zhSlots = placeholders(zhValue)
        const enSlots = placeholders(enValue)
        if (zhSlots.join(',') !== enSlots.join(',')) {
          problems.push(`${key}: zh=[${zhSlots}] en=[${enSlots}]`)
          continue
        }
        if (CJK_RE.test(enValue)) problems.push(`${key}: 英文含 CJK（${enValue}）`)

        const params = Object.fromEntries(zhSlots.map(name => [name, `${name}-value`]))
        const actualZh = translate('zh-CN', key, params)
        const actualEn = translate('en-US', key, params)
        if (actualZh !== interpolate(zhValue, params)) problems.push(`${key}: zh-CN 未正确装配`)
        if (actualEn !== interpolate(enValue, params)) problems.push(`${key}: en-US 未正确装配`)
      }
    }

    expect(problems).toEqual([])
  })
})

describe('zh-CN / en-US 结构对齐', () => {
  const zhKeys = flattenKeys(zhCN)
  const enKeys = flattenKeys(enUS)

  it('两个语言包的 key 集合完全一致', () => {
    const missingInEn = zhKeys.filter(key => !enKeys.includes(key))
    const missingInZh = enKeys.filter(key => !zhKeys.includes(key))
    expect({ missingInEn, missingInZh }).toEqual({ missingInEn: [], missingInZh: [] })
  })

  it('每个词条都是非空字符串', () => {
    const bad: string[] = []
    for (const key of zhKeys) {
      const zhValue = lookup(zhCN, key)
      const enValue = lookup(enUS, key)
      if (typeof zhValue !== 'string' || !zhValue.trim()) bad.push(`zh-CN: ${key}`)
      if (typeof enValue !== 'string' || !enValue.trim()) bad.push(`en-US: ${key}`)
    }
    expect(bad).toEqual([])
  })

  it('带占位符的词条，两边占位符集合一致', () => {
    // '{count} 位成员' 翻成英文时漏掉 {count}，运行时不报错，只是数字凭空消失。
    const mismatched: string[] = []
    for (const key of zhKeys) {
      const zhValue = lookup(zhCN, key)
      const enValue = lookup(enUS, key)
      if (typeof zhValue !== 'string' || typeof enValue !== 'string') continue
      const zhSlots = (zhValue.match(/\{\w+\}/g) || []).sort()
      const enSlots = (enValue.match(/\{\w+\}/g) || []).sort()
      if (zhSlots.join(',') !== enSlots.join(',')) {
        mismatched.push(`${key}: zh=[${zhSlots}] en=[${enSlots}]`)
      }
    }
    expect(mismatched).toEqual([])
  })
})

describe('工具目录与词条逐字对齐', () => {
  it('每个工具的 nameKey / descKey 都能在两个语言包里 resolve', () => {
    const unresolved: string[] = []
    for (const tool of TOOL_CATALOG) {
      for (const keyField of ['nameKey', 'descKey'] as const) {
        const key = tool[keyField]
        expect(key, `${tool.id} 缺少 ${keyField}`).toBeTruthy()
        if (typeof lookup(zhCN, key!) !== 'string') unresolved.push(`zh-CN: ${key}`)
        if (typeof lookup(enUS, key!) !== 'string') unresolved.push(`en-US: ${key}`)
      }
    }
    expect(unresolved).toEqual([])
  })

  it('zh-CN 的工具名/描述与 catalog 兜底文案逐字相等', () => {
    // 不相等就会让 e2e/tests/05-tool-visual-audit.spec.ts 以假原因失败，见文件头注释。
    const drift: string[] = []
    for (const tool of TOOL_CATALOG) {
      const zhName = lookup(zhCN, tool.nameKey!)
      const zhDesc = lookup(zhCN, tool.descKey!)
      if (zhName !== tool.name) drift.push(`${tool.id}.name: catalog="${tool.name}" zh-CN="${zhName}"`)
      if (zhDesc !== tool.description) drift.push(`${tool.id}.desc: catalog="${tool.description}" zh-CN="${zhDesc}"`)
    }
    expect(drift).toEqual([])
  })

  it('每个分类的 labelKey 能 resolve，且 zh-CN 与兜底 label 相等', () => {
    const problems: string[] = []
    for (const category of TOOL_CATEGORIES) {
      expect(category.labelKey, `${category.key} 缺少 labelKey`).toBeTruthy()
      if (typeof lookup(enUS, category.labelKey!) !== 'string') {
        problems.push(`en-US 缺少 ${category.labelKey}`)
      }
      const zhLabel = lookup(zhCN, category.labelKey!)
      if (zhLabel !== category.label) {
        problems.push(`${category.key}: catalog="${category.label}" zh-CN="${zhLabel}"`)
      }
    }
    expect(problems).toEqual([])
  })

  it('locale 里的 tools.items 没有多余条目（工具删了词条也要删）', () => {
    const catalogIds = new Set(TOOL_CATALOG.map(tool => tool.id))
    const localeIds = Object.keys((zhCN.tools as Dict).items as Dict)
    expect(localeIds.filter(id => !catalogIds.has(id))).toEqual([])
  })
})
