import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  initializeAuth: vi.fn(),
  recoverImport: vi.fn(),
  recoverDriver: vi.fn(),
}))

vi.mock('../components/ParticleBackground.vue', () => ({ default: { template: '<div />' } }))
vi.mock('../components/auth/LocalAuthGate.vue', () => ({ default: { template: '<div />' } }))
vi.mock('../components/StartupWorkbenchShell.vue', () => ({ default: { template: '<div />' } }))
vi.mock('../i18n', () => ({ getElementPlusLocale: () => ({}) }))
vi.mock('../stores/session', () => ({
  useSessionStore: () => ({
    needsAuth: false,
    authFailed: false,
    authReady: true,
    initializeAuth: mocks.initializeAuth,
  }),
}))
vi.mock('../stores/ui', () => ({ useUiStore: () => ({ locale: 'zh-CN' }) }))
vi.mock('../api/import-task', () => ({ recoverActiveImportTasks: mocks.recoverImport }))
vi.mock('../api/driver', () => ({ recoverActiveDriverDownloadTasks: mocks.recoverDriver }))

import App from '../App.vue'

describe('App background task recovery', () => {
  beforeEach(() => {
    mocks.initializeAuth.mockReset()
    mocks.recoverImport.mockReset()
    mocks.recoverDriver.mockReset()
    mocks.recoverImport.mockImplementation(() => new Promise<void>(() => undefined))
    mocks.recoverDriver.mockImplementation(() => new Promise<void>(() => undefined))
  })

  it('mounted 时各调用一次恢复器，且不等待未完成请求即可完成挂载', () => {
    const wrapper = mount(App, {
      global: {
        stubs: {
          'el-config-provider': { template: '<div><slot /></div>' },
          'router-view': { template: '<div />' },
        },
      },
    })

    expect(mocks.initializeAuth).toHaveBeenCalledTimes(1)
    expect(mocks.recoverImport).toHaveBeenCalledTimes(1)
    expect(mocks.recoverDriver).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.app-root').exists()).toBe(true)
    wrapper.unmount()
  })
})
