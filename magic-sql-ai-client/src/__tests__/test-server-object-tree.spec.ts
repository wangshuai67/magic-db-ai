import type { APIRequestContext } from '@playwright/test'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  apiEvictMetadataCache: vi.fn(),
  apiExecuteSelect: vi.fn(),
  apiExecuteSql: vi.fn(),
  apiGetDatabases: vi.fn(),
  apiGetTables: vi.fn(),
  apiGetViews: vi.fn(),
  apiMongoGetCollections: vi.fn(),
  apiMongoGetDatabases: vi.fn(),
}))

vi.mock('../../e2e/helpers/api-helpers', () => api)

import {
  buildIsolatedObjectFixturePlan,
  buildTestServerObjectTreeTargets,
  prioritizeObjectScopes,
  type TestServerConnection,
} from '../../e2e/helpers/test-server-object-tree'

const request = {} as APIRequestContext

function connection(partial: Partial<TestServerConnection> = {}): TestServerConnection {
  return {
    id: 51,
    name: 'test-server-fixture',
    dbType: 'ScyllaDB',
    host: 'test.invalid',
    port: 9042,
    databaseName: 'system',
    serviceSource: 'isolated-test',
    ownership: 'TEST_OWNED',
    writeFixture: true,
    ...partial,
  }
}

