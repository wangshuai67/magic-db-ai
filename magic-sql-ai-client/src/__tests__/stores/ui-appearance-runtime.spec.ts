import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const settingsApi = vi.hoisted(() => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(async () => ({}))
}))

vi.mock('../../api/settings', () => settingsApi)

import { useUiStore } from '../../stores/ui'

const themeSource = readFileSync(resolve(__dirname, '../../styles/theme.css'), 'utf-8')

describe('外观设置运行期同步', () => {
  beforeEach(() => {
    localStorage.clear()
    settingsApi.getSettings.mockReset()
    settingsApi.updateSettings.mockClear()
    setActivePinia(createPinia())

    const root = document.documentElement
    root.removeAttribute('data-density')
    root.removeAttribute('data-wallpaper')
    root.style.removeProperty('--ui-font-size')
    root.style.removeProperty('--wallpaper-opacity')
    root.style.removeProperty('--custom-wallpaper')
  })

  it('request 拦截器返回裸 JSON 字符串时后端设置同样生效', async () => {
    // 回归：响应拦截器已解包 res.data，getSettings 实际返回字符串本身；
    // 旧代码读 (res as any)?.data 恒为 '{}'，后端设置永远落不到 store。
    settingsApi.getSettings.mockResolvedValue(JSON.stringify({
      density: 'compact',
      fontSize: 16,
      wallpaper: 'nebula'
    }))

    const ui = useUiStore()
    await ui.init()

    expect(ui.density).toBe('compact')
    expect(ui.fontSize).toBe(16)
    expect(ui.wallpaper).toBe('nebula')
    expect(document.documentElement.getAttribute('data-density')).toBe('compact')
  })

  it('后端设置初始化后同步密度、字号、壁纸及本地自定义图片', async () => {
    localStorage.setItem('ui.customWallpaper', 'data:image/jpeg;base64,custom')
    settingsApi.getSettings.mockResolvedValue({
      data: JSON.stringify({
        density: 'compact',
        fontSize: 16,
        wallpaper: 'custom',
        wallpaperOpacity: 70
      })
    })

    const ui = useUiStore()
    await ui.init()

    const root = document.documentElement
    expect(root.getAttribute('data-density')).toBe('compact')
    expect(root.style.getPropertyValue('--ui-font-size')).toBe('16px')
    expect(root.getAttribute('data-wallpaper')).toBe('custom')
    expect(root.style.getPropertyValue('--wallpaper-opacity')).toBe('70%')
    expect(root.style.getPropertyValue('--custom-wallpaper')).toContain('data:image/jpeg;base64,custom')
  })

  it('后端不可用时完整恢复 localStorage 外观设置', async () => {
    settingsApi.getSettings.mockRejectedValue(new Error('offline'))
    localStorage.setItem('ui.density', 'compact')
    localStorage.setItem('ui.fontSize', '15')
    localStorage.setItem('ui.wallpaper', 'aurora')
    localStorage.setItem('ui.wallpaperOpacity', '68')

    const ui = useUiStore()
    await ui.init()

    expect(ui.density).toBe('compact')
    expect(ui.fontSize).toBe(15)
    expect(ui.wallpaper).toBe('aurora')
    expect(ui.wallpaperOpacity).toBe(68)
    expect(document.documentElement.getAttribute('data-density')).toBe('compact')
    expect(document.documentElement.getAttribute('data-wallpaper')).toBe('aurora')
    expect(document.documentElement.style.getPropertyValue('--ui-font-size')).toBe('15px')
    expect(document.documentElement.style.getPropertyValue('--wallpaper-opacity')).toBe('68%')
  })

  it('设置页直接修改和清除外观时立即更新 DOM', async () => {
    settingsApi.getSettings.mockResolvedValue({})
    const ui = useUiStore()
    await ui.init()

    ui.density = 'compact'
    ui.fontSize = 14
    ui.wallpaper = 'nebula'
    ui.customWallpaper = 'data:image/jpeg;base64,runtime'
    await nextTick()

    const root = document.documentElement
    expect(root.getAttribute('data-density')).toBe('compact')
    expect(root.style.getPropertyValue('--ui-font-size')).toBe('14px')
    expect(root.getAttribute('data-wallpaper')).toBe('nebula')
    expect(root.style.getPropertyValue('--custom-wallpaper')).toContain('runtime')

    ui.wallpaper = 'none'
    ui.customWallpaper = ''
    await nextTick()
    expect(root.hasAttribute('data-wallpaper')).toBe(false)
    expect(root.style.getPropertyValue('--custom-wallpaper')).toBe('')
  })

  it('主题 CSS 将字号和密度桥接到项目及 Element Plus token', () => {
    expect(themeSource).toContain('--ui-font-size: 13px')
    expect(themeSource).toContain('--font-size-md: var(--ui-font-size)')
    expect(themeSource).toContain('--el-font-size-base: var(--ui-font-size)')
    expect(themeSource).toContain('--el-component-size: var(--ui-control-height)')
    expect(themeSource).toContain("html[data-density='compact']")
    expect(themeSource).toContain('--ui-control-height: 28px')
    expect(themeSource).toContain('font-size: var(--ui-font-size)')
  })
})
