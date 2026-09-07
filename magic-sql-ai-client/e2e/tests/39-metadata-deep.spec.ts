/**
 * E2E 测试：元数据操作深度验证
 *
 * 覆盖：
 * - 数据库/表/视图列表查询
 * - 表详情和外键关系
 * - DDL 导出验证
 * - Schema Hint API（Monaco 补全）
 * - 元数据缓存清除
 * - 存储过程/函数/触发器元数据
 * - 多数据库类型适配
 */

import { test, expect, type APIRequestContext } from '../fixtures/authenticated.fixture'
import {
  apiExecuteSql,
  apiGetDataSourceList,
  type SqlResult,
} from '../helpers/api-helpers'
import {
  runCleanupActions,
  runSuccessfulCleanup,
  type CleanupAction,
} from '../helpers/cleanup-helpers'

const TARGET_DATASOURCE_ID = 1
const TARGET_DATABASE_NAME = 'testdata'
const RUN_ID = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
const OBJECT_PREFIX = `mdb_e2e_${RUN_ID}`

interface TestContext {
  dsId: number
  dbName: string
  objectPrefix: string
  testTable: string
  viewName: string
  ddlViewName: string
  parentTable: string
  childTable: string
}

async function assertTargetDataSource(request: APIRequestContext) {
  const dataSources = await apiGetDataSourceList(request)
  const target = dataSources.find(dataSource => dataSource.id === TARGET_DATASOURCE_ID)
  if (!target) throw new Error(`Target datasource ${TARGET_DATASOURCE_ID} not found`)
  if (target.dbType.toUpperCase() !== 'MYSQL' || target.databaseName !== TARGET_DATABASE_NAME) {
    throw new Error(`Datasource ${TARGET_DATASOURCE_ID} must be MYSQL/${TARGET_DATABASE_NAME}`)
  }
}

async function executeSqlOrThrow(
  request: APIRequestContext,
  ctx: Pick<TestContext, 'dsId' | 'dbName'>,
  sql: string,
  operation: string,
): Promise<SqlResult> {
  const result = await apiExecuteSql(request, {
    dataSourceId: ctx.dsId,
    databaseName: ctx.dbName,
    sql,
  })
  if (!result.success) throw new Error(`${operation} returned success=false: ${result.message || 'no message'}`)
  return result
}

async function evictMetadataCache(request: APIRequestContext, ctx: TestContext) {
  const response = await request.post('/api/metadata/cache/evict', {
    params: { dataSourceId: ctx.dsId },
  })
  const result = await response.json()
  if (!response.ok() || result.code !== 200) {
    throw new Error(`Evict metadata cache failed: HTTP ${response.status()}, code=${String(result.code)}`)
  }
}

function assertOwnedDatabaseName(ctx: TestContext, databaseName: string) {
  const expected = `${ctx.objectPrefix}_db`
  if (databaseName !== expected || databaseName === ctx.dbName || !/^mdb_e2e_\d+_[a-z0-9]{8}_db$/.test(databaseName)) {
    throw new Error(`Refusing database operation outside this run: ${databaseName}`)
  }
}

async function getMetadataDatabaseNames(request: APIRequestContext, ctx: TestContext): Promise<string[]> {
  const response = await request.get('/api/metadata/databases', {
    params: { dataSourceId: ctx.dsId },
  })
  const result = await response.json()
  if (!response.ok() || result.code !== 200 || !Array.isArray(result.data)) {
    throw new Error(`Get metadata databases failed: HTTP ${response.status()}, code=${String(result.code)}`)
  }
  return result.data as string[]
}

