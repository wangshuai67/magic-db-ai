import { describe, expect, it } from 'vitest'

// @ts-expect-error - CJS Electron 主进程模块，无类型声明
import { buildAppMenuTemplate } from '../../../electron/appMenu.cjs'

const noop = () => {}
const handlers = {
  onRefresh: noop,
  onOpenLogs: noop,
  onOpenHome: noop,
  onShowBackendStatus: noop,
}

type MenuItem = { label?: string; role?: string; type?: string; submenu?: MenuItem[] }

const rolesIn = (template: MenuItem[]): string[] =>
  template.flatMap((item) => [
    ...(item.role ? [item.role] : []),
    ...(item.submenu ? rolesIn(item.submenu) : []),
  ])

describe('buildAppMenuTemplate', () => {
  // 回归：macOS 的 Cmd+W / Cmd+M 只能由应用菜单提供，缺 role 时按下毫无反应，
  // 用户会误判成程序卡死。Windows 由 Chromium 内部处理，不受影响。
  it('provides window close and minimize roles on macOS', () => {
    const roles = rolesIn(buildAppMenuTemplate(handlers, 'darwin'))
    expect(roles).toContain('close')
    expect(roles).toContain('minimize')
  })

  it('provides the standard macOS application menu', () => {
    const template = buildAppMenuTemplate(handlers, 'darwin')
    expect(template[0].role).toBe('appMenu')
  })

  it('keeps an explicit quit entry on Windows instead of appMenu', () => {
    const template = buildAppMenuTemplate(handlers, 'win32')
    expect(template[0].role).toBeUndefined()
    expect(template[0].label).toBe('文件')
    expect(rolesIn(template)).toContain('quit')
  })

  it('exposes select-all on both platforms', () => {
    expect(rolesIn(buildAppMenuTemplate(handlers, 'darwin'))).toContain('selectAll')
    expect(rolesIn(buildAppMenuTemplate(handlers, 'win32'))).toContain('selectAll')
  })

  // 刷新必须走自定义 click（重载应用入口），不能用 role: 'reload'——
  // file:// + history 路由下原生 reload 会请求 dist/<route> 而白屏。
  it('never uses a native reload role', () => {
    for (const platform of ['darwin', 'win32']) {
      const roles = rolesIn(buildAppMenuTemplate(handlers, platform))
      expect(roles).not.toContain('reload')
      expect(roles).not.toContain('forceReload')
    }
  })

  // 「导出诊断包」必须在原生菜单里：渲染层白屏时设置页点不开，
  // 而那正是最需要诊断包的时刻。
  it('exposes diagnostic bundle export in the Help menu on both platforms', () => {
    for (const platform of ['darwin', 'win32']) {
      let exported = 0
      const template = buildAppMenuTemplate(
        { ...handlers, onExportDiagnostics: () => { exported += 1 } },
        platform,
      )
      const help = template.find((item: MenuItem) => item.label === '帮助')
      const entry = help?.submenu?.find((item: MenuItem) => item.label === '导出诊断包…') as
        { click?: () => void } | undefined
      expect(entry, `missing on ${platform}`).toBeTruthy()
      entry?.click?.()
      expect(exported).toBe(1)
    }
  })

  it('does not throw when onExportDiagnostics is not provided', () => {
    const template = buildAppMenuTemplate(handlers, 'darwin')
    const help = template.find((item: MenuItem) => item.label === '帮助')
    const entry = help?.submenu?.find((item: MenuItem) => item.label === '导出诊断包…') as
      { click?: () => void } | undefined
    expect(() => entry?.click?.()).not.toThrow()
  })

  it('routes refresh through the injected handler', () => {
    let refreshed = 0
    const template = buildAppMenuTemplate({ ...handlers, onRefresh: () => { refreshed += 1 } }, 'darwin')
    const view = template.find((item: MenuItem) => item.label === '视图')
    const refresh = view?.submenu?.find((item: MenuItem) => item.label === '刷新') as
      { click?: () => void; accelerator?: string } | undefined
    expect(refresh?.accelerator).toBe('CmdOrCtrl+R')
    refresh?.click?.()
    expect(refreshed).toBe(1)
  })
})
