import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error CommonJS 模块无类型声明
import { buildAppMenuTemplate } from '../../electron/appMenu.cjs'

function makeHandlers() {
  return {
    onRefresh: vi.fn(),
    onOpenLogs: vi.fn(),
    onOpenHome: vi.fn(),
    onShowBackendStatus: vi.fn(),
  }
}

function flatItems(template: any[]): any[] {
  return template.flatMap((m) => m.submenu ?? [])
}

describe('buildAppMenuTemplate（应用菜单，不含死菜单项）', () => {
  it('不包含"新建连接"死菜单（渲染端无 menu:new-connection 监听，曾是死信）', () => {
    const template = buildAppMenuTemplate(makeHandlers())
    const labels = flatItems(template).map((i) => i.label)
    expect(labels).not.toContain('新建连接')
    const accelerators = flatItems(template).map((i) => i.accelerator).filter(Boolean)
    expect(accelerators).not.toContain('CmdOrCtrl+N')
  })

  it('不包含"开发者工具"菜单项（终端用户不应看到 toggleDevTools）', () => {
    const template = buildAppMenuTemplate(makeHandlers())
    const items = flatItems(template)
    expect(items.map((i) => i.label)).not.toContain('开发者工具')
    expect(items.map((i) => i.role).filter(Boolean)).not.toContain('toggleDevTools')
  })

  it('保留刷新项且点击走 onRefresh（重载应用入口而非原生 reload）', () => {
    const handlers = makeHandlers()
    const template = buildAppMenuTemplate(handlers)
    const viewMenu = template.find((m: any) => m.label === '视图')
    const refresh = viewMenu.submenu.find((i: any) => i.label === '刷新')
    expect(refresh.accelerator).toBe('CmdOrCtrl+R')
    refresh.click()
    expect(handlers.onRefresh).toHaveBeenCalledTimes(1)
  })

  it('菜单点击不得静默发送渲染端 IPC（防死信回归）', () => {
    const template = buildAppMenuTemplate(makeHandlers())
    const source = flatItems(template)
      .filter((i) => typeof i.click === 'function')
      .map((i) => i.click.toString())
    for (const fnSource of source) {
      expect(fnSource).not.toContain('webContents.send')
      expect(fnSource).not.toContain('menu:')
    }
  })

  // 顶级菜单按平台分叉：macOS 首项必须是 appMenu（系统会把首项当应用菜单），
  // Windows 保留显式的"文件"。两个平台都新增了"窗口"菜单——Cmd+W / Cmd+M
  // 在 macOS 上只能由菜单 role 提供，缺失时按键完全无响应。
  it('Windows 下顶级菜单为 文件/编辑/视图/窗口/帮助', () => {
    const template = buildAppMenuTemplate(makeHandlers(), 'win32')
    expect(template.map((m: any) => m.label)).toEqual(['文件', '编辑', '视图', '窗口', '帮助'])
  })

  it('macOS 下首项为 appMenu，其余为 编辑/视图/窗口/帮助', () => {
    const template = buildAppMenuTemplate(makeHandlers(), 'darwin')
    expect(template[0].role).toBe('appMenu')
    expect(template.slice(1).map((m: any) => m.label)).toEqual(['编辑', '视图', '窗口', '帮助'])
  })

  it('提供 close / minimize role（macOS 上 Cmd+W / Cmd+M 的唯一来源）', () => {
    const roles = flatItems(buildAppMenuTemplate(makeHandlers(), 'darwin'))
      .map((i) => i.role)
      .filter(Boolean)
    expect(roles).toContain('close')
    expect(roles).toContain('minimize')
  })
})
