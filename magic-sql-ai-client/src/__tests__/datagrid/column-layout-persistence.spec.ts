import { describe, expect, it } from 'vitest'
import {
  DATA_GRID_LAYOUT_VERSION,
  loadDataGridColumnLayout,
  saveDataGridColumnLayout,
  type DataGridLayoutStorage,
} from '../../components/datagrid/filter/columnLayoutPersistence'

function memoryStorage(): DataGridLayoutStorage & { values: Map<string, string> } {
  const values = new Map<string, string>()
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
    removeItem: key => { values.delete(key) },
  }
}

describe('versioned data grid column layout persistence', () => {
  it('round-trips width, order, visibility, pinning, and sort state', () => {
    const storage = memoryStorage()
    const key = 'datagrid:conn:users'
    expect(saveDataGridColumnLayout(storage, key, {
      hiddenKeys: ['password'],
      columnState: [
        { colId: 'name', width: 180, sort: 'asc', sortIndex: 0, pinned: 'left' },
        { colId: 'password', width: 120, hide: true },
      ],
    })).toBe(true)

    expect(loadDataGridColumnLayout(storage, key)).toEqual({
      version: DATA_GRID_LAYOUT_VERSION,
      hiddenKeys: ['password'],
      columnState: [
        { colId: 'name', width: 180, sort: 'asc', sortIndex: 0, pinned: 'left' },
        { colId: 'password', width: 120, hide: true },
      ],
    })
  })

  it('migrates the existing unversioned shape in place', () => {
    const storage = memoryStorage()
    const key = 'datagrid:legacy'
    storage.values.set(key, JSON.stringify({
      hiddenKeys: ['secret', 'secret'],
      columnState: [{ colId: 'id', width: 96 }],
    }))

    const restored = loadDataGridColumnLayout(storage, key)

    expect(restored).toEqual({
      version: DATA_GRID_LAYOUT_VERSION,
      hiddenKeys: ['secret'],
      columnState: [{ colId: 'id', width: 96 }],
    })
    expect(JSON.parse(storage.values.get(key)!)).toEqual(restored)
  })

  it.each([
    '{broken',
    JSON.stringify({ version: 99, hiddenKeys: [], columnState: [] }),
    JSON.stringify({ version: 1, hiddenKeys: [], columnState: [{ colId: 'id', width: -1 }] }),
    JSON.stringify({ version: 1, hiddenKeys: ['   '], columnState: [] }),
    JSON.stringify({ version: 1, hiddenKeys: [], columnState: [{ colId: '   ' }] }),
    JSON.stringify({ version: 1, hiddenKeys: [], columnState: [{ colId: 'id' }, { colId: 'id' }] }),
  ])('removes damaged or unsupported state and returns null', raw => {
    const storage = memoryStorage()
    const key = 'datagrid:broken'
    storage.values.set(key, raw)

    expect(loadDataGridColumnLayout(storage, key)).toBeNull()
    expect(storage.values.has(key)).toBe(false)
  })
})
