import { describe, expect, it } from 'vitest'
import {
  assertErModelContext,
  deleteErModel,
  erModelDraftKey,
  erModelStorageKey,
  listErModels,
  loadErDraft,
  migrateErModel,
  parseErModelJson,
  saveErDraft,
  saveErModel,
  type ErModelContext,
  type ErModelDocument,
} from './erModelStorage'

class MemoryStorage implements Storage {
  private data = new Map<string, string>()
  get length() { return this.data.size }
  clear() { this.data.clear() }
  getItem(key: string) { return this.data.get(key) ?? null }
  key(index: number) { return [...this.data.keys()][index] ?? null }
  removeItem(key: string) { this.data.delete(key) }
  setItem(key: string, value: string) { this.data.set(key, value) }
}

const context: ErModelContext = {
  dataSourceId: 7,
  databaseName: 'orders',
  schemaName: 'public',
  dbType: 'PostgreSQL',
}

function document(name = '订单模型'): ErModelDocument {
  return migrateErModel({
    ...context,
    id: 'model-1',
    name,
    version: 1,
    createdAt: '2026-07-18T00:00:00.000Z',
    updatedAt: '2026-07-18T01:00:00.000Z',
    tables: [{
      id: 'parent',
      name: 'parent',
      fromDb: false,
      columns: [{ id: 'id', name: 'id', dataType: 'INTEGER', primaryKey: true }],
      indices: [],
    }],
    relations: [],
    nodePositions: { parent: { x: 120, y: 80 } },
    viewport: { x: 15, y: 25, zoom: 1.2 },
  })
}

describe('erModelStorage', () => {
  it('uses datasource/database/schema isolated keys', () => {
    expect(erModelStorageKey(context)).not.toBe(erModelStorageKey({ ...context, schemaName: 'audit' }))
    expect(erModelDraftKey(context)).not.toBe(erModelDraftKey({ ...context, databaseName: 'other' }))
  })

  it('migrates missing non-critical fields with defaults', () => {
    const model = migrateErModel({ ...context, tables: [{ name: 't' }], relations: [] })
    expect(model.version).toBe(1)
    expect(model.tables[0].columns).toEqual([])
    expect(model.viewport.zoom).toBe(0.7)
  })

  it('reports damaged JSON and context mismatch explicitly', () => {
    expect(() => parseErModelJson('{bad')).toThrow('ER 模型 JSON 无效')
    expect(() => assertErModelContext(document(), { ...context, schemaName: 'audit' })).toThrow('上下文不一致')
  })

  it('round-trips saved models, draft, rename replacement and deletion', () => {
    const storage = new MemoryStorage()
    saveErModel(document(), storage)
    saveErModel({ ...document('已重命名'), updatedAt: '2026-07-18T02:00:00.000Z' }, storage)
    expect(listErModels(context, storage)).toHaveLength(1)
    expect(listErModels(context, storage)[0].name).toBe('已重命名')
    saveErDraft(document(), storage)
    expect(loadErDraft(context, storage)?.nodePositions.parent).toEqual({ x: 120, y: 80 })
    deleteErModel(context, 'model-1', storage)
    expect(listErModels(context, storage)).toEqual([])
  })
})
