import { describe, expect, it } from 'vitest'
import {
  buildGridFilterHistoryStorageKey,
  loadGridFilterHistory,
  pushGridFilterHistory,
  undoGridFilterHistory,
  type GridFilterHistoryStorage,
} from '../../components/datagrid/filter/conditionHistory'
import { buildGridFilterCondition } from '../../components/datagrid/filter/sqlCondition'

function memoryStorage(): GridFilterHistoryStorage & { values: Map<string, string> } {
  const values = new Map<string, string>()
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
    removeItem: key => { values.delete(key) },
  }
}

function condition(value: string) {
  return buildGridFilterCondition({ dialect: 'mysql', columnName: 'name', operator: 'like', value })
}

describe('data grid condition history', () => {
  it('isolates histories by connection and table', () => {
    const storage = memoryStorage()
    const usersA = { connectionId: 'conn/A', tableKey: 'public.users' }
    const usersB = { connectionId: 'conn/B', tableKey: 'public.users' }
    const ordersA = { connectionId: 'conn/A', tableKey: 'public.orders' }

    pushGridFilterHistory(storage, usersA, condition('alice'), { now: () => 1, createId: () => 'a' })
    pushGridFilterHistory(storage, usersB, condition('bob'), { now: () => 2, createId: () => 'b' })
    pushGridFilterHistory(storage, ordersA, condition('order'), { now: () => 3, createId: () => 'c' })

    expect(buildGridFilterHistoryStorageKey(usersA)).not.toBe(buildGridFilterHistoryStorageKey(usersB))
    expect(loadGridFilterHistory(storage, usersA).map(item => item.condition.bindings[0].value)).toEqual(['%alice%'])
    expect(loadGridFilterHistory(storage, usersB).map(item => item.condition.bindings[0].value)).toEqual(['%bob%'])
    expect(loadGridFilterHistory(storage, ordersA).map(item => item.condition.bindings[0].value)).toEqual(['%order%'])
  })

  it('deduplicates conditions and enforces the configured upper bound', () => {
    const storage = memoryStorage()
    const scope = { connectionId: 7, tableKey: 'users' }
    pushGridFilterHistory(storage, scope, condition('one'), { limit: 2, now: () => 1, createId: () => '1' })
    pushGridFilterHistory(storage, scope, condition('two'), { limit: 2, now: () => 2, createId: () => '2' })
    pushGridFilterHistory(storage, scope, condition('one'), { limit: 2, now: () => 3, createId: () => '3' })
    pushGridFilterHistory(storage, scope, condition('three'), { limit: 2, now: () => 4, createId: () => '4' })

    expect(loadGridFilterHistory(storage, scope, 2).map(item => item.id)).toEqual(['4', '3'])
  })

  it('undoes the newest condition and exposes the previous condition as current', () => {
    const storage = memoryStorage()
    const scope = { connectionId: 'conn', tableKey: 'users' }
    pushGridFilterHistory(storage, scope, condition('first'), { now: () => 1, createId: () => 'first' })
    pushGridFilterHistory(storage, scope, condition('second'), { now: () => 2, createId: () => 'second' })

    const result = undoGridFilterHistory(storage, scope)

    expect(result.removed?.id).toBe('second')
    expect(result.current?.bindings[0].value).toBe('%first%')
    expect(loadGridFilterHistory(storage, scope).map(item => item.id)).toEqual(['first'])
  })

  it('keeps the in-memory result usable when persistence is unavailable', () => {
    const storage: GridFilterHistoryStorage = {
      getItem: () => null,
      setItem: () => { throw new Error('quota') },
      removeItem: () => undefined,
    }
    const scope = { connectionId: 'conn', tableKey: 'users' }

    expect(() => pushGridFilterHistory(storage, scope, condition('offline'), { createId: () => 'offline' })).not.toThrow()
    expect(pushGridFilterHistory(storage, scope, condition('offline'), { createId: () => 'offline' })).toHaveLength(1)
  })

  it('removes corrupt state and degrades to an empty history', () => {
    const storage = memoryStorage()
    const scope = { connectionId: 'conn', tableKey: 'users' }
    const key = buildGridFilterHistoryStorageKey(scope)
    storage.values.set(key, '{broken')

    expect(loadGridFilterHistory(storage, scope)).toEqual([])
    expect(storage.values.has(key)).toBe(false)
  })
})
