import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useTabStore } from '../../stores/tabs'
import type { ExecutionMessage, WorkbenchBrowserResult } from '../../types/workbench'

function result(label: string, rows: Record<string, unknown>[] = [{ id: 1 }]): WorkbenchBrowserResult {
  return {
    breadcrumb: label,
    kind: 'grid',
    viewType: 'data',
    columns: [{ prop: 'id', label: 'id' }],
    rows
  }
}

describe('工作台扁平结果状态', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('连续执行直接覆盖当前结果、结果集与执行消息', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id
    const oldMessages: ExecutionMessage[] = [{ index: 1, sql: 'SELECT 1', sqlType: 'QUERY', success: true, message: '旧执行' }]
    const newMessages: ExecutionMessage[] = [{ index: 1, sql: 'SELECT bad', sqlType: 'QUERY', success: false, message: '新执行失败' }]

    store.updateTabResult(tabId, result('旧结果'), [result('旧结果')], oldMessages)
    store.updateTabResult(tabId, result('新结果', [{ id: 2 }]), [result('新结果', [{ id: 2 }])], newMessages)

    expect(store.activeTab!.resultState.breadcrumb).toBe('新结果')
    expect(store.activeTab!.resultState.rows).toEqual([{ id: 2 }])
    expect(store.activeTab!.resultSets.map(item => item.breadcrumb)).toEqual(['新结果'])
    expect(store.activeTab!.executionMessages).toEqual(newMessages)
  })

  it('同一次执行的多个结果集可切换，并重置分页、搜索和排序', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id
    const sets = [result('语句一'), result('语句二', [{ id: 2 }]), result('语句三', [{ id: 3 }])]
    store.updateTabResult(tabId, sets[0], sets)
    store.updateTabResultUi(tabId, {
      resultPage: 3,
      resultSearch: 'needle',
      resultSort: { prop: 'id', order: 'descending' }
    })

    store.setActiveResultSetIndex(tabId, 1)

    expect(store.activeTab!.activeResultSetIndex).toBe(1)
    expect(store.activeTab!.resultState.breadcrumb).toBe('语句二')
    expect(store.activeTab!.resultPage).toBe(1)
    expect(store.activeTab!.resultSearch).toBe('')
    expect(store.activeTab!.resultSort).toBeNull()
  })

  it('忽略越界结果集索引，不破坏当前结果', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id
    const sets = [result('语句一'), result('语句二')]
    store.updateTabResult(tabId, sets[0], sets)

    store.setActiveResultSetIndex(tabId, 9)

    expect(store.activeTab!.activeResultSetIndex).toBe(0)
    expect(store.activeTab!.resultState.breadcrumb).toBe('语句一')
  })
})
