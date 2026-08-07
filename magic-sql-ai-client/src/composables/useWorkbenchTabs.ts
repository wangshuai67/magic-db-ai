/**
 * Tab 生命周期与右键菜单
 *
 * 从 WorkbenchView.vue 原样提取，行为口径必须与原实现一致：
 * - 关闭编辑器 Tab 前确认未保存的 SQL，并保存 Monaco view state
 * - 关闭后必须 disposeModel，否则 Monaco model 泄漏
 * - 批量关闭走 tabStore 的 removeOtherTabs / removeRightTabs / removeAllTabs，
 *   且只 dispose「非运行中的 query/script」，不能对 running tab 下手
 *
 * Monaco 实例与 model 管理函数由调用方注入，本文件不持有编辑器状态。
 */
import { ref } from 'vue'
import { ElMessageBox } from 'element-plus'
import type * as monaco from 'monaco-editor'
import { useTabStore } from '../stores/tabs'

export interface TabContextMenu {
  visible: boolean
  x: number
  y: number
  tabId: string
}

export interface WorkbenchTabsDeps {
  /** 取当前 Monaco 实例（可能为 null：编辑器尚未挂载） */
  getEditor: () => monaco.editor.IStandaloneCodeEditor | null
  /** utils/sqlModelManager 的 getOrCreateModel */
  getOrCreateModel: (uri: string, initialSql: string) => monaco.editor.ITextModel
  /** utils/sqlModelManager 的 disposeModel */
  disposeModel: (uri?: string) => void
  /** 重新布局编辑器（切 tab 后尺寸可能变化） */
  layoutSqlEditor: () => void
  /** 同步 WorkbenchStore */
  syncFromTabStore: () => void
  /** 同步当前连接到新 tab 的上下文 */
  syncActiveConnection: () => void
}

export function useWorkbenchTabs(deps: WorkbenchTabsDeps) {
  const tabStore = useTabStore()

  const tabCtxMenu = ref<TabContextMenu>({ visible: false, x: 0, y: 0, tabId: '' })
  let removeTabContextMenuListener: (() => void) | null = null

  function isEditorMode(mode: string): boolean {
    return mode === 'query' || mode === 'script'
  }

  /** 把某个 tab 的 model + view state 挂到编辑器（默认当前活动 tab） */
  function attachTabToEditor(tabId?: string) {
    const editor = deps.getEditor()
    if (!editor) return
    const tab = tabId ? tabStore.tabs.find(t => t.id === tabId) : tabStore.activeTab
    if (!tab || !isEditorMode(tab.mode)) return
    const model = deps.getOrCreateModel(tab.modelUri, tab.sql)
    editor.setModel(model)
    if (tab.viewStateJson) {
      try { editor.restoreViewState(JSON.parse(tab.viewStateJson)) } catch { /* view state 损坏时忽略 */ }
    }
  }

  /** 把指定 tab 的 view state 落库 */
  function persistViewState(tabId: string) {
    const editor = deps.getEditor()
    if (!editor) return
    const vs = editor.saveViewState()
    tabStore.saveViewState(tabId, JSON.stringify(vs))
  }

  function hideTabContextMenu() {
    tabCtxMenu.value.visible = false
    removeTabContextMenuListener?.()
    removeTabContextMenuListener = null
  }

  function showTabContextMenu(e: MouseEvent, tabId: string) {
    removeTabContextMenuListener?.()
    tabCtxMenu.value = { visible: true, x: e.clientX, y: e.clientY, tabId }
    const hide = () => hideTabContextMenu()
    document.addEventListener('pointerdown', hide, { once: true })
    removeTabContextMenuListener = () => document.removeEventListener('pointerdown', hide)
  }

  async function renameEditorTab(tabId: string) {
    hideTabContextMenu()
    const tab = tabStore.tabs.find(t => t.id === tabId)
    if (!tab) return

    try {
      const result = await ElMessageBox.prompt('请输入新的标签名称', '重命名标签', {
        inputValue: tab.title,
        inputPlaceholder: '标签名称',
        inputValidator: value => Boolean(value.trim()) || '标签名称不能为空',
        confirmButtonText: '确定',
        cancelButtonText: '取消',
        autofocus: true
      })
      tabStore.renameTab(tabId, result.value)
    } catch {
      // The user cancelled the rename dialog.
    }
  }

  function syncEditorToActiveTab() {
    attachTabToEditor()
    deps.layoutSqlEditor()
  }

  function closeOtherTabs(keepId: string) {
    const toDispose = tabStore.tabs.filter(t => t.id !== keepId && !t.running && isEditorMode(t.mode))
    toDispose.forEach(t => deps.disposeModel(t.modelUri))
    tabStore.removeOtherTabs(keepId)
    syncEditorToActiveTab()
  }

  function closeRightTabs(fromId: string) {
    const idx = tabStore.tabs.findIndex(t => t.id === fromId)
    if (idx < 0) return
    const toDispose = tabStore.tabs.filter((t, i) => i > idx && !t.running && isEditorMode(t.mode))
    toDispose.forEach(t => deps.disposeModel(t.modelUri))
    tabStore.removeRightTabs(fromId)
    syncEditorToActiveTab()
  }

  function closeAllTabs() {
    const toDispose = tabStore.tabs.filter(t => !t.running && isEditorMode(t.mode))
    toDispose.forEach(t => deps.disposeModel(t.modelUri))
    tabStore.removeAllTabs()
    syncEditorToActiveTab()
  }

  async function handleEditorTabRemove(name: string | number) {
    const tabId = String(name)
    const tab = tabStore.tabs.find(t => t.id === tabId)
    if (!tab) return
    const isEditorTab = isEditorMode(tab.mode)
    if (isEditorTab && tabStore.isTabDirty(tab.id)) {
      try {
        await ElMessageBox.confirm('当前SQL未保存，确定关闭？', '关闭确认', { type: 'warning' })
      } catch { return }
    }
    if (isEditorTab && deps.getEditor()) {
      persistViewState(tabId)
      deps.disposeModel(tab.modelUri)
    }
    tabStore.removeTab(tabId)
    attachTabToEditor()
  }

  function handleEditorTabChange(name: string | number) {
    const newTabId = String(name)
    const currentTab = tabStore.activeTab
    if (currentTab && isEditorMode(currentTab.mode)) {
      persistViewState(currentTab.id)
    }
    tabStore.switchTab(newTabId)
    attachTabToEditor()
    deps.syncFromTabStore()
    deps.syncActiveConnection()
  }

  return {
    tabCtxMenu,
    hideTabContextMenu,
    showTabContextMenu,
    renameEditorTab,
    closeOtherTabs,
    closeRightTabs,
    closeAllTabs,
    syncEditorToActiveTab,
    handleEditorTabRemove,
    handleEditorTabChange
  }
}
