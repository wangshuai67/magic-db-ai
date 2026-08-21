import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useTabStore } from '../../stores/tabs'

describe('tabs store', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('keeps every SQL tab context-menu action alive until its click handler runs', () => {
    const source = readFileSync(
      'src/views/WorkbenchView.vue',
      'utf8'
    )
    const menuMarkup = source.match(
      /<div v-if="tabCtxMenu\.visible" class="tab-context-menu"[\s\S]*?<\/Teleport>/
    )?.[0]

    expect(menuMarkup).toBeDefined()
    expect(menuMarkup).toContain('@pointerdown.stop @mousedown.stop @click="hideTabContextMenu"')
    expect(menuMarkup).toContain('@click="handleEditorTabRemove(tabCtxMenu.tabId)"')
    expect(menuMarkup).toContain('@click="closeOtherTabs(tabCtxMenu.tabId)"')
    expect(menuMarkup).toContain('@click="closeRightTabs(tabCtxMenu.tabId)"')
    expect(menuMarkup).toContain('@click="closeAllTabs()"')
    expect(source).toContain("document.addEventListener('pointerdown', hide, { once: true })")
    expect(source).not.toContain("document.addEventListener('pointerdown', hide, { capture: true")
  })

  it('keeps rename isolated while the menu container protects the other actions', () => {
    const source = readFileSync('src/views/WorkbenchView.vue', 'utf8')

    expect(source).toContain('@pointerdown.stop @mousedown.stop @click.stop="renameEditorTab(tabCtxMenu.tabId)"')
    expect(source).toContain('async function renameEditorTab(tabId: string)')
    expect(source).toContain('hideTabContextMenu()')
  })
  it('renames a tab with a trimmed non-empty title', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id

    expect(store.renameTab(tabId, '  Monthly report  ')).toBe(true)
    expect(store.activeTab?.title).toBe('Monthly report')
  })

  it('rejects empty tab titles and unknown tabs', () => {
    const store = useTabStore()
    const tabId = store.activeTab!.id
    const originalTitle = store.activeTab!.title

    expect(store.renameTab(tabId, '   ')).toBe(false)
    expect(store.activeTab?.title).toBe(originalTitle)
    expect(store.renameTab('missing-tab', 'New title')).toBe(false)
  })
  it('creates blank SQL editor tabs by default', () => {
    const store = useTabStore()

    expect(store.activeTab?.sql).toBe('')
    expect(store.activeTab?.savedSql).toBe('')

    const tab = store.createTab()

    expect(tab.sql).toBe('')
    expect(tab.savedSql).toBe('')
  })

  it('creates, updates, persists, and restores a saved query identity', () => {
    const store = useTabStore()
    const tab = store.createTab({ savedQueryId: 11, title: 'Daily report', sql: 'select 1' })

    expect(tab.savedQueryId).toBe(11)
    store.setSavedQueryId(tab.id, 12)
    store.persistToLocalStorage()

    const persisted = JSON.parse(localStorage.getItem('workbench.tabs')!)
    expect(persisted.version).toBe(4)
    expect(persisted.tabs.find((item: any) => item.id === tab.id)?.savedQueryId).toBe(12)

    setActivePinia(createPinia())
    const restored = useTabStore()
    expect(restored.tabs.find(item => item.id === tab.id)?.savedQueryId).toBe(12)
  })

  it('clears a saved query identity after its source is deleted', () => {
    const store = useTabStore()
    const tab = store.createTab({ savedQueryId: 11 })

    store.setSavedQueryId(tab.id, undefined)

    expect(tab.savedQueryId).toBeUndefined()
  })

  it('restores legacy cached tabs without a saved query identity', () => {
    localStorage.setItem('workbench.tabs', JSON.stringify({
      version: 1,
      tabs: [{
        id: 'legacy-tab', title: 'Legacy query', mode: 'query', sql: 'select 1',
        connectionId: 1, database: 'demo', viewStateJson: null, createdAt: 1,
      }],
      activeTabId: 'legacy-tab',
    }))
    setActivePinia(createPinia())

    const store = useTabStore()

    expect(store.activeTab).toMatchObject({ id: 'legacy-tab', sql: 'select 1', savedSql: 'select 1' })
    expect(store.activeTab?.savedQueryId).toBeUndefined()
    expect(store.activeTab?.localSqlRootPath).toBeUndefined()
    expect(store.activeTab?.localSqlRelativePath).toBeUndefined()
  })

  it('creates, persists, and restores a local SQL file identity', () => {
    const store = useTabStore()
    const tab = store.createTab({
      title: 'daily.sql',
      sql: 'select 1',
      localSqlRootPath: 'C:/sql',
      localSqlRelativePath: 'reports/daily.sql',
    })

    expect(tab).toMatchObject({
      localSqlRootPath: 'C:/sql',
      localSqlRelativePath: 'reports/daily.sql',
    })
    store.persistToLocalStorage()
    const persisted = JSON.parse(localStorage.getItem('workbench.tabs')!)
    expect(persisted.tabs.find((item: any) => item.id === tab.id)).toMatchObject({
      localSqlRootPath: 'C:/sql',
      localSqlRelativePath: 'reports/daily.sql',
    })

    setActivePinia(createPinia())
    const restored = useTabStore()
    expect(restored.tabs.find(item => item.id === tab.id)).toMatchObject({
      localSqlRootPath: 'C:/sql',
      localSqlRelativePath: 'reports/daily.sql',
    })
  })

  it('按 MRU 维护创建、普通切换、预览切换、提交和直接 activeTabId 写入', () => {
    const store = useTabStore()
    const first = store.activeTab!
    const second = store.createTab({ title: 'Second' })
    const third = store.createTab({ title: 'Third' })

    expect(store.recentTabIds).toEqual([third.id, second.id, first.id])
    store.switchTab(first.id)
    expect(store.recentTabIds).toEqual([first.id, third.id, second.id])

    store.switchTab(second.id, { touchRecent: false })
    expect(store.activeTabId).toBe(second.id)
    expect(store.recentTabIds).toEqual([first.id, third.id, second.id])
    store.commitRecentTab()
    expect(store.recentTabIds).toEqual([second.id, first.id, third.id])

    store.activeTabId = third.id
    expect(store.recentTabIds).toEqual([third.id, second.id, first.id])
  })

  it('关闭和批量关闭后清除失效 MRU，并让新的活动标签优先', () => {
    const store = useTabStore()
    const first = store.activeTab!
    const second = store.createTab({ title: 'Second' })
    const third = store.createTab({ title: 'Third' })
    const running = store.createTab({ title: 'Running' })
    store.setTabRunning(running.id, true)
    store.switchTab(second.id)

    store.removeOtherTabs(second.id)
    expect(store.tabs.map(tab => tab.id)).toEqual([second.id, running.id])
    expect(store.recentTabIds).toEqual([second.id, running.id])

    store.removeTab(second.id)
    expect(store.activeTabId).toBe(running.id)
    expect(store.recentTabIds).toEqual([running.id])
    expect(store.recentTabIds).not.toContain(first.id)
    expect(store.recentTabIds).not.toContain(third.id)
  })

  it('关闭右侧与关闭全部都保留运行中标签并收敛 MRU', () => {
    const store = useTabStore()
    const first = store.activeTab!
    const second = store.createTab({ title: 'Second' })
    const removedActive = store.createTab({ title: 'Removed active' })
    const running = store.createTab({ title: 'Running' })
    store.setTabRunning(running.id, true)
    store.switchTab(removedActive.id)

    store.removeRightTabs(second.id)
    expect(store.tabs.map(tab => tab.id)).toEqual([first.id, second.id, running.id])
    expect(store.activeTabId).toBe(running.id)
    expect(store.recentTabIds).toEqual([running.id, second.id, first.id])

    store.switchTab(first.id)
    store.removeAllTabs()
    expect(store.tabs.map(tab => tab.id)).toEqual([running.id])
    expect(store.activeTabId).toBe(running.id)
    expect(store.recentTabIds).toEqual([running.id])
  })

  it('关闭全部且无运行中标签时自动创建的新标签成为 MRU 首项', () => {
    const store = useTabStore()
    const removedIds = [store.activeTab!.id, store.createTab().id]

    store.removeAllTabs()

    expect(store.tabs).toHaveLength(1)
    expect(store.recentTabIds).toEqual([store.activeTabId])
    removedIds.forEach(id => expect(store.recentTabIds).not.toContain(id))
  })

  it('MAX_TABS 淘汰最旧非运行标签时同步清理 MRU', () => {
    const store = useTabStore()
    const evictedId = store.activeTab!.id
    for (let index = 0; index < 20; index += 1) store.createTab({ title: `Tab ${index}` })

    expect(store.tabs).toHaveLength(20)
    expect(store.tabs.some(tab => tab.id === evictedId)).toBe(false)
    expect(store.recentTabIds).toHaveLength(20)
    expect(store.recentTabIds).not.toContain(evictedId)
    expect(store.recentTabIds[0]).toBe(store.activeTabId)
  })

  it.each([1, 2, 3])('从 v%s 按 active 优先、其余 createdAt 倒序迁移 MRU', version => {
    localStorage.setItem('workbench.tabs', JSON.stringify({
      version,
      tabs: [
        { id: 'old', title: 'Old', mode: 'query', sql: '', connectionId: null, database: '', createdAt: 1 },
        { id: 'active', title: 'Active', mode: 'query', sql: '', connectionId: null, database: '', createdAt: 2 },
        { id: 'new', title: 'New', mode: 'query', sql: '', connectionId: null, database: '', createdAt: 3 }
      ],
      activeTabId: 'active'
    }))
    setActivePinia(createPinia())

    const store = useTabStore()

    expect(store.recentTabIds).toEqual(['active', 'new', 'old'])
  })

  it('修复 v4 中重复、失效和缺失的 MRU，并持久化回读', () => {
    localStorage.setItem('workbench.tabs', JSON.stringify({
      version: 4,
      tabs: [
        { id: 'active', title: 'Active', mode: 'query', sql: '', connectionId: null, database: '', createdAt: 1 },
        { id: 'second', title: 'Second', mode: 'query', sql: '', connectionId: null, database: '', createdAt: 2 },
        { id: 'missing-from-mru', title: 'Third', mode: 'query', sql: '', connectionId: null, database: '', createdAt: 3 }
      ],
      activeTabId: 'active',
      recentTabIds: ['gone', 'second', 'second']
    }))
    setActivePinia(createPinia())
    const store = useTabStore()

    expect(store.recentTabIds).toEqual(['active', 'second', 'missing-from-mru'])
    store.persistToLocalStorage()
    const persisted = JSON.parse(localStorage.getItem('workbench.tabs')!)
    expect(persisted).toMatchObject({ version: 4, recentTabIds: ['active', 'second', 'missing-from-mru'] })

    setActivePinia(createPinia())
    expect(useTabStore().recentTabIds).toEqual(['active', 'second', 'missing-from-mru'])
  })
})
