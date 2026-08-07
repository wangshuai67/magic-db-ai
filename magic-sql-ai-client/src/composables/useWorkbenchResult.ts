/**
 * Workbench 结果状态桥接
 *
 * 只把原来位于 WorkbenchView.vue 的 Pinia computed 与薄操作层搬到这里。
 * 业务副作用（展开输出区）由调用方注入，避免改变原执行流程。
 */
import { computed } from 'vue'
import { ElMessage } from 'element-plus'
import type { WorkbenchBrowserResult } from '../types/workbench'
import { useTabStore } from '../stores/tabs'
import { injectVirtualPk } from '../utils/dmlGenerator'

export interface WorkbenchResultDeps {
  revealOutputPanel: () => void
}

export function useWorkbenchResult(deps: WorkbenchResultDeps) {
  const tabStore = useTabStore()

  const emptyResult = (): WorkbenchBrowserResult => ({ breadcrumb: '', kind: 'grid', columns: [], rows: [] })
  const resultState = computed(() => tabStore.activeTab?.resultState ?? emptyResult())
  const resultSets = computed(() => tabStore.activeTab?.resultSets ?? [])
  const activeResultSetIndex = computed(() => tabStore.activeTab?.activeResultSetIndex ?? 0)
  const resultRuns = computed(() => tabStore.activeTab?.resultRuns ?? [])
  const activeResultRunId = computed(() => tabStore.activeTab?.activeResultRunId)
  const activeResultTab = computed({
    get: () => {
      const tab = tabStore.activeTab?.activeResultTab ?? 'data'
      return tab === 'messages' || tab === 'history' ? 'console' : tab
    },
    set: (v: string) => {
      const next = v === 'messages' || v === 'history' ? 'console' : v
      if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { activeResultTab: next })
    }
  })
  const dataViewMode = computed({
    get: () => tabStore.activeTab?.dataViewMode ?? 'grid',
    set: (v: 'grid' | 'tree' | 'json' | 'form') => {
      if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { dataViewMode: v })
    }
  })
  const resultSearch = computed({
    get: () => tabStore.activeTab?.resultSearch ?? '',
    set: (v: string) => {
      if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { resultSearch: v })
    }
  })
  const resultPage = computed({
    get: () => tabStore.activeTab?.resultPage ?? 1,
    set: (v: number) => {
      if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { resultPage: v })
    }
  })
  const resultPageSize = computed({
    get: () => tabStore.activeTab?.resultPageSize ?? 100,
    set: (v: number) => {
      if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { resultPageSize: v })
    }
  })
  const resultSort = computed({
    get: () => tabStore.activeTab?.resultSort ?? null,
    set: (v) => {
      if (tabStore.activeTab) tabStore.updateTabResultUi(tabStore.activeTab.id, { resultSort: v })
    }
  })
  const showDataTab = computed(() => tabStore.activeTab?.showDataTab ?? false)
  const showTableListTab = computed(() => tabStore.activeTab?.showTableListTab ?? false)

  function resultHasContent(result: Partial<WorkbenchBrowserResult> | null | undefined): boolean {
    if (!result) return false
    return Boolean(
      result.breadcrumb ||
      result.subtitle ||
      result.code ||
      result.truncated ||
      result.maxRows != null ||
      result.totalRows != null ||
      result.hasErrors ||
      result.batchItems?.length ||
      result.columns?.length ||
      result.rows?.length
    )
  }

  function onActiveResultSetChange(index: number) {
    const tab = tabStore.activeTab
    if (!tab || !tab.resultSets?.[index]) return
    // 多语句的「结果 1/2/3」属于同一个结果运行内部，切换不新建运行
    tabStore.setActiveResultSetIndex(tab.id, index)
  }

  function onActiveResultRunChange(runId: string) {
    const tab = tabStore.activeTab
    if (!tab) return
    tabStore.setActiveResultRun(tab.id, runId)
  }

  function onCloseResultRun(runId: string) {
    const tab = tabStore.activeTab
    if (!tab) return
    if (!tabStore.removeResultRun(tab.id, runId)) {
      ElMessage.warning('执行中的结果标签不能关闭，请先停止执行')
    }
  }

  function onCloseOtherResultRuns(runId: string) {
    const tab = tabStore.activeTab
    if (!tab) return
    tabStore.removeOtherResultRuns(tab.id, runId)
  }

  function onCloseRightResultRuns(runId: string) {
    const tab = tabStore.activeTab
    if (!tab) return
    tabStore.removeRightResultRuns(tab.id, runId)
  }

  function onToggleResultRunPinned(runId: string) {
    const tab = tabStore.activeTab
    if (!tab) return
    tabStore.toggleResultRunPinned(tab.id, runId)
  }

  function applyBrowserResult(targetTabId: string, r: WorkbenchBrowserResult, sets?: WorkbenchBrowserResult[]) {
    const normalizedSets = sets?.length ? sets : undefined
    const resultsToPrepare = normalizedSets || [r]
    for (const item of resultsToPrepare) {
      if (item.kind === 'grid' && item.rows) {
        injectVirtualPk(item.rows as any)
      }
    }
    const tab = tabStore.tabs.find(item => item.id === targetTabId)
    if (!tab) return
    tabStore.updateTabResult(targetTabId, r, normalizedSets)
    const targetIsActive = tabStore.activeTabId === targetTabId
    if (targetIsActive) deps.revealOutputPanel()
    if (r.kind === 'code' && r.viewType !== 'dbObject') {
      tabStore.updateTabResultUi(targetTabId, { showDataTab: false, showTableListTab: false })
      return
    }
    if (r.kind === 'grid') {
      tabStore.updateTabResultUi(targetTabId, { showDataTab: true, showTableListTab: false })
    }
    if (targetIsActive) {
      activeResultTab.value = r.viewType === 'meta' ? 'structure' : r.viewType === 'dbObject' ? 'ddl' : 'data'
    }
  }

  return {
    resultState,
    resultSets,
    activeResultSetIndex,
    resultRuns,
    activeResultRunId,
    activeResultTab,
    dataViewMode,
    resultSearch,
    resultPage,
    resultPageSize,
    resultSort,
    showDataTab,
    showTableListTab,
    resultHasContent,
    onActiveResultSetChange,
    onActiveResultRunChange,
    onCloseResultRun,
    onCloseOtherResultRuns,
    onCloseRightResultRuns,
    onToggleResultRunPinned,
    applyBrowserResult
  }
}