async function assertDatabasePresence(
  request: APIRequestContext,
  ctx: TestContext,
  databaseName: string,
  expected: boolean,
) {
  assertOwnedDatabaseName(ctx, databaseName)
  await expect.poll(async () => {
    await evictMetadataCache(request, ctx)
    const metadataNames = await getMetadataDatabaseNames(request, ctx)
    const catalog = await executeSqlOrThrow(
      request,
      ctx,
      `SELECT SCHEMA_NAME AS database_name
         FROM information_schema.SCHEMATA
        WHERE SCHEMA_NAME = '${databaseName}'`,
      `verify database catalog state for ${databaseName}`,
    )
    return {
      metadata: metadataNames.includes(databaseName),
      catalog: catalog.data.length === 1,
    }
  }, {
    timeout: 15_000,
    intervals: [250, 500, 1_000],
    message: `Waiting for database ${databaseName} presence=${expected}`,
  }).toEqual({ metadata: expected, catalog: expected })
}

async function assertNoCatalogResidue(request: APIRequestContext, ctx: TestContext) {
  const prefixLength = ctx.objectPrefix.length
  const result = await executeSqlOrThrow(
    request,
    ctx,
    `SELECT TABLE_TYPE AS object_type, TABLE_NAME AS object_name
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = '${ctx.dbName}'
        AND LEFT(TABLE_NAME, ${prefixLength}) = '${ctx.objectPrefix}'
      UNION ALL
     SELECT ROUTINE_TYPE AS object_type, ROUTINE_NAME AS object_name
       FROM information_schema.ROUTINES
      WHERE ROUTINE_SCHEMA = '${ctx.dbName}'
        AND LEFT(ROUTINE_NAME, ${prefixLength}) = '${ctx.objectPrefix}'
      UNION ALL
     SELECT 'TRIGGER' AS object_type, TRIGGER_NAME AS object_name
       FROM information_schema.TRIGGERS
      WHERE TRIGGER_SCHEMA = '${ctx.dbName}'
        AND LEFT(TRIGGER_NAME, ${prefixLength}) = '${ctx.objectPrefix}'`,
    'verify metadata catalog residue',
  )
  if (result.data.length > 0) {
    const residues = result.data.map(row => `${String(row.object_type)}:${String(row.object_name)}`)
    throw new Error(`Metadata catalog residue found: ${residues.join(', ')}`)
  }
}

function dropTableAction(request: APIRequestContext, ctx: TestContext, tableName: string): CleanupAction {
  return {
    label: `drop table ${tableName}`,
    run: () => runSuccessfulCleanup(`drop table ${tableName}`, () => apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `DROP TABLE IF EXISTS \`${tableName}\``,
    })),
  }
}

function dropViewAction(request: APIRequestContext, ctx: TestContext, viewName: string): CleanupAction {
  return {
    label: `drop view ${viewName}`,
    run: () => runSuccessfulCleanup(`drop view ${viewName}`, () => apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `DROP VIEW IF EXISTS \`${viewName}\``,
    })),
  }
}

async function withLifoCleanup(
  context: string,
  body: () => Promise<void>,
  cleanupActions: readonly CleanupAction[],
) {
  let primaryError: unknown
  try {
    await body()
  } catch (error) {
    primaryError = error
  } finally {
    let cleanupError: unknown
    try {
      await runCleanupActions(cleanupActions, context)
    } catch (error) {
      cleanupError = error
    }

    if (primaryError && cleanupError) {
      throw new AggregateError([primaryError, cleanupError], `${context} failed and cleanup also failed`)
    }
    if (cleanupError) throw cleanupError
    if (primaryError) throw primaryError
  }
}

async function cleanupTestEnv(request: APIRequestContext, ctx: TestContext) {
  await runCleanupActions([
    dropViewAction(request, ctx, ctx.ddlViewName),
    dropTableAction(request, ctx, ctx.childTable),
    dropTableAction(request, ctx, ctx.parentTable),
    dropViewAction(request, ctx, ctx.viewName),
    dropTableAction(request, ctx, ctx.testTable),
    {
      label: `evict metadata cache for datasource ${ctx.dsId}`,
      run: () => evictMetadataCache(request, ctx),
    },
    {
      label: `verify zero catalog residue for ${ctx.objectPrefix}`,
      run: () => assertNoCatalogResidue(request, ctx),
    },
  ], 'metadata deep suite')
}

