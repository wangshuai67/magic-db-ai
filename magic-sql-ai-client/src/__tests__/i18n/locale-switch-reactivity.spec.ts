/**
 * 切语言后文案要真的跟着变。
 *
 * 这一组挡的是一个具体的坑：**模块级常量数组只在首次求值**。
 *
 * ```ts
 * const menus = [{ label: t('nav.workspace') }]      // ✗ 切语言不会重算
 * const menus = computed(() => [{ label: t(...) }])   // ✓
 * ```
 *
 * 写成前者时，首屏是对的、单测挂载也是对的（因为都只求值一次），只有"运行中切语言"
 * 这一条路径会露出来——导航栏纹丝不动。所以这里不测"翻译得对不对"，
 * 只测"同一个取值函数在 locale 变化前后返回不同结果"，即它是否真的跟着 locale 走。
 *
 * MainLayout 的 `menus` / `accountThemeOptions` / `accountAccentOptions` 和
 * catalog 的取名函数都是按这个前提写的。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { computed } from 'vue'
import { DEFAULT_LOCALE, i18n, setI18nLocale } from '../../i18n'
import { translateOr, translateOrWith } from '../../utils/i18nText'
import { TOOL_CATALOG, TOOL_CATEGORIES } from '../../tool-center/catalog'
import { getToolCategoryLabel, getToolName, getToolStatusLabel } from '../../composables/useToolLauncher'
import { resolveRouteTitle } from '../../router'

afterEach(() => {
  setI18nLocale(DEFAULT_LOCALE)
})

describe('translateOr 跟随 locale', () => {
  it('切到 en-US 后返回英文，切回来返回中文', () => {
    setI18nLocale('zh-CN')
    expect(translateOr('nav.workspace', '工作台')).toBe('工作台')

    setI18nLocale('en-US')
    const en = translateOr('nav.workspace', '工作台')
    expect(en).not.toBe('工作台')
    expect(en).toBe(i18n.global.t('nav.workspace'))

    setI18nLocale('zh-CN')
    expect(translateOr('nav.workspace', '工作台')).toBe('工作台')
  })

  it('key 不存在时回落到兜底文案，两种语言下都不吐出 key 本身', () => {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      setI18nLocale(locale)
      expect(translateOr('nav.thisKeyDoesNotExist', '兜底')).toBe('兜底')
    }
  })

  it('空 key 直接返回兜底（插件工具没有 nameKey 走这条路）', () => {
    expect(translateOr('', '插件名')).toBe('插件名')
  })

  it('translateOrWith 填充占位符', () => {
    setI18nLocale('zh-CN')
    expect(translateOrWith('layout.workspaceTeam', '兜底', { count: 3 })).toContain('3')

    setI18nLocale('en-US')
    expect(translateOrWith('layout.workspaceTeam', '兜底', { count: 3 })).toContain('3')
  })
})

describe('computed 包裹的取值会随 locale 重算', () => {
  it('computed 里的 translateOr 在切语言后重新求值', () => {
    // 这正是 MainLayout 的 menus 从数组常量改成 computed 的原因。
    const label = computed(() => translateOr('nav.workspace', '工作台'))

    setI18nLocale('zh-CN')
    const zh = label.value
    setI18nLocale('en-US')
    const en = label.value

    expect(zh).toBe('工作台')
    expect(en).not.toBe(zh)
  })

  it('对照：模块级常量数组不会重算（说明为什么必须用 computed）', () => {
    setI18nLocale('zh-CN')
    const frozen = [translateOr('nav.workspace', '工作台')]   // 只求值一次
    setI18nLocale('en-US')
    expect(frozen[0]).toBe('工作台')                            // 仍是旧语言
  })
})

describe('工具目录取值跟随 locale', () => {
  it('工具名在两种语言下不同，且都不是空的', () => {
    const sample = TOOL_CATALOG[0]

    setI18nLocale('zh-CN')
    const zh = getToolName(sample)
    setI18nLocale('en-US')
    const en = getToolName(sample)

    expect(zh).toBe(sample.name)
    expect(en).toBeTruthy()
    expect(en).not.toBe(zh)
  })

  it('状态标签跟随 locale', () => {
    setI18nLocale('zh-CN')
    expect(getToolStatusLabel('live')).toBe('已上线')
    expect(getToolStatusLabel('dev')).toBe('未发布')

    setI18nLocale('en-US')
    expect(getToolStatusLabel('live')).not.toBe('已上线')
    expect(getToolStatusLabel('dev')).not.toBe('未发布')
  })

  it('分类标签跟随 locale', () => {
    const category = TOOL_CATEGORIES.find(item => item.key === 'data')!

    setI18nLocale('zh-CN')
    expect(getToolCategoryLabel(category)).toBe(category.label)
    setI18nLocale('en-US')
    expect(getToolCategoryLabel(category)).not.toBe(category.label)
  })

  it('插件工具（无 nameKey）在任何语言下都保留服务端给的名字', () => {
    // 插件名来自服务端，不该被翻译，也不该因为查不到词条变成 key。
    const pluginTool = { ...TOOL_CATALOG[0], id: 'plugin-x', name: 'Acme Plugin', nameKey: undefined }

    for (const locale of ['zh-CN', 'en-US'] as const) {
      setI18nLocale(locale)
      expect(getToolName(pluginTool)).toBe('Acme Plugin')
    }
  })
})

describe('路由标题跟随 locale', () => {
  it('titleKey 命中时用词条，缺失时回落 title', () => {
    setI18nLocale('zh-CN')
    expect(resolveRouteTitle({ title: '工作台兜底', titleKey: 'routes.workspace' })).toBe('SQL工作台')

    setI18nLocale('en-US')
    expect(resolveRouteTitle({ title: '工作台兜底', titleKey: 'routes.workspace' })).not.toBe('SQL工作台')

    expect(resolveRouteTitle({ title: '只有兜底' })).toBe('只有兜底')
    expect(resolveRouteTitle({})).toBe('')
  })
})
