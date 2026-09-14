import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { clampContextMenuPosition, useWorkbenchContextMenu } from './useWorkbenchContextMenu'

/** 造一个带坐标的右键事件，只用到 clientX / clientY */
function evt(x: number, y: number): MouseEvent {
  return { clientX: x, clientY: y } as MouseEvent
}

describe('clampContextMenuPosition', () => {
  const origW = window.innerWidth
  const origH = window.innerHeight

  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { value: 1000, writable: true, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, writable: true, configurable: true })
  })
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { value: origW, writable: true, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: origH, writable: true, configurable: true })
  })

  it('可见区内的坐标原样返回', () => {
    expect(clampContextMenuPosition(300, 300)).toEqual({ x: 300, y: 300 })
  })

  it('贴右下角时回拉，保证整个菜单可见', () => {
    // 默认菜单 220x320，margin 6 → x 上限 1000-220-6=774，y 上限 800-320-6=474
    expect(clampContextMenuPosition(990, 790)).toEqual({ x: 774, y: 474 })
  })

  it('贴左上角时至少留出 margin', () => {
    expect(clampContextMenuPosition(0, 0)).toEqual({ x: 6, y: 6 })
  })

  it('传入实测尺寸时按该尺寸裁切', () => {
    expect(clampContextMenuPosition(990, 790, 400, 600)).toEqual({ x: 594, y: 194 })
  })
})

describe('useWorkbenchContextMenu', () => {
  it('初始为关闭状态', () => {
    const { ctxMenu } = useWorkbenchContextMenu()
    expect(ctxMenu.value.visible).toBe(false)
    expect(ctxMenu.value.kind).toBeNull()
    expect(ctxMenu.value.node).toBeNull()
  })

  it('openCtxMenu 打开菜单并写入调用方传的上下文', async () => {
    const { ctxMenu, openCtxMenu } = useWorkbenchContextMenu()
    await openCtxMenu(evt(100, 120), { kind: 'ai-sql', aiSql: 'SELECT 1' })

    expect(ctxMenu.value.visible).toBe(true)
    expect(ctxMenu.value.kind).toBe('ai-sql')
    expect(ctxMenu.value.aiSql).toBe('SELECT 1')
    // 未传的字段回到空值，不能残留上一次打开的负载
    expect(ctxMenu.value.node).toBeNull()
    expect(ctxMenu.value.cell).toBeNull()
  })

  it('再次打开时清掉上一次的负载', async () => {
    const { ctxMenu, openCtxMenu } = useWorkbenchContextMenu()
    await openCtxMenu(evt(10, 10), { kind: 'ai-sql', aiSql: 'SELECT 1' })
    await openCtxMenu(evt(10, 10), { kind: 'table-header', colProp: 'id' })

    expect(ctxMenu.value.kind).toBe('table-header')
    expect(ctxMenu.value.colProp).toBe('id')
    expect(ctxMenu.value.aiSql).toBeNull()
  })

  it('每次打开前触发 onBeforeOpen（插件工具预热不能丢）', async () => {
    const onBeforeOpen = vi.fn()
    const { openCtxMenu } = useWorkbenchContextMenu(onBeforeOpen)

    await openCtxMenu(evt(10, 10), { kind: 'tree' })
    expect(onBeforeOpen).toHaveBeenCalledTimes(1)
    await openCtxMenu(evt(20, 20), { kind: 'tree' })
    expect(onBeforeOpen).toHaveBeenCalledTimes(2)
  })

  it('不传 onBeforeOpen 也能正常打开', async () => {
    const { ctxMenu, openCtxMenu } = useWorkbenchContextMenu()
    await expect(openCtxMenu(evt(10, 10), { kind: 'tree' })).resolves.toBeUndefined()
    expect(ctxMenu.value.visible).toBe(true)
  })

  it('closeCtxMenu 关闭菜单并摘掉 DOM 监听', async () => {
    const add = vi.spyOn(document, 'addEventListener')
    const remove = vi.spyOn(document, 'removeEventListener')
    try {
      const { ctxMenu, openCtxMenu, closeCtxMenu } = useWorkbenchContextMenu()
      await openCtxMenu(evt(10, 10), { kind: 'tree' })

      const added = add.mock.calls.map(c => c[0])
      expect(added).toContain('click')
      expect(added).toContain('keydown')
      expect(added).toContain('wheel')

      closeCtxMenu()
      expect(ctxMenu.value.visible).toBe(false)
      const removed = remove.mock.calls.map(c => c[0])
      expect(removed).toContain('click')
      expect(removed).toContain('keydown')
      expect(removed).toContain('wheel')
    } finally {
      add.mockRestore()
      remove.mockRestore()
    }
  })

  it('Escape 关闭菜单，其它按键不关', async () => {
    const { ctxMenu, openCtxMenu } = useWorkbenchContextMenu()
    await openCtxMenu(evt(10, 10), { kind: 'tree' })

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    expect(ctxMenu.value.visible).toBe(true)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(ctxMenu.value.visible).toBe(false)
  })
})

describe('useWorkbenchContextMenu - 与 WorkbenchView 的接线', () => {
  const view = readFileSync('src/views/WorkbenchView.vue', 'utf-8')

  it('view 不再自建菜单状态与开关实现，只从本模块取', () => {
    for (const name of ['clampContextMenuPosition', 'closeCtxMenu', 'closeCtxMenuOnce', 'closeCtxMenuOnKey']) {
      expect(view).not.toContain(`function ${name}(`)
    }
    expect(view).not.toContain('async function openCtxMenu(')
    expect(view).toContain('const { ctxMenu, openCtxMenu, closeCtxMenu } = useWorkbenchContextMenu(')
  })

  it('插件工具预热仍然接在菜单打开上', () => {
    // 抽取时这行曾被漏掉，靠 onBeforeOpen 补回来；守住它别再掉
    expect(view).toMatch(/useWorkbenchContextMenu\(\(\) => \{\s*\r?\n\s*void loadInstalledContextTools\(\)/)
  })
})


describe('菜单内部事件与外部关闭', () => {
  it('子菜单滚轮及父项点击保留菜单，外部滚轮关闭', async () => {
    const menu = document.createElement('div')
    menu.className = 'wb-context-menu'
    const child = document.createElement('div')
    child.className = 'ctx-submenu'
    menu.append(child)
    document.body.append(menu)
    const { ctxMenu, openCtxMenu, closeCtxMenu } = useWorkbenchContextMenu()
    try {
      await openCtxMenu(new MouseEvent('contextmenu'), { kind: 'tree' })
      child.dispatchEvent(new WheelEvent('wheel', { bubbles: true, composed: true, deltaY: 100 }))
      expect(ctxMenu.value.visible).toBe(true)
      child.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }))
      expect(ctxMenu.value.visible).toBe(true)
      document.body.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 100 }))
      expect(ctxMenu.value.visible).toBe(false)
      await openCtxMenu(new MouseEvent('contextmenu'), { kind: 'tree' })
      document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(ctxMenu.value.visible).toBe(false)
    } finally {
      closeCtxMenu()
      menu.remove()
    }
  })
})
