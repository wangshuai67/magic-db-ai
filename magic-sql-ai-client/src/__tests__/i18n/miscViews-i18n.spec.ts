/**
 * miscViews 词条走**真实 i18n 装配**的校验。
 *
 * 这个文件原来直接 `import zh from '../../i18n/locales/parts/miscViews.zh-CN'`，
 * 是个假绿：它只证明 part 文件自身左右对称，不证明应用真的用上了这些词条。
 * `i18n/index.ts` 一度只 import 了 `locales/zh-CN` / `locales/en-US`，没合并
 * `parts/`，31 个 miscViews 词条全程悬空回落中文兜底 —— 而这个文件当时照样全绿。
 *
 * 现在一律经由 `i18n.global.t()` 取值，也就是 `translateOr` 在生产里走的同一条路：
 * 词条没进 `messages` 时 vue-i18n 回传 key 本身，断言立刻红。
 */
import { describe, expect, it } from 'vitest'
import { i18n, localeMessages, setI18nLocale, type AppLocale } from '../../i18n'
import zhPart from '../../i18n/locales/parts/miscViews.zh-CN'

type LocaleTree = Record<string, unknown>

function flattenKeys(tree: LocaleTree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object') return flattenKeys(value as LocaleTree, path)
    return [path]
  })
}

/** 经由真实 i18n 取值；缺 key 时 vue-i18n 回传 key 本身。 */
function resolve(locale: AppLocale, key: string): string {
  setI18nLocale(locale)
  return String(i18n.global.t(key))
}

const CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/

// 用 part 文件枚举出「应该存在哪些 key」，再逐个到真实 messages 里取值。
// part 只当清单用，断言全部落在 i18n.global 上，所以合并断了这里会红。
const EXPECTED_KEYS = flattenKeys(zhPart as LocaleTree).sort()

describe('miscViews 词条（走真实 i18n 装配）', () => {
  it('part 文件里的每个 key 都能从真实 messages 取到非空值', () => {
    expect(EXPECTED_KEYS.length).toBeGreaterThan(0)
    const problems: string[] = []
    for (const key of EXPECTED_KEYS) {
      for (const locale of ['zh-CN', 'en-US'] as AppLocale[]) {
        const value = resolve(locale, key)
        // 回传 key 本身 = 词条没进 messages。
        if (!value || value === key) problems.push(`${locale} 取不到 ${key}`)
      }
    }
    expect(problems).toEqual([])
  })

  it('zh-CN 与 en-US 的 key 集合一致', () => {
    const keysOf = (locale: AppLocale) =>
      flattenKeys((localeMessages[locale] as LocaleTree).miscViews as LocaleTree, 'miscViews').sort()
    expect(keysOf('en-US')).toEqual(keysOf('zh-CN'))
    expect(keysOf('zh-CN')).toEqual(EXPECTED_KEYS)
  })

  it('en-US 侧不残留中日韩字符（漏译会露出来）', () => {
    const offenders = EXPECTED_KEYS.map(key => [key, resolve('en-US', key)] as const).filter(
      ([, value]) => CJK_RE.test(value)
    )
    expect(offenders).toEqual([])
  })

  it('代表性 key 的英文取值精确匹配', () => {
    expect(resolve('en-US', 'miscViews.tabCompare')).toBe('Schema Compare')
    expect(resolve('en-US', 'miscViews.metricsTitle')).toBe('AI Usage Statistics')
    expect(resolve('en-US', 'miscViews.resetConfirm')).toBe(
      'Clear all current AI usage statistics?'
    )
    expect(resolve('en-US', 'miscViews.featureMatrix')).toBe('Feature Matrix')
  })
})