async function prepareTestEnv(request: APIRequestContext): Promise<TestContext> {
  const ctx: TestContext = {
    dsId: TARGET_DATASOURCE_ID,
    dbName: TARGET_DATABASE_NAME,
    objectPrefix: OBJECT_PREFIX,
    testTable: `${OBJECT_PREFIX}_meta`,
    viewName: `${OBJECT_PREFIX}_view`,
    ddlViewName: `${OBJECT_PREFIX}_ddl_view`,
    parentTable: `${OBJECT_PREFIX}_parent`,
    childTable: `${OBJECT_PREFIX}_child`,
  }
  let setupError: unknown

  try {
    await executeSqlOrThrow(request, ctx, `CREATE TABLE \`${ctx.testTable}\` (
      id INT PRIMARY KEY AUTO_INCREMENT,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(255) UNIQUE,
      age INT,
      status ENUM('active', 'inactive') DEFAULT 'active',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_name (name),
      INDEX idx_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='E2E测试表'`, 'create metadata table')
    await evictMetadataCache(request, ctx)
    return ctx
  } catch (error) {
    setupError = error
    throw error
  } finally {
    if (setupError) {
      try {
        await cleanupTestEnv(request, ctx)
      } catch (cleanupError) {
        throw new AggregateError([setupError, cleanupError], 'Metadata setup failed and cleanup also failed')
      }
    }
  }
}

