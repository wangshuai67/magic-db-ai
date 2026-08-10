import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { DATABASE_CAPABILITY_FEATURE_KEYS } from '../../types/databaseCapability'
import { useDatabaseCapabilitiesStore } from '../../stores/databaseCapabilities'
import { getDatabaseCapabilities } from '../../api/databaseCapabilities'

vi.mock('../../api/databaseCapabilities', () => ({
  getDatabaseCapabilities: vi.fn(),
}))

const mockedGetDatabaseCapabilities = vi.mocked(getDatabaseCapabilities)

function capability(databaseType: string, displayName: string) {
  return {
    databaseType,
    displayName,
    knownType: true,
    schemaStrategy: 'CATALOG_ONLY',
    dialectFamily: 'MYSQL',
    identifierQuote: 'BACKTICK',
    unquotedIdentifierCase: 'PRESERVE',
    features: Object.fromEntries(
      DATABASE_CAPABILITY_FEATURE_KEYS.map((key) => [
        key,
        key === 'ddl'
          ? { supported: false, reason: `${displayName} DDL is disabled.` }
          : { supported: true, reason: null },
      ]),
    ),
  }
}

describe('database capabilities store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockedGetDatabaseCapabilities.mockReset()
  })

  it('deduplicates concurrent startup loads into one request', async () => {
    let release!: (value: unknown) => void
    mockedGetDatabaseCapabilities.mockReturnValueOnce(new Promise((resolve) => {
      release = resolve
    }))
    const store = useDatabaseCapabilitiesStore()

    const first = store.load()
    const second = store.load()
    expect(store.loadState).toBe('loading')
    expect(mockedGetDatabaseCapabilities).toHaveBeenCalledTimes(1)

    release([capability('MYSQL', 'MySQL')])
    await Promise.all([first, second])

    expect(store.loadState).toBe('ready')
    expect(store.hasSnapshot).toBe(true)
    expect(store.resolve('mysql').databaseType).toBe('MYSQL')
  })

  it('normalizes the payload and keeps feature checks fail closed', async () => {
    mockedGetDatabaseCapabilities.mockResolvedValueOnce([
      capability('MYSQL', 'MySQL'),
      null,
      { databaseType: 'FUTURE', displayName: 'Future', knownType: false },
    ])
    const store = useDatabaseCapabilitiesStore()

    await store.load()

    expect(store.supports('MYSQL', 'tableDataEdit')).toBe(true)
    expect(store.supports('MYSQL', 'ddl')).toBe(false)
    expect(store.unsupportedReason('MYSQL', 'ddl')).toBe('MySQL DDL is disabled.')
    expect(store.supports('FUTURE', 'tableDataEdit')).toBe(false)
    expect(store.resolve('FUTURE').knownType).toBe(false)
  })

  it('fails closed when the first manifest response is empty or malformed', async () => {
    mockedGetDatabaseCapabilities.mockResolvedValueOnce([null, {}, 'MYSQL'])
    const store = useDatabaseCapabilitiesStore()

    await store.load()

    expect(store.loadState).toBe('error')
    expect(store.hasSnapshot).toBe(false)
    expect(store.isStale).toBe(false)
    expect(store.loadError).toContain('did not contain any known database type')
    for (const feature of DATABASE_CAPABILITY_FEATURE_KEYS) {
      expect(store.supports('MYSQL', feature)).toBe(false)
    }
  })

  it('retains the last-known-good snapshot when a forced refresh fails', async () => {
    mockedGetDatabaseCapabilities
      .mockResolvedValueOnce([capability('MYSQL', 'MySQL')])
      .mockRejectedValueOnce(new Error('backend unavailable'))
    const store = useDatabaseCapabilitiesStore()

    await store.load()
    const loadedAt = store.lastLoadedAt
    await store.load({ force: true })

    expect(store.loadState).toBe('error')
    expect(store.isStale).toBe(true)
    expect(store.loadError).toBe('backend unavailable')
    expect(store.lastLoadedAt).toBe(loadedAt)
    expect(store.resolve('mysql').knownType).toBe(true)
    expect(store.supports('MYSQL', 'tableDataEdit')).toBe(true)
  })

  it('ignores a late response after reset instead of restoring stale state', async () => {
    let release!: (value: unknown) => void
    mockedGetDatabaseCapabilities.mockReturnValueOnce(new Promise((resolve) => {
      release = resolve
    }))
    const store = useDatabaseCapabilitiesStore()

    const loading = store.load()
    store.reset()
    release([capability('MYSQL', 'MySQL')])
    await loading

    expect(store.loadState).toBe('idle')
    expect(store.hasSnapshot).toBe(false)
    expect(store.lastLoadedAt).toBeNull()
  })
  it('skips a second non-forced load after a ready snapshot and resets deterministically', async () => {
    mockedGetDatabaseCapabilities.mockResolvedValueOnce([capability('MYSQL', 'MySQL')])
    const store = useDatabaseCapabilitiesStore()

    await store.load()
    await store.load()
    expect(mockedGetDatabaseCapabilities).toHaveBeenCalledTimes(1)

    store.reset()
    expect(store.loadState).toBe('idle')
    expect(store.lastLoadedAt).toBeNull()
    expect(store.hasSnapshot).toBe(false)
    expect(store.resolve('MYSQL').knownType).toBe(false)
  })
})
