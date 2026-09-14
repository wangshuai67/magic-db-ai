/**
 * 工作台上下文菜单状态与生命周期
 *
 * 从 WorkbenchView.vue 提取菜单定位、打开/关闭逻辑，不提取菜单项构建（那 280 行缠绕
 * 20+ 个 Element Plus 图标组件 + 多个 store，远超阶段 2 粒度）。
 *
 * 菜单项由调用方通过 computed 传入，本模块只负责状态与 DOM 事件监听。
 */
import { ref, nextTick } from 'vue'
import type { NavNode } from './useWorkbenchTree'

export type CtxKind = 'tree' | 'table-cell' | 'table-header' | 'ai-sql'

export interface CtxCellPayload {
  rowIndex: number
  row: Record<string, unknown>
  colProp: string
  colLabel: string
  value: unknown
}

export interface CtxMenuState {
  visible: boolean
  x: number
  y: number
  kind: CtxKind | null
  node: NavNode | null
  cell: CtxCellPayload | null
  colProp: string | null
  colLabel: string | null
  aiSql: string | null
}

/**
 * 将上下文菜单定位限制在窗口可见区内（避免菜单被裁切）
 */
export function clampContextMenuPosition(x: number, y: number, width = 220, height = 320) {
  const margin = 6
  return {
    x: Math.max(margin, Math.min(x, window.innerWidth - width - margin)),
    y: Math.max(margin, Math.min(y, window.innerHeight - height - margin))
  }
}

/**
 * @param onBeforeOpen 每次打开菜单前触发的副作用。
 *   WorkbenchView 用它预热已安装的插件工具列表（`loadInstalledContextTools`）：
 *   菜单项里有「更多工具与插件」分组，数据必须在菜单渲染前就开始拉。
 *   不放进本模块是因为它依赖插件 store 与 15s 节流缓存，属于调用方的关注点。
 */
export function useWorkbenchContextMenu(onBeforeOpen?: () => void) {
  const ctxMenu = ref<CtxMenuState>({
    visible: false,
    x: 0,
    y: 0,
    kind: null,
    node: null,
    cell: null,
    colProp: null,
    colLabel: null,
    aiSql: null
  })

  function closeCtxMenu() {
    ctxMenu.value.visible = false
    document.removeEventListener('click', closeCtxMenuOnce, { capture: true })
    document.removeEventListener('keydown', closeCtxMenuOnKey)
    document.removeEventListener('wheel', closeCtxMenuOnce, { capture: true })
  }

  function closeCtxMenuOnce(event: Event) {
    if (event.composedPath().some(target => target instanceof Element && target.classList.contains('wb-context-menu'))) return
    closeCtxMenu()
  }

  function closeCtxMenuOnKey(e: KeyboardEvent) {
    if (e.key === 'Escape') closeCtxMenu()
  }

  /**
   * 打开上下文菜单，自动定位、边界裁切、注册 DOM 监听。
   *
   * `partial` 由调用方传入上下文负载（node / cell / aiSql / kind）。
   * 打开后 nextTick 再测量真实菜单尺寸，二次校正位置。
   */
  async function openCtxMenu(e: MouseEvent, partial: Partial<CtxMenuState>) {
    onBeforeOpen?.()
    let { x, y } = clampContextMenuPosition(e.clientX, e.clientY)
    ctxMenu.value = {
      visible: true,
      x,
      y,
      kind: null,
      node: null,
      cell: null,
      colProp: null,
      colLabel: null,
      aiSql: null,
      ...partial
    }
    await nextTick()
    // 菜单渲染完毕，取实际尺寸重新裁切
    const el = document.querySelector('.wb-context-menu') as HTMLElement | null
    if (el) {
      const rect = el.getBoundingClientRect()
      ;({ x, y } = clampContextMenuPosition(e.clientX, e.clientY, rect.width, rect.height))
      ctxMenu.value.x = x
      ctxMenu.value.y = y
    }
    document.addEventListener('click', closeCtxMenuOnce, { capture: true })
    document.addEventListener('keydown', closeCtxMenuOnKey)
    document.addEventListener('wheel', closeCtxMenuOnce, { capture: true })
  }

  return {
    ctxMenu,
    openCtxMenu,
    closeCtxMenu
  }
}