test.describe('元数据操作 - 深度验证', () => {
  test.slow()

  let ctx!: TestContext
  let envPrepared = false

  test.beforeAll(async ({ request }) => {
    await assertTargetDataSource(request)
    ctx = await prepareTestEnv(request)
    envPrepared = true
  })

  test.afterAll(async ({ request }) => {
    if (envPrepared) await cleanupTestEnv(request, ctx)
  })

  test('数据库列表 - 查询和验证', async ({ request }) => {
    const response = await request.get('/api/metadata/databases', {
      params: {
        dataSourceId: ctx.dsId,
      },
    })

    expect(response.ok()).toBeTruthy()
    const result = await response.json()

    expect(result.code).toBe(200)
    expect(result.data).toBeDefined()
    expect(Array.isArray(result.data)).toBeTruthy()

    // 应该包含测试数据库
    const databases = result.data as string[]
    expect(databases).toContain(ctx.dbName)
    expect(databases.length).toBeGreaterThan(0)
  })

  test('表列表 - 查询和结构验证', async ({ request }) => {
    const response = await request.get('/api/metadata/tables', {
      params: {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
      },
    })

    expect(response.ok()).toBeTruthy()
    const result = await response.json()

    expect(result.code).toBe(200)
    expect(Array.isArray(result.data)).toBeTruthy()

    // /api/metadata/tables 返回 List<String>，只有表名
    const tables = result.data as string[]
    expect(tables).toContain(ctx.testTable)
    expect(tables.length).toBeGreaterThan(0)
  })

  test('表详情 - 完整结构验证', async ({ request }) => {
    const response = await request.get('/api/metadata/table-detail', {
      params: {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
        tableName: ctx.testTable,
      },
    })

    expect(response.ok()).toBeTruthy()
    const result = await response.json()

    expect(result.code).toBe(200)
    expect(result.data).toBeDefined()

    const detail = result.data

    // 验证表注释
    expect(detail.tableComment).toContain('E2E测试表')

    // 验证列信息
    expect(detail.columns).toBeDefined()
    expect(Array.isArray(detail.columns)).toBeTruthy()
    expect(detail.columns.length).toBe(6) // id, name, email, age, status, created_at

    // 验证主键列（backend ColumnVO 用 primaryKey boolean，不是 key='PRI'）
    const idColumn = detail.columns.find((c: any) => c.columnName === 'id')
    expect(idColumn).toBeDefined()
    expect(idColumn.primaryKey).toBe(true)
    expect(idColumn.autoIncrement).toBe(true)

    // 验证非空列
    const nameColumn = detail.columns.find((c: any) => c.columnName === 'name')
    expect(nameColumn).toBeDefined()
    expect(nameColumn.nullable).toBe(false)

    // 验证可空列
    const emailColumn = detail.columns.find((c: any) => c.columnName === 'email')
    expect(emailColumn).toBeDefined()
    expect(emailColumn.nullable).toBe(true)

    // 验证索引信息（后端字段是 indices 不是 indexes）
    expect(detail.indices).toBeDefined()
    expect(Array.isArray(detail.indices)).toBeTruthy()

    const nameIndex = detail.indices.find((idx: any) => idx.indexName === 'idx_name')
    expect(nameIndex).toBeDefined()
    expect(nameIndex.columnNames).toContain('name')

    // 验证外键（本测试表没有外键）
    expect(detail.foreignKeys).toBeDefined()
    expect(Array.isArray(detail.foreignKeys)).toBeTruthy()
  })

  test('Schema Hint - Monaco 补全数据', async ({ request }) => {
    const response = await request.get('/api/metadata/schema-hint', {
      params: {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
      },
    })

    expect(response.ok()).toBeTruthy()
    const result = await response.json()

    expect(result.code).toBe(200)
    expect(result.data).toBeDefined()

    const hint = result.data

    // 大库仍全量返回表名；列信息只加载前 200 张表，其余由 Monaco 按需懒加载。
    expect(hint.tables).toBeDefined()
    expect(Array.isArray(hint.tables)).toBeTruthy()
    expect(hint.tables.length).toBeGreaterThan(200)
    const testTableIndex = hint.tables.indexOf(ctx.testTable)
    expect(testTableIndex).toBeGreaterThanOrEqual(0)

    expect(hint.columns).toBeDefined()
    expect(hint.columns[ctx.testTable]).toBeDefined()
    expect(Array.isArray(hint.columns[ctx.testTable])).toBeTruthy()
    if (testTableIndex < 200) {
      expect(hint.columns[ctx.testTable]).toHaveLength(6)
      expect(hint.columns[ctx.testTable]).toContain('id')
      expect(hint.columns[ctx.testTable]).toContain('name')
    } else {
      expect(hint.columns[ctx.testTable]).toEqual([])
    }
  })

  test('DDL 导出 - 单表验证', async ({ request }) => {
    const response = await request.get('/api/metadata/ddl/table', {
      params: {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
        tableName: ctx.testTable,
      },
    })

    expect(response.ok()).toBeTruthy()
    const result = await response.json()

    expect(result.code).toBe(200)
    expect(result.data).toBeDefined()
    expect(typeof result.data).toBe('string')

    const ddl = result.data as string

    // 验证 DDL 内容完整性
    expect(ddl).toContain('CREATE TABLE')
    expect(ddl).toContain(ctx.testTable)
    expect(ddl).toContain('`id`')
    expect(ddl).toContain('`name`')
    expect(ddl).toContain('`email`')
    expect(ddl).toContain('PRIMARY KEY')
    expect(ddl).toContain('UNIQUE')
    expect(ddl).toMatch(/\b(?:INDEX|KEY)\s+`?idx_name`?\s*\(/)
    expect(ddl).toMatch(/\b(?:INDEX|KEY)\s+`?idx_status`?\s*\(/)

    // 验证注释
    expect(ddl).toContain('COMMENT')
    expect(ddl).toContain('E2E测试表')
  })

  test('DDL 导出 - 全库验证', async ({ request }) => {
    const response = await request.get('/api/metadata/ddl/database', {
      params: {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
      },
    })

    expect(response.ok()).toBeTruthy()
    const result = await response.json()

    expect(result.code).toBe(200)
    expect(result.data).toBeDefined()
    expect(typeof result.data).toBe('string')

    const ddl = result.data as string

    // 全库导出应该包含多个表的 DDL
    expect(ddl).toContain('CREATE TABLE')
    expect(ddl.length).toBeGreaterThan(500) // 全库 DDL 应该比较长
  })

  test('视图列表 - 查询验证', async ({ request }) => {
    await withLifoCleanup('metadata view-list test', async () => {
      await executeSqlOrThrow(
        request,
        ctx,
        `CREATE VIEW \`${ctx.viewName}\` AS SELECT id, name FROM \`${ctx.testTable}\``,
        'create metadata list view',
      )

      const response = await request.get('/api/metadata/views', {
        params: {
          dataSourceId: ctx.dsId,
          databaseName: ctx.dbName,
        },
      })

      expect(response.ok()).toBeTruthy()
      const result = await response.json()
      expect(result.code).toBe(200)
      expect(Array.isArray(result.data)).toBeTruthy()

      const views = result.data as string[]
      expect(views).toContain(ctx.viewName)
    }, [dropViewAction(request, ctx, ctx.viewName)])
  })

  test('存储过程列表 - 查询验证', async ({ request }) => {
    const response = await request.get('/api/metadata/procedures', {
      params: {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
      },
    })

    expect(response.ok()).toBeTruthy()
    const result = await response.json()

    expect(result.code).toBe(200)
    expect(Array.isArray(result.data)).toBeTruthy()

    // 可能为空数组（测试数据库没有存储过程）— 返回 List<String>
    const procedures = result.data as string[]
    expect(procedures).toBeDefined()
  })

  test('函数列表 - 查询验证', async ({ request }) => {
    const response = await request.get('/api/metadata/functions', {
      params: {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
      },
    })

    expect(response.ok()).toBeTruthy()
    const result = await response.json()

    expect(result.code).toBe(200)
    expect(Array.isArray(result.data)).toBeTruthy()

    // 返回 List<String>
    const functions = result.data as string[]
    expect(functions).toBeDefined()
  })

  test('触发器列表 - 查询验证', async ({ request }) => {
    const response = await request.get('/api/metadata/triggers', {
      params: {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
      },
    })

    expect(response.ok()).toBeTruthy()
    const result = await response.json()

    expect(result.code).toBe(200)
    expect(Array.isArray(result.data)).toBeTruthy()

    // 返回 List<String>
    const triggers = result.data as string[]
    expect(triggers).toBeDefined()
  })

  test('元数据缓存清除 - 验证', async ({ request }) => {
    // 先查询一次（触发缓存）
    await request.get('/api/metadata/tables', {
      params: {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
      },
    })

    // 清除缓存
    const response = await request.post('/api/metadata/cache/evict', {
      params: {
        dataSourceId: ctx.dsId,
      },
    })

    expect(response.ok()).toBeTruthy()
    const result = await response.json()

    expect(result.code).toBe(200)

    // 再次查询（应该从数据库重新加载）
    const response2 = await request.get('/api/metadata/tables', {
      params: {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
      },
    })

    expect(response2.ok()).toBeTruthy()
    const result2 = await response2.json()

    expect(result2.code).toBe(200)
    expect(Array.isArray(result2.data)).toBeTruthy()
  })

  test('外键关系 - 创建和验证', async ({ request }) => {
    await withLifoCleanup('metadata foreign-key test', async () => {
      await executeSqlOrThrow(request, ctx, `CREATE TABLE \`${ctx.parentTable}\` (
        id INT PRIMARY KEY,
        name VARCHAR(100)
      )`, 'create metadata parent table')

      await executeSqlOrThrow(request, ctx, `CREATE TABLE \`${ctx.childTable}\` (
        id INT PRIMARY KEY,
        parent_id INT,
        FOREIGN KEY (parent_id) REFERENCES \`${ctx.parentTable}\`(id)
      )`, 'create metadata child table')

      const response = await request.get('/api/metadata/table-detail', {
        params: {
          dataSourceId: ctx.dsId,
          databaseName: ctx.dbName,
          tableName: ctx.childTable,
        },
      })

      expect(response.ok()).toBeTruthy()
      const result = await response.json()
      expect(result.code).toBe(200)
      expect(result.data.foreignKeys).toBeDefined()
      expect(result.data.foreignKeys.length).toBeGreaterThan(0)

      const fk = result.data.foreignKeys[0]
      expect(fk.columnName).toBe('parent_id')
      expect(fk.referencedTableName).toBe(ctx.parentTable)
      expect(fk.referencedColumnName).toBe('id')
    }, [
      dropTableAction(request, ctx, ctx.childTable),
      dropTableAction(request, ctx, ctx.parentTable),
    ])
  })

  test('创建数据库 - 验证', async ({ request }) => {
    const databaseName = `${ctx.objectPrefix}_db`
    let preflightConfirmedAbsent = false
    let createAttempted = false
    assertOwnedDatabaseName(ctx, databaseName)

    await withLifoCleanup('metadata create-database test', async () => {
      await evictMetadataCache(request, ctx)
      await assertDatabasePresence(request, ctx, databaseName, false)
      preflightConfirmedAbsent = true

      createAttempted = true
      const response = await request.post('/api/metadata/databases', {
        data: {
          dataSourceId: ctx.dsId,
          databaseName,
        },
      })
      expect(response.ok()).toBeTruthy()
      const result = await response.json()
      expect(result.code).toBe(200)
      expect(result.data).toBeDefined()
      expect(result.data.message).toContain(databaseName)

      await evictMetadataCache(request, ctx)
      await assertDatabasePresence(request, ctx, databaseName, true)
    }, [
      {
        label: `drop owned database ${databaseName}`,
        run: async () => {
          assertOwnedDatabaseName(ctx, databaseName)
          if (!preflightConfirmedAbsent || !createAttempted) return
          await runSuccessfulCleanup(`drop database ${databaseName}`, () => apiExecuteSql(request, {
            dataSourceId: ctx.dsId,
            databaseName: ctx.dbName,
            sql: `DROP DATABASE IF EXISTS \`${databaseName}\``,
          }))
        },
      },
      {
        label: `evict metadata cache after dropping ${databaseName}`,
        run: () => evictMetadataCache(request, ctx),
      },
      {
        label: `verify database ${databaseName} removed`,
        run: () => assertDatabasePresence(request, ctx, databaseName, false),
      },
    ])
  })

  test('连接策略 - 查询验证', async ({ request }) => {
    const response = await request.get('/api/metadata/strategy', {
      params: {
        dataSourceId: ctx.dsId,
      },
    })

    expect(response.ok()).toBeTruthy()
    const result = await response.json()

    expect(result.code).toBe(200)
    expect(result.data).toBeDefined()

    // 应该返回连接策略（如 "database" 或 "schema"）
    expect(typeof result.data).toBe('string')
    expect(result.data.length).toBeGreaterThan(0)
  })

  test('对象 DDL 导出 - 视图/存储过程', async ({ request }) => {
    await withLifoCleanup('metadata object-DDL test', async () => {
      await executeSqlOrThrow(
        request,
        ctx,
        `CREATE VIEW \`${ctx.ddlViewName}\` AS SELECT id, name FROM \`${ctx.testTable}\``,
        'create metadata DDL view',
      )

      const response = await request.get('/api/metadata/ddl/object', {
        params: {
          dataSourceId: ctx.dsId,
          databaseName: ctx.dbName,
          objectKind: 'VIEW',
          objectName: ctx.ddlViewName,
        },
      })

      expect(response.ok()).toBeTruthy()
      const result = await response.json()
      expect(result.code).toBe(200)
      expect(typeof result.data).toBe('string')

      const ddl = result.data as string
      expect(ddl).toContain('CREATE')
      expect(ddl).toContain('VIEW')
      expect(ddl).toContain(ctx.ddlViewName)
    }, [dropViewAction(request, ctx, ctx.ddlViewName)])
  })
})
