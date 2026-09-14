import { describe, expect, it } from 'vitest'
import { searchMetadata } from '../composables/useMetadataSearch'

describe('metadata search', () => {
  const scope = { connId: 1, database: 'app', schema: 'public' }
  it('searches all loaded categories and caps results in current scope', () => {
    const result = searchMetadata({
      tables: ['before', 'orders_201'], views: ['v_orders'],
      functions: [{ name: 'fn_orders' } as any], procedures: [{ name: 'proc_orders' } as any],
      packages: [{ name: 'pkg_orders' } as any], triggers: ['trg_orders']
    }, 'orders', scope, 4)
    expect(result).toHaveLength(4)
    expect(result.map(item => item.kind)).toEqual(['table', 'view', 'function', 'procedure'])
    expect(result.every(item => item.connId === 1 && item.database === 'app' && item.schema === 'public')).toBe(true)
  })
  it('does not return stale or blank queries', () => {
    expect(searchMetadata({ tables: ['orders'], views: [], functions: [], procedures: [], packages: [], triggers: [] }, '   ', scope)).toEqual([])
  })
})


import { effectScope, ref } from 'vue'
import { vi } from 'vitest'
import { useMetadataSearch } from '../composables/useMetadataSearch'

it('debounces input, ignores stale scope results, and retries errors', async () => {
  vi.useFakeTimers()
  const owner = effectScope()
  const query = ref('')
  const scope = ref({ connId: 1, database: 'app', schema: 'public' })
  const source = { tables: Array.from({ length: 500 }, (_, i) => 'table_' + i), views: [], functions: [], procedures: [], packages: [], triggers: [] }
  const load = vi.fn().mockResolvedValue(source)
  const search = owner.run(() => useMetadataSearch(query, scope, load))!
  try {
    query.value = 'table_499'
    await vi.advanceTimersByTimeAsync(200)
    expect(search.results.value.map(x => x.name)).toEqual(['table_499'])
    let finish!: (value: typeof source) => void
    load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    query.value = 'table_1'
    await vi.advanceTimersByTimeAsync(200)
    query.value = ''
    expect(search.loading.value).toBe(false)
    finish(source)
    await Promise.resolve()
    expect(search.results.value).toEqual([])
    load.mockRejectedValueOnce(new Error('metadata unavailable'))
    query.value = 'table_499'
    await vi.advanceTimersByTimeAsync(200)
    expect(search.error.value).toBe('metadata unavailable')
    await search.refresh()
    expect(search.error.value).toBeUndefined()
    expect(search.results.value).toHaveLength(1)
    scope.value = { connId: 2, database: 'other', schema: 'audit' }
    expect(search.results.value).toEqual([])
    await vi.advanceTimersByTimeAsync(200)
    expect(search.results.value[0]).toMatchObject({ connId: 2, database: 'other', schema: 'audit' })
  } finally { owner.stop(); vi.useRealTimers() }
})
