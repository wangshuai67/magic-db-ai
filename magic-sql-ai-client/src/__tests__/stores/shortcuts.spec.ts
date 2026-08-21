import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { definitions, useShortcutStore } from '../../stores/shortcuts'
import { bindingToMonacoKey } from '../../utils/workbench/queryTab'
import * as monaco from 'monaco-editor'

const settingsApi = vi.hoisted(() => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(async () => ({}))
}))

vi.mock('../../api/settings', () => settingsApi)

describe('shortcut store backend sync', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    settingsApi.getSettings.mockReset()
  })

  it('request 拦截器返回裸 JSON 字符串时后端快捷键覆盖生效', async () => {
    // 回归：响应拦截器已解包 res.data，getSettings 实际返回字符串本身；
    // 旧代码读 (res as any)?.data 恒为 '{}'，后端覆盖永远落不到 store。
    settingsApi.getSettings.mockResolvedValue(JSON.stringify({
      'ai.inlineGenerate': { ctrlKey: true, shiftKey: true, key: 'K' }
    }))

    const store = useShortcutStore()
    await store.init()

    expect(store.getBinding('ai.inlineGenerate')).toMatchObject({ ctrlKey: true, shiftKey: true, key: 'K' })
    // 未覆盖的快捷键保持默认
    expect(store.getBinding('sql.runCurrent')).toMatchObject({ ctrlKey: true, key: 'Enter' })
  })

  it('后端不可用时回退 localStorage 覆盖', async () => {
    settingsApi.getSettings.mockRejectedValue(new Error('offline'))
    localStorage.setItem('shortcuts.overrides', JSON.stringify({
      'sql.format': { ctrlKey: true, altKey: true, key: 'F' }
    }))

    const store = useShortcutStore()
    await store.init()

    expect(store.getBinding('sql.format')).toMatchObject({ ctrlKey: true, altKey: true, key: 'F' })
  })
})

describe('shortcut store key canonicalisation', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('stores single-character keys uppercased', () => {
    const store = useShortcutStore()
    // 不按 Shift 敲 K 时 KeyboardEvent.key === 'k'。若原样存储，
    // bindingToMonacoKey 的键位表（大写）查不到，绑定只剩修饰键 —— 静默失效，
    // 而设置页 bindingLabel 仍然显示 "Ctrl+K"。
    const binding = store.eventToBinding(
      new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })
    )
    expect(binding.key).toBe('K')
    expect(store.bindingLabel(binding)).toBe('Ctrl+K')
  })

  it('leaves named keys untouched', () => {
    const store = useShortcutStore()
    expect(store.eventToBinding(new KeyboardEvent('keydown', { key: 'Enter' })).key).toBe('Enter')
    expect(store.eventToBinding(new KeyboardEvent('keydown', { key: 'F5' })).key).toBe('F5')
    expect(store.eventToBinding(new KeyboardEvent('keydown', { key: '/' })).key).toBe('/')
  })

  it('maps both letter cases and named keys to real Monaco KeyCodes', () => {
    // 历史上已经持久化的小写覆盖值也要能解析
    expect(bindingToMonacoKey({ ctrlKey: true, key: 'k' }))
      .toBe(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyK)
    expect(bindingToMonacoKey({ ctrlKey: true, key: 'K' }))
      .toBe(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyK)
    expect(bindingToMonacoKey({ ctrlKey: true, key: 'Enter' }))
      .toBe(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter)
    expect(bindingToMonacoKey({ key: 'F5' })).toBe(monaco.KeyCode.F5)
  })
})

describe('shortcut definitions', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('does not ship removed or unimplemented commands', () => {
    // 命令面板从未实现（MainLayout.vue 的注册仍是注释），却和 AI 生成 SQL 抢 Ctrl+K。
    expect(definitions.find(d => d.id === 'global.commandPalette')).toBeUndefined()
  })

  it('在新结果标签执行有真实实现，绑定 Ctrl+Alt+Enter 且不撞已有绑定', () => {
    const store = useShortcutStore()
    // 该命令在 WorkbenchView 的快捷键映射与结果标签工具栏都有入口，不是空定义
    expect(store.getBinding('sql.runInNewResultTab')).toMatchObject({ ctrlKey: true, altKey: true, key: 'Enter' })
    expect(store.findCollisions('sql.runInNewResultTab', { ctrlKey: true, shiftKey: false, altKey: true, key: 'Enter' })).toEqual([])
  })

  it('leaves Ctrl+K unambiguously bound to AI 生成 SQL', () => {
    const store = useShortcutStore()
    const ctrlK = { ctrlKey: true, shiftKey: false, altKey: false, key: 'K' }
    expect(store.getBinding('ai.inlineGenerate')).toMatchObject({ ctrlKey: true, key: 'K' })
    // 之前 commandPalette 的存在会让这里报冲突，用户无法把 Ctrl+K 显式绑给 AI 生成 SQL
    expect(store.findCollisions('ai.inlineGenerate', ctrlK)).toEqual([])
  })

  it('工作台最近标签切换默认绑定 Ctrl+Tab，且可由 Meta 事件命中同一规范绑定', () => {
    const store = useShortcutStore()
    const definition = definitions.find(d => d.id === 'workbench.switchRecentTab')

    expect(definition).toMatchObject({ scope: 'global', defaultBinding: { ctrlKey: true, key: 'Tab' } })
    expect(store.findCollisions('workbench.switchRecentTab', { ctrlKey: true, key: 'Tab' })).toEqual([])
    expect(store.eventToBinding(new KeyboardEvent('keydown', { key: 'Tab', metaKey: true })))
      .toMatchObject({ ctrlKey: true, shiftKey: false, altKey: false, key: 'Tab' })
  })
})
