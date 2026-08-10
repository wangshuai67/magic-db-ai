import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useWorkbenchStore } from '../../stores/workbench'
import { useTabStore } from '../../stores/tabs'

describe('workbench store 与 tab 的 schema 同步', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('syncFromTabStore 同时恢复 database 和 schemaName', () => {
    const tabStore = useTabStore()
    const wb = useWorkbenchStore()
    const tab = tabStore.createTab({ connectionId: 9, database: 'testdb', schemaName: 'sales' })
    tabStore.switchTab(tab.id)

    wb.syncFromTabStore()
    expect(wb.activeDatabase).toBe('testdb')
    expect(wb.activeSchema).toBe('sales')
  })

  it('切到无 schema 的 tab 时清空 activeSchema，避免旧 schema 残留', () => {
    const tabStore = useTabStore()
    const wb = useWorkbenchStore()
    const pgTab = tabStore.createTab({ connectionId: 7, database: 'postgres', schemaName: 'public' })
    const myTab = tabStore.createTab({ connectionId: 2, database: 'shop' })

    tabStore.switchTab(pgTab.id)
    wb.syncFromTabStore()
    expect(wb.activeSchema).toBe('public')

    // 回归：以前只同步 database，切到 MySQL tab 后 activeSchema 仍是 public，
    // 会拼出 `public`.`新表` 这类必错引用
    tabStore.switchTab(myTab.id)
    wb.syncFromTabStore()
    expect(wb.activeDatabase).toBe('shop')
    expect(wb.activeSchema).toBe('')
  })

  it('没有活动 tab 时 database 与 schema 一起清空', () => {
    const wb = useWorkbenchStore()
    wb.syncExecutionContext(null, 'testdb', 'sales')
    expect(wb.activeSchema).toBe('sales')

    const tabStore = useTabStore()
    tabStore.tabs.splice(0, tabStore.tabs.length)
    wb.syncFromTabStore()
    expect(wb.activeDatabase).toBe('')
    expect(wb.activeSchema).toBe('')
  })
})
