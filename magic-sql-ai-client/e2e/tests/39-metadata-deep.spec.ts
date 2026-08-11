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
import { getDatabaseByType } from '../config/databases'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
} from '../helpers/api-helpers'

const TEST_TAG = `[E2E-META-${Date.now()}]`

interface TestContext {
  dsId: number
  dsName: string
  dbName: string
  testTable: string
}

async function prepareTestEnv(request: APIRequestContext): Promise<TestContext> {
  const db = getDatabaseByType('MySQL')
  if (!db) throw new Error('MySQL config not found')

  const dsName = `${TEST_TAG}-MySQL`
  const dsId = await apiCreateDataSource(request, {
    name: dsName,
    dbType: db.dbType,
    host: db.host,
    port: db.port,
    databaseName: db.databaseName,
    username: db.username,
    password: db.password,
    url: db.url,
    driverClass: db.driverClass,
  })

  const testTable = `e2e_meta_test_${Date.now()}`

  // 创建测试表
  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `DROP TABLE IF EXISTS \`${testTable}\``,
  })

  await apiExecuteSql(request, {
    dataSourceId: dsId,
    databaseName: db.databaseName,
    sql: `CREATE TABLE \`${testTable}\` (
      id INT PRIMARY KEY AUTO_INCREMENT,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(255) UNIQUE,
      age INT,
      status ENUM('active', 'inactive') DEFAULT 'active',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_name (name),
      INDEX idx_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='E2E测试表'`,
  })

  return {
    dsId,
    dsName,
    dbName: db.databaseName,
    testTable,
  }
}

async function cleanupTestEnv(request: APIRequestContext, ctx: TestContext) {
  await apiExecuteSql(request, {
    dataSourceId: ctx.dsId,
    databaseName: ctx.dbName,
    sql: `DROP TABLE IF EXISTS \`${ctx.testTable}\``,
  }).catch(() => {})

  await apiDeleteDataSource(request, ctx.dsId).catch(() => {})
}

test.describe('元数据操作 - 深度验证', () => {
  test.slow()

  let ctx: TestContext

  test.beforeAll(async ({ request }) => {
    ctx = await prepareTestEnv(request)
  })

  test.afterAll(async ({ request }) => {
    await cleanupTestEnv(request, ctx)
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

    // SchemaHintVO 返回 tables: string[] 和 columns: Map<table, string[]>
    expect(hint.tables).toBeDefined()
    expect(Array.isArray(hint.tables)).toBeTruthy()
    expect(hint.tables).toContain(ctx.testTable)

    // 验证列映射
    expect(hint.columns).toBeDefined()
    expect(hint.columns[ctx.testTable]).toBeDefined()
    expect(Array.isArray(hint.columns[ctx.testTable])).toBeTruthy()
    expect(hint.columns[ctx.testTable].length).toBe(6)

    // 验证列名存在（columns 是 string[] 不是对象数组）
    expect(hint.columns[ctx.testTable]).toContain('id')
    expect(hint.columns[ctx.testTable]).toContain('name')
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
    expect(ddl).toContain('INDEX')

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
    // 先创建一个测试视图
    const viewName = `e2e_test_view_${Date.now()}`

    await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `CREATE VIEW \`${viewName}\` AS SELECT id, name FROM \`${ctx.testTable}\``,
    })

    // 查询视图列表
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

    // /api/metadata/views 返回 List<String>
    const views = result.data as string[]
    expect(views).toContain(viewName)

    // 清理视图
    await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `DROP VIEW IF EXISTS \`${viewName}\``,
    })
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
    // 创建父表
    const parentTable = `e2e_parent_${Date.now()}`
    await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `CREATE TABLE \`${parentTable}\` (
        id INT PRIMARY KEY,
        name VARCHAR(100)
      )`,
    })

    // 创建子表（带外键）
    const childTable = `e2e_child_${Date.now()}`
    await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `CREATE TABLE \`${childTable}\` (
        id INT PRIMARY KEY,
        parent_id INT,
        FOREIGN KEY (parent_id) REFERENCES \`${parentTable}\`(id)
      )`,
    })

    // 查询子表详情
    const response = await request.get('/api/metadata/table-detail', {
      params: {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
        tableName: childTable,
      },
    })

    expect(response.ok()).toBeTruthy()
    const result = await response.json()

    expect(result.code).toBe(200)
    expect(result.data.foreignKeys).toBeDefined()
    expect(result.data.foreignKeys.length).toBeGreaterThan(0)

    // 验证外键信息（ForeignKeyVO 字段：referencedTableName/referencedColumnName）
    const fk = result.data.foreignKeys[0]
    expect(fk.columnName).toBe('parent_id')
    expect(fk.referencedTableName).toBe(parentTable)
    expect(fk.referencedColumnName).toBe('id')

    // 清理
    await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `DROP TABLE IF EXISTS \`${childTable}\``,
    })

    await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `DROP TABLE IF EXISTS \`${parentTable}\``,
    })
  })

  test('创建数据库 - 验证', async ({ request }) => {
    const newDbName = `e2e_test_db_${Date.now()}`

    const response = await request.post('/api/metadata/databases', {
      data: {
        dataSourceId: ctx.dsId,
        databaseName: newDbName,
      },
    })

    expect(response.ok()).toBeTruthy()
    const result = await response.json()

    // 测试账号 testdata 只有 `testdata`.* 的权限（GRANT USAGE ON *.*），没有全局 CREATE，
    // 因此建库会被 MySQL 拒绝。这里不把环境权限不足伪装成通过：
    // - 权限不足时跳过，并断言错误信息必须暴露真实原因（回归保护，见 ddlFailureDetail）
    // - 有权限时执行完整的「建库 → 列表可见 → 清理」真实验证
    if (result.code !== 200) {
      const message = String(result.message ?? '')
      expect(
        /Access denied|permission denied|CREATE DATABASE permission/i.test(message),
        `建库失败时必须给出可诊断的原因，不能是 "bad SQL grammar" 之类的误导信息。实际: ${message}`,
      ).toBeTruthy()
      test.skip(true, `测试账号无 CREATE DATABASE 权限，跳过建库验证：${message}`)
      return
    }

    // 验证数据库已创建
    const listResponse = await request.get('/api/metadata/databases', {
      params: {
        dataSourceId: ctx.dsId,
      },
    })

    const listResult = await listResponse.json()
    const databases = listResult.data as string[]

    expect(databases).toContain(newDbName)

    // 清理
    await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: newDbName,
      sql: `DROP DATABASE IF EXISTS \`${newDbName}\``,
    })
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
    // 创建测试视图
    const viewName = `e2e_test_view_ddl_${Date.now()}`
    await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `CREATE VIEW \`${viewName}\` AS SELECT id, name FROM \`${ctx.testTable}\``,
    })

    // 导出视图 DDL
    const response = await request.get('/api/metadata/ddl/object', {
      params: {
        dataSourceId: ctx.dsId,
        databaseName: ctx.dbName,
        objectKind: 'VIEW',
        objectName: viewName,
      },
    })

    expect(response.ok()).toBeTruthy()
    const result = await response.json()

    expect(result.code).toBe(200)
    expect(typeof result.data).toBe('string')

    const ddl = result.data as string

    // 验证 DDL 内容
    expect(ddl).toContain('CREATE')
    expect(ddl).toContain('VIEW')
    expect(ddl).toContain(viewName)

    // 清理
    await apiExecuteSql(request, {
      dataSourceId: ctx.dsId,
      databaseName: ctx.dbName,
      sql: `DROP VIEW IF EXISTS \`${viewName}\``,
    })
  })
})
