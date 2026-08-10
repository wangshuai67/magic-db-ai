import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useWorkbenchStore } from '../../stores/workbench'
import { useTabStore } from '../../stores/tabs'

/**
 * 树右键「切换为当前数据库」(use-db) 的执行上下文链路：
 * WorkbenchView.setExecutionContext → workbench store.activateExecutionContext。
 * 用户反馈：激活另一个数据源的库后，AI 面板库名变了但连接名没变、AI 仍按旧库回答。
 * 这里用真实 store 复现整条链路，锁定哪一环出现连接/库不一致。
 */
describe('use-db 切换为当前数据库 · 执行上下文一致性', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  function bootQueryTab() {
    const tabStore = useTabStore()
    const tab = tabStore.createTab({
      mode: 'query',
      connectionId: 1,
      database: 'testdb',
      schemaName: 'dbo',
      sql: 'select 1',
      title: 'SQL 查询'
    })
    tabStore.switchTab(tab.id)
    return tabStore
  }

  const connB = { id: 2, name: 'PG 库', dbType: 'POSTGRESQL', host: 'pg.internal', status: 'online' } as any

  it('连接查找成功时：连接与库一起切换，不出现混合状态', () => {
    const tabStore = bootQueryTab()
    const wb = useWorkbenchStore()

    const ok = wb.activateExecutionContext(tabStore, connB, 'postgres', undefined)

    expect(ok).toBe(true)
    expect(tabStore.activeTab?.connectionId).toBe(2)
    expect(tabStore.activeTab?.database).toBe('postgres')
    // schema 必须一起清掉，避免旧 schema 拼到新库上
    expect(tabStore.activeTab?.schemaName).toBeUndefined()
    expect(wb.activeConnection?.id).toBe(2)
    expect(wb.activeDatabase).toBe('postgres')
  })

  it('连接查找失败（conn=null）时：不得产生旧连接 + 新库的混合状态', () => {
    const tabStore = bootQueryTab()
    const wb = useWorkbenchStore()

    const ok = wb.activateExecutionContext(tabStore, null, 'postgres', undefined)

    // 期望行为：明确拒绝切换，标签页保持原连接与原库
    expect(ok).toBe(false)
    expect(tabStore.activeTab?.connectionId).toBe(1)
    expect(tabStore.activeTab?.database).toBe('testdb')
  })
})
