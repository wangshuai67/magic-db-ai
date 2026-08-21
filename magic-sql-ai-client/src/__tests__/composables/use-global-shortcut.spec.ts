import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h } from 'vue'
import { useGlobalShortcut, type GlobalShortcutOptions } from '../../composables/useGlobalShortcut'

const settingsApi = vi.hoisted(() => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(async () => ({}))
}))
vi.mock('../../api/settings', () => settingsApi)

let wrappers: VueWrapper[] = []

function mountHarness(handler: (event: KeyboardEvent) => void, options?: GlobalShortcutOptions) {
  const Harness = defineComponent({
    setup() {
      const { register } = useGlobalShortcut()
      register('workbench.switchRecentTab', handler, options)
      return () => h('div')
    }
  })
  const wrapper = mount(Harness, { global: { plugins: [createPinia()] }, attachTo: document.body })
  wrappers.push(wrapper)
  return wrapper
}

function dispatchKey(type: 'keydown' | 'keyup', init: KeyboardEventInit) {
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init })
  document.dispatchEvent(event)
  return event
}

beforeEach(() => {
  localStorage.clear()
  document.body.innerHTML = ''
  setActivePinia(createPinia())
})

afterEach(() => {
  wrappers.forEach(wrapper => wrapper.unmount())
  wrappers = []
  vi.restoreAllMocks()
})

describe('useGlobalShortcut', () => {
  it('保持旧注册方式兼容，并把原始事件传给 handler', () => {
    const handler = vi.fn()
    mountHarness(handler)

    const event = dispatchKey('keydown', { key: 'Tab', ctrlKey: true })

    expect(handler).toHaveBeenCalledOnce()
    expect(handler).toHaveBeenCalledWith(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it('Monaco 聚焦时默认屏蔽，但 allowInMonaco 可选择性放行', () => {
    const monaco = document.createElement('div')
    monaco.className = 'monaco-editor focused'
    document.body.appendChild(monaco)
    const blocked = vi.fn()
    const allowed = vi.fn()
    mountHarness(blocked)
    mountHarness(allowed, { allowInMonaco: true })

    dispatchKey('keydown', { key: 'Tab', ctrlKey: true })

    expect(blocked).not.toHaveBeenCalled()
    expect(allowed).toHaveBeenCalledOnce()
  })

  it('allowShiftVariant 让 Ctrl+Shift+Tab 命中 Ctrl+Tab 定义', () => {
    const handler = vi.fn()
    mountHarness(handler, { allowShiftVariant: true })

    const event = dispatchKey('keydown', { key: 'Tab', ctrlKey: true, shiftKey: true })

    expect(handler).toHaveBeenCalledWith(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it('Control 和 Meta 松开时通知提交回调，并在卸载后清理监听', () => {
    const handler = vi.fn()
    const release = vi.fn()
    const wrapper = mountHarness(handler, { onModifierRelease: release })

    const controlEvent = dispatchKey('keyup', { key: 'Control' })
    const metaEvent = dispatchKey('keyup', { key: 'Meta' })
    expect(release.mock.calls.map(call => call[0])).toEqual([controlEvent, metaEvent])

    wrapper.unmount()
    wrappers = wrappers.filter(item => item !== wrapper)
    dispatchKey('keydown', { key: 'Tab', metaKey: true })
    dispatchKey('keyup', { key: 'Meta' })
    expect(handler).not.toHaveBeenCalled()
    expect(release).toHaveBeenCalledTimes(2)
  })
})
