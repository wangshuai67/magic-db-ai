import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  canWriteTestServerFixture,
  findWritablePersistedDataSource,
  findWritableTestServerEntry,
  loadTestServerInventory,
  matchesTestServerDataSourceIdentity,
  parseTestServerInventory,
} from '../../e2e/helpers/test-server-inventory'

const INVENTORY_PATH = resolve(process.cwd(), '../config/datasources.test-server.json')
const EXPECTED_DATABASE_TYPES = [
  'CockroachDB',
  'Hive',
  'KingbaseES',
  'openGauss',
  'TiDB',
  'DM',
  'OceanBase',
  'StarRocks',
  'TDengine',
  'MONGODB_NATIVE',
  'TimescaleDB',
  'Percona Server for MySQL',
  'MatrixOne',
  'CrateDB',
  'RisingWave',
  'Materialize',
  'GreptimeDB',
  'ScyllaDB',
  'YugabyteDB',
  'Presto',
  'Apache Spark',
  'OrientDB',
  'SQLServer',
] as const

function runtimeEnvironmentFor(source: string): NodeJS.ProcessEnv {
  return Object.fromEntries(
    [...source.matchAll(/\$\{([A-Z_][A-Z0-9_]*)\}/g)]
      .map(match => [match[1], `runtime-only-${match[1].toLowerCase()}`]),
  )
}

function database(password: string) {
  return {
    name: 'test-server-jdbc',
    dbType: 'JDBC Test',
    host: 'test.invalid',
    port: 1234,
    databaseName: 'test',
    username: 'tester',
    password,
  }
}

