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
})