describe('test server object tree helper', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    api.apiExecuteSql.mockResolvedValue(undefined)
    api.apiEvictMetadataCache.mockResolvedValue(undefined)
    api.apiGetDatabases.mockResolvedValue([])
    api.apiGetTables.mockResolvedValue([])
  })

  it('prioritizes configured and user scopes without dropping system fallback scopes', () => {
    expect(prioritizeObjectScopes(
      ['pg_catalog', 'public', 'coverage', 'information_schema'],
      'coverage',
    )).toEqual(['coverage', 'public', 'pg_catalog', 'information_schema'])
  })

  it('builds a typed direct-child chain for relational table and meta nodes', () => {
    const targets = buildTestServerObjectTreeTargets('test-server-yugabytedb', {
      strategy: 'CATALOG_THEN_SCHEMA',
      databaseName: 'yugabyte',
      schemaName: 'magic_ot_run1',
      folderKind: 'tables',
      folderName: /^表/,
      leafKind: 'table',
      leafName: 'rows_run1',
      metaName: '列',
    })

    expect(targets.schema).toMatchObject({
      type: 'schema',
      parentNames: ['test-server-yugabytedb', 'yugabyte'],
      parentTypes: ['connection', 'database'],
    })
    expect(targets.folder).toMatchObject({
      type: 'folder',
      folderKind: 'tables',
      parentTypes: ['connection', 'database', 'schema'],
    })
    expect(targets.meta).toMatchObject({
      type: 'meta',
      parentNames: [
        'test-server-yugabytedb',
        'yugabyte',
        'magic_ot_run1',
        /^表/,
        'rows_run1',
      ],
      parentTypes: ['connection', 'database', 'schema', 'folder', 'table'],
    })
  })

  it('uses Mongo collection folder, table leaf and meta contracts', () => {
    const targets = buildTestServerObjectTreeTargets('test-server-mongodb', {
      strategy: 'MONGO_NATIVE',
      databaseName: 'app',
      folderKind: 'tables',
      folderName: /^集合/,
      leafKind: 'collection',
      leafName: 'orders',
      metaName: '索引',
    })

    expect(targets.folder.folderKind).toBe('tables')
    expect(targets.leaf.type).toBe('table')
    expect(targets.meta?.type).toBe('meta')
  })

  it('rejects permanent, unowned and unsupported fixture writes before any API call', () => {
    expect(() => buildIsolatedObjectFixturePlan(request, connection({ serviceSource: 'permanent' }), 'run-1'))
      .toThrow('空对象树不可造数')
    expect(() => buildIsolatedObjectFixturePlan(request, connection({ writeFixture: false }), 'run-1'))
      .toThrow('空对象树不可造数')
    expect(() => buildIsolatedObjectFixturePlan(request, connection({ dbType: 'GreptimeDB' }), 'run-1'))
      .toThrow('没有完整的方言创建/清理 adapter')
  })

  it.each([
    ['Percona Server for MySQL', 'magic_test'],
    ['ScyllaDB', 'system'],
    ['YugabyteDB', 'yugabyte'],
    ['Apache Spark', 'default'],
  ])('builds a run-unique non-system fixture scope for %s', (dbType, databaseName) => {
    const plan = buildIsolatedObjectFixturePlan(
      request,
      connection({ dbType, databaseName }),
      '2026-09-01_abc-123',
    )

    expect(plan.tableName).toMatch(/^rows_[a-z0-9]+$/)
    if (dbType === 'YugabyteDB') {
      expect(plan.databaseName).toBe('yugabyte')
      expect(plan.schemaName).toMatch(/^magic_ot_[a-z0-9]+$/)
    } else if (dbType === 'Percona Server for MySQL') {
      expect(plan.databaseName).toBe('magic_test')
      expect(plan.schemaName).toBeUndefined()
    } else {
      expect(plan.databaseName).toMatch(/^magic_ot_[a-z0-9]+$/)
      expect(plan.databaseName).not.toBe(databaseName)
    }
  })

  it('creates and strictly removes a run-unique Percona table in magic_test', async () => {
    api.apiExecuteSelect
      .mockResolvedValueOnce({ data: [{ fixture_rows: 2 }] })
      .mockResolvedValueOnce({ data: [{ residual: 0 }] })
    const plan = buildIsolatedObjectFixturePlan(
      request,
      connection({ dbType: 'Percona Server for MySQL', databaseName: 'magic_test' }),
      'percona-run-1',
    )

    await plan.create()
    await plan.cleanup()
    await plan.verifyRemoved()

    const sql = api.apiExecuteSql.mock.calls.map(([, payload]) => payload.sql)
    expect(sql).toEqual([
      'CREATE TABLE `magic_test`.`rows_perconarun1` (id int PRIMARY KEY, label varchar(20) NOT NULL)',
      "INSERT INTO `magic_test`.`rows_perconarun1` (id, label) VALUES (1, 'alpha'), (2, 'beta')",
      'DROP TABLE IF EXISTS `magic_test`.`rows_perconarun1`',
    ])
    expect(sql.some(statement => /CREATE DATABASE/i.test(statement))).toBe(false)
    expect(api.apiGetTables).toHaveBeenCalledWith(request, 51, 'magic_test')
  })

  it('creates Spark fixture rows with CTAS from the default connection', async () => {
    api.apiExecuteSelect.mockResolvedValueOnce({ data: [{ fixture_rows: 2 }] })
    const plan = buildIsolatedObjectFixturePlan(
      request,
      connection({ dbType: 'Apache Spark', databaseName: 'default' }),
      'spark-run-1',
    )

    await plan.create()
    await plan.cleanup()

    const calls = api.apiExecuteSql.mock.calls.map(([, payload]) => payload)
    expect(calls.map(payload => payload.sql)).toEqual([
      'CREATE DATABASE magic_ot_sparkrun1',
      "CREATE TABLE magic_ot_sparkrun1.rows_sparkrun1 USING PARQUET AS SELECT * FROM VALUES (1, 'alpha'), (2, 'beta') AS fixture(id, label)",
      'DROP TABLE IF EXISTS magic_ot_sparkrun1.rows_sparkrun1',
      'DROP DATABASE IF EXISTS magic_ot_sparkrun1 CASCADE',
    ])
    expect(calls.every(payload => payload.databaseName === 'default')).toBe(true)
    expect(calls.some(payload => /^INSERT\b/i.test(payload.sql))).toBe(false)
    expect(api.apiExecuteSelect).toHaveBeenCalledWith(request, expect.objectContaining({
      databaseName: 'default',
      sql: 'SELECT count(*) AS fixture_rows FROM magic_ot_sparkrun1.rows_sparkrun1',
    }))
  })
})
