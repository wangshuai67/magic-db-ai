/**
 * 真挂载 MainLayout，验证导航栏文案确实随 locale 变化。
 *
 * 上面两个 spec 分别证明了"词条齐了"和"computed 会重算"，但都没证明
 * **MainLayout 这个组件本身**接上了。这里补最后一环：挂载真实组件，
 * 断言 7 个导航项的文本在切语言后整体变化。
 *
 * 之所以值得单独挂一次：`menus` 从模块级数组常量改成 `computed` 是这次改动里
 * 唯一"不改行为、只改求值时机"的地方——写回数组同样能过 vue-tsc、
 * 同样能过首屏快照，只有切语言这条路径会露馅。
 */
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createWebHistory } from 'vue-router'
import { i18n, setI18nLocale, DEFAULT_LOCALE } from '../../i18n'
import MainLayout from '../../layouts/MainLayout.vue'
import zhCN from '../../i18n/locales/zh-CN'
import enUS from '../../i18n/locales/en-US'

const NAV_KEYS = ['workspace', 'connections', 'sqlHistory', 'driverCenter', 'tools', 'askData', 'settings'] as const

function makeRouter() {
  return createRouter({
    history: createWebHistory(),
    routes: [
      { path: '/', redirect: '/workspace' },
      { path: '/workspace', component: { template: '<div />' } },
      { path: '/connections', component: { template: '<div />' } },
      { path: '/sql-history', component: { template: '<div />' } },
      { path: '/driver-center', component: { template: '<div />' } },
      { path: '/tools', component: { template: '<div />' } },
      { path: '/ask-data', component: { template: '<div />' } },
      { path: '/settings', component: { template: '<div />' } }
    ]
  })
}

async function mountLayout() {
  const router = makeRouter()
  await router.push('/workspace')
  await router.isReady()

  return mount(MainLayout, {
    global: {
      plugins: [i18n, router],
      stubs: {
        // 这些是重组件，本用例只关心顶栏导航文案。
        ToolLauncherDialog: true,
        ToolHostDialog: true,
        SettingsView: true,
        SqlHistoryPage: true,
        SchemaChangeHistory: true,
        ConnectionsView: true,
        NotificationCenter: true,
        DIcon: true,
        'router-view': true,
        'el-tooltip': { template: '<div><slot /></div>' },
        'el-dropdown': { template: '<div><slot /></div>' },
        'el-dropdown-menu': { template: '<div><slot /></div>' },
        'el-dropdown-item': { template: '<div><slot /></div>' },
        'el-dialog': true,
        'el-icon': { template: '<i><slot /></i>' },
        'el-tag': { template: '<span><slot /></span>' },
        'el-form': { template: '<form><slot /></form>' },
        'el-form-item': { template: '<div><slot /></div>' },
        'el-input': true,
        'el-button': { template: '<button><slot /></button>' }
      }
    }
  })
}

describe('MainLayout 导航栏 i18n', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    // jsdom 里没有 matchMedia，ui store 初始化主题时会用到。
    if (!window.matchMedia) {
      window.matchMedia = vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn()
      }) as unknown as typeof window.matchMedia
    }
  })

  afterEach(() => {
    setI18nLocale(DEFAULT_LOCALE)
  })

  it('默认中文下渲染 7 个中文导航项', async () => {
    setI18nLocale('zh-CN')
    const wrapper = await mountLayout()

    const text = wrapper.text()
    for (const key of NAV_KEYS) {
      expect(text, `缺少导航项 ${key}`).toContain(zhCN.nav[key])
    }
    wrapper.unmount()
  })

  it('切到 en-US 后导航项文案跟着变（menus 是 computed 而非常量数组）', async () => {
    setI18nLocale('zh-CN')
    const wrapper = await mountLayout()

    setI18nLocale('en-US')
    await wrapper.vm.$nextTick()

    const text = wrapper.text()
    for (const key of NAV_KEYS) {
      expect(text, `en-US 下缺少 ${key}`).toContain(enUS.nav[key])
    }

    // 中英文不同的那几项，中文应当已经消失（'AI 问数' 两边可能同形，故只查有差异的）。
    for (const key of NAV_KEYS) {
      if (zhCN.nav[key] !== enUS.nav[key]) {
        expect(text, `切到 en-US 后仍残留中文 ${key}`).not.toContain(zhCN.nav[key])
      }
    }
    wrapper.unmount()
  })
})