describe('test server inventory loader', () => {
  it('loads the default committed inventory when configPath is omitted', async () => {
    const source = await readFile(INVENTORY_PATH, 'utf8')
    const entries = await loadTestServerInventory({
      environment: runtimeEnvironmentFor(source),
    })

    expect(entries).toHaveLength(23)
  })

  it('loads the committed 23-entry strict private inventory in declared order', async () => {
    const source = await readFile(INVENTORY_PATH, 'utf8')
    const entries = await loadTestServerInventory({
      configPath: INVENTORY_PATH,
      environment: runtimeEnvironmentFor(source),
    })

    expect(entries).toHaveLength(23)
    expect(entries.map(entry => entry.dbType)).toEqual(EXPECTED_DATABASE_TYPES)
    expect(entries.some(entry => /\$\{[A-Z_][A-Z0-9_]*\}/.test(entry.password ?? ''))).toBe(false)
    const writable = entries.filter(canWriteTestServerFixture)
    expect(writable.map(entry => entry.dbType)).toEqual([
      'Percona Server for MySQL',
      'ScyllaDB',
      'YugabyteDB',
      'Apache Spark',
    ])
    expect(writable.every(entry => entry.serviceSource === 'isolated-test')).toBe(true)
    expect(entries.filter(entry => entry.serviceSource === 'permanent').some(canWriteTestServerFixture)).toBe(false)
    const mongo = entries.find(entry => entry.dbType === 'MONGODB_NATIVE')
    expect(mongo).toMatchObject({
      dbType: 'MONGODB_NATIVE',
      properties: '{"authDatabase":"admin"}',
    })
    expect(mongo).not.toHaveProperty('driverKey')
  })

  it('reads databases only and leaves six dedicated Native services to their runner', async () => {
    const source = await readFile(INVENTORY_PATH, 'utf8')
    const document = JSON.parse(source) as { nativeServices: Array<{ dbType: string }> }
    const entries = parseTestServerInventory(source, runtimeEnvironmentFor(source))
    const inventoryTypes = new Set(entries.map(entry => entry.dbType))

    expect(document.nativeServices).toHaveLength(6)
    expect(document.nativeServices.map(entry => entry.dbType)).toEqual([
      'Qdrant',
      'Milvus',
      'Weaviate',
      'ChromaDB',
      'Apache Pulsar',
      'Apache RocketMQ',
    ])
    expect(document.nativeServices.some(entry => inventoryTypes.has(entry.dbType))).toBe(false)
  })

  it.each([
    undefined,
    'template',
    'STRICT',
  ])('rejects inventoryMode=%s instead of inferring strict inventory', inventoryMode => {
    const source = JSON.stringify({
      ...(inventoryMode === undefined ? {} : { inventoryMode }),
      databases: [database('')],
    })

    expect(() => parseTestServerInventory(source, {})).toThrow('inventoryMode=strict')
  })

  it('authorizes fixture writes only when all three declarations are explicit', () => {
    const base = database('')
    const isolated = { ...base, serviceSource: 'isolated-test' as const }

    expect(canWriteTestServerFixture({ ...isolated, ownership: 'TEST_OWNED', writeFixture: true })).toBe(true)
    expect(canWriteTestServerFixture({ ...base, ownership: 'TEST_OWNED', writeFixture: true })).toBe(false)
    expect(canWriteTestServerFixture({ ...isolated, ownership: 'TEST_OWNED' })).toBe(false)
    expect(canWriteTestServerFixture({ ...isolated, writeFixture: true })).toBe(false)
    expect(canWriteTestServerFixture({ ...isolated, ownership: 'TEST_OWNED', writeFixture: false })).toBe(false)
  })

  it('matches complete runtime identity and can optionally require the persisted name', () => {
    const entry = {
      ...database(''),
      serviceSource: 'isolated-test' as const,
      properties: '{"localDatacenter":"dc1"}',
    }
    const runtime = { ...entry, name: 'temporary-copy' }

    expect(matchesTestServerDataSourceIdentity(entry, runtime)).toBe(true)
    expect(matchesTestServerDataSourceIdentity(entry, runtime, { includeName: true })).toBe(false)
    for (const mismatch of [
      { dbType: 'Other' },
      { host: 'other.invalid' },
      { port: 4321 },
      { databaseName: 'other' },
      { properties: '{}' },
    ]) {
      expect(matchesTestServerDataSourceIdentity(entry, { ...runtime, ...mismatch })).toBe(false)
    }
  })

  it('finds one fully authorized entry and rejects ambiguous matches', () => {
    const writable = {
      ...database(''),
      serviceSource: 'isolated-test' as const,
      ownership: 'TEST_OWNED' as const,
      writeFixture: true,
    }
    const readOnly = { ...database(''), name: 'read-only' }
    const persisted = { ...writable }

    expect(findWritableTestServerEntry([readOnly, writable], {
      name: writable.name,
    })).toBe(writable)
    expect(findWritableTestServerEntry([writable], {
      dataSource: persisted,
      includeName: true,
    })).toBe(writable)
    expect(findWritableTestServerEntry([writable], {
      dataSource: { ...persisted, host: 'other.invalid' },
      includeName: true,
    })).toBeUndefined()
    expect(findWritablePersistedDataSource(
      [writable],
      [{ ...persisted, id: 31 }, { ...persisted, id: 32, host: 'other.invalid' }],
    )?.id).toBe(31)
    expect(() => findWritablePersistedDataSource(
      [writable],
      [{ ...persisted, id: 31 }, { ...persisted, id: 32 }],
    )).toThrow('必须唯一')
    expect(findWritableTestServerEntry([readOnly])).toBeUndefined()
    expect(() => findWritableTestServerEntry([
      writable,
      { ...writable, name: 'second' },
    ])).toThrow('必须唯一')
  })

  it('validates write authorization fields and their relationship', () => {
    const invalidOwnership = JSON.stringify({
      inventoryMode: 'strict',
      databases: [{ ...database(''), ownership: 'SHARED' }],
    })
    const invalidWriteFlag = JSON.stringify({
      inventoryMode: 'strict',
      databases: [{ ...database(''), writeFixture: 'yes' }],
    })
    const invalidServiceSource = JSON.stringify({
      inventoryMode: 'strict',
      databases: [{ ...database(''), serviceSource: 'temporary' }],
    })
    const incompleteWriteGrant = JSON.stringify({
      inventoryMode: 'strict',
      databases: [{ ...database(''), serviceSource: 'isolated-test', writeFixture: true }],
    })
    const duplicateName = JSON.stringify({
      inventoryMode: 'strict',
      databases: [database(''), database('')],
    })

    expect(() => parseTestServerInventory(invalidOwnership, {})).toThrow('ownership')
    expect(() => parseTestServerInventory(invalidWriteFlag, {})).toThrow('writeFixture')
    expect(() => parseTestServerInventory(invalidServiceSource, {})).toThrow('serviceSource')
    expect(() => parseTestServerInventory(incompleteWriteGrant, {})).toThrow('必须同时声明')
    expect(() => parseTestServerInventory(duplicateName, {})).toThrow('重复 name')
  })

  it('resolves credential placeholders from the supplied runtime environment', () => {
    const source = JSON.stringify({
      inventoryMode: 'strict',
      databases: [database('${TEST_SERVER_PASSWORD}')],
      nativeServices: [{ dbType: 'Qdrant' }],
    })

    const entries = parseTestServerInventory(source, {
      TEST_SERVER_PASSWORD: 'runtime-only-secret',
    })

    expect(entries).toHaveLength(1)
    expect(entries[0].password).toBe('runtime-only-secret')
    expect(source).toContain('${TEST_SERVER_PASSWORD}')
  })

  it('falls back to the committed config/e2e.env when MAGIC_TEST_CONFIG_FILE is unset', async () => {
    const configPath = resolve(process.cwd(), '.tmp', 'test-server-inventory-fallback.json')
    await mkdir(resolve(process.cwd(), '.tmp'), { recursive: true })
    await writeFile(configPath, JSON.stringify({
      inventoryMode: 'strict',
      databases: [database('${MAGIC_TEST_SERVER_KINGBASEES_PASSWORD}')],
    }), 'utf8')

    try {
      const entries = await loadTestServerInventory({ configPath, environment: {} })

      expect(entries[0].password).toBe('Admin@130')
    } finally {
      await rm(configPath, { force: true })
    }
  })

  it('still prefers an explicitly configured MAGIC_TEST_CONFIG_FILE over the fallback', async () => {
    const envPath = resolve(process.cwd(), '.tmp', 'test-server-inventory-explicit.env')
    const configPath = resolve(process.cwd(), '.tmp', 'test-server-inventory-explicit.json')
    await mkdir(resolve(process.cwd(), '.tmp'), { recursive: true })
    await writeFile(envPath, 'MAGIC_TEST_SERVER_KINGBASEES_PASSWORD=explicit-file-value\n', 'utf8')
    await writeFile(configPath, JSON.stringify({
      inventoryMode: 'strict',
      databases: [database('${MAGIC_TEST_SERVER_KINGBASEES_PASSWORD}')],
    }), 'utf8')

    try {
      const entries = await loadTestServerInventory({
        configPath,
        environment: { MAGIC_TEST_CONFIG_FILE: envPath },
      })

      expect(entries[0].password).toBe('explicit-file-value')
    } finally {
      await rm(envPath, { force: true })
      await rm(configPath, { force: true })
    }
  })

  it('can preserve unresolved references only when a read-only caller explicitly opts in', () => {
    const source = JSON.stringify({
      inventoryMode: 'strict',
      databases: [database('${MISSING_PASSWORD}')],
    })

    const entries = parseTestServerInventory(source, {}, {
      allowUnresolvedRuntimeReferences: true,
    })

    expect(entries[0].password).toBe('${MISSING_PASSWORD}')
  })

  it('fails on missing environment variables without echoing credentials or writing console output', () => {
    const spies = [
      vi.spyOn(console, 'log').mockImplementation(() => undefined),
      vi.spyOn(console, 'info').mockImplementation(() => undefined),
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
    ]
    const source = JSON.stringify({
      inventoryMode: 'strict',
      databases: [
        database('${PRESENT_PASSWORD}'),
        { ...database('${MISSING_PASSWORD}'), name: 'missing-credential' },
      ],
    })

    let failure: unknown
    let wroteToConsole = false
    try {
      parseTestServerInventory(source, {
        PRESENT_PASSWORD: 'must-not-appear-in-errors',
      })
    } catch (error) {
      failure = error
    } finally {
      wroteToConsole = spies.some(spy => spy.mock.calls.length > 0)
      for (const spy of spies) spy.mockRestore()
    }

    expect(failure).toBeInstanceOf(Error)
    const message = (failure as Error).message
    expect(message).toContain('MISSING_PASSWORD')
    expect(message).not.toContain('${MISSING_PASSWORD}')
    expect(message).not.toContain('must-not-appear-in-errors')
    expect(wroteToConsole).toBe(false)
  })
})
