import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { objectTreeNodeSelector } from '../../../e2e/helpers/object-tree-helpers'

describe('object tree Playwright contract', () => {
  it('maps legacy aliases and production node kinds to stable row selectors', () => {
    expect(objectTreeNodeSelector({ type: 'connection' }))
      .toBe('.tree-row[data-node-kind="conn"]')
    expect(objectTreeNodeSelector({ type: 'column' }))
      .toBe('.tree-row[data-node-kind="meta"]')
    expect(objectTreeNodeSelector({ type: 'view' }))
      .toBe('.tree-row[data-node-kind="dbObject"][data-object-kind="view"]')
    expect(objectTreeNodeSelector({ type: 'dbObject', objectKind: 'procedure' }))
      .toBe('.tree-row[data-node-kind="dbObject"][data-object-kind="procedure"]')
    expect(objectTreeNodeSelector({ type: 'folder', folderKind: 'tables' }))
      .toBe('.tree-row[data-node-kind="folder"][data-folder-kind="tables"]')
    expect(objectTreeNodeSelector({ type: 'loadMore' }))
      .toBe('.tree-row[data-node-kind="loadMore"]')
    expect(objectTreeNodeSelector({ type: 'key' }))
      .toBe('.tree-row[data-node-kind="key"]')
    expect(objectTreeNodeSelector({ type: 'packageGroup' }))
      .toBe('.tree-row[data-node-kind="packageGroup"]')
  })

  it('renders node, object and folder kinds on the production tree row', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/views/WorkbenchView.vue'), 'utf8')
    expect(source).toContain(':data-node-kind="data.nodeKind"')
    expect(source).toContain(':data-object-kind="data.objectKind"')
    expect(source).toContain(':data-folder-kind="data.folderKind"')
    expect(source).toContain('@click.stop="onTreeRowClick($event, data)"')
    expect(source).toContain('@contextmenu.prevent="onTreeContextMenu($event, data)"')
  })

  it('keeps stable production selectors for creating a missing query tab', () => {
    const aiPanel = readFileSync(resolve(process.cwd(), 'src/components/workbench/AiUnifiedPanel.vue'), 'utf8')
    const savedQueries = readFileSync(resolve(process.cwd(), 'src/components/workbench/SavedQueriesPanel.vue'), 'utf8')
    const realSpec = readFileSync(resolve(process.cwd(), 'e2e/tests/51-test-server-object-tree-real.spec.ts'), 'utf8')

    expect(aiPanel).toContain('data-testid="sql-files-dock-button"')
    expect(savedQueries).toContain('data-testid="saved-query-new"')
    expect(realSpec).toContain("page.getByTestId('sql-files-dock-button')")
    expect(realSpec).toContain("page.getByTestId('saved-query-new')")
  })
})
