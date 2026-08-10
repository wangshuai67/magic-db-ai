import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import StartupWorkbenchShell from '../components/StartupWorkbenchShell.vue'

describe('StartupWorkbenchShell', () => {
  it('presents the real-window startup state instead of a blank loading page', () => {
    const wrapper = mount(StartupWorkbenchShell)

    expect(wrapper.attributes('aria-label')).toContain('正在启动')
    expect(wrapper.text()).toContain('工作台已打开')
    expect(wrapper.text()).toContain('正在连接本地数据服务')
    expect(wrapper.find('.startup-editor').exists()).toBe(true)
  })
})
