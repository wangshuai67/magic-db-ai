import { describe, it, expect } from 'vitest'
import {
  formatDdlFileSize,
  formatSqlLiteral,
  isMockInsertRequest,
  normalizeSavedQueryName,
  normalizeAiSqlText,
  extractSqlFromAiText,
  buildIoTdbPath,
  buildSelect,
  freezeWorkbenchResultContext,
  getWorkbenchResultContext,
  sampleSqlValue,
  filterSavedQueries,
  resolveQueryTimeoutSecs,
  isIoTdbType,
  isWorkbenchResultReadOnlyDbType,
  isWorkbenchExecPlanUnsupportedDbType
} from './workbenchHelpers'

describe('workbenchHelpers - 格式化函数', () => {
  it('formatDdlFileSize - 字节格式化', () => {
    expect(formatDdlFileSize(500)).toBe('500 B')
    expect(formatDdlFileSize(1024)).toBe('1.0 KB')
    expect(formatDdlFileSize(1536)).toBe('1.5 KB')
    expect(formatDdlFileSize(1024 * 1024)).toBe('1.0 MB')
    expect(formatDdlFileSize(1024 * 1024 * 2.5)).toBe('2.5 MB')
  })

  it('formatSqlLiteral - SQL 字面量格式化', () => {
    expect(formatSqlLiteral(null)).toBe('NULL')
    expect(formatSqlLiteral(undefined)).toBe('NULL')
    expect(formatSqlLiteral(123)).toBe('123')
    expect(formatSqlLiteral(true)).toBe('1')
    expect(formatSqlLiteral(false)).toBe('0')
    expect(formatSqlLiteral('hello')).toBe("'hello'")
    expect(formatSqlLiteral("it's")).toBe("'it''s'")
    expect(formatSqlLiteral({ raw: 'NOW()' })).toBe('NOW()')
  })
})

describe('workbenchHelpers - 验证函数', () => {
  it('isMockInsertRequest - 识别模拟数据请求', () => {
    expect(isMockInsertRequest('生成 10 条测试数据')).toBe(true)
    expect(isMockInsertRequest('插入 5 条模拟订单')).toBe(true)
    expect(isMockInsertRequest('mock 数据 insert')).toBe(true)
    expect(isMockInsertRequest('vehicle 里面模拟一些数据')).toBe(true)
    expect(isMockInsertRequest('SELECT * FROM users')).toBe(false)
    expect(isMockInsertRequest('更新用户信息')).toBe(false)
  })
})

describe('workbenchHelpers - 转换函数', () => {
  it('normalizeSavedQueryName - 标准化查询名称', () => {
    expect(normalizeSavedQueryName('  My Query  ')).toBe('My Query')
    expect(normalizeSavedQueryName('')).toBe('SQL Query')
    expect(normalizeSavedQueryName('   ')).toBe('SQL Query')
  })

  it('normalizeAiSqlText - 移除 markdown 代码块', () => {
    expect(normalizeAiSqlText('```sql\nSELECT * FROM users\n```')).toBe('SELECT * FROM users')
    expect(normalizeAiSqlText('```mysql\nSELECT 1\n```')).toBe('SELECT 1')
    expect(normalizeAiSqlText('SELECT * FROM users')).toBe('SELECT * FROM users')
    expect(normalizeAiSqlText('  ```sql  \n  SELECT 1  \n  ```  ')).toBe('SELECT 1')
  })

  it('extractSqlFromAiText - 提取 SQL', () => {
    const text = 'Here is the query:\n```sql\nSELECT * FROM users\n```'
    expect(extractSqlFromAiText(text)).toBe('SELECT * FROM users')

    const plain = 'SELECT * FROM users'
    expect(extractSqlFromAiText(plain)).toBe('SELECT * FROM users')
  })
})

describe('workbenchHelpers - 生成函数', () => {
  // 不断言 LIMIT：真实实现不追加行数限制（SQLServer / Oracle 不支持 LIMIT，
  // 行数上限由后端 maxRows 控制）。断言口径与 WorkbenchView 原实现一致。
  it('buildSelect - MySQL 用库名限定（CATALOG_ONLY）', () => {
    expect(buildSelect('users', 'MYSQL', 'mydb')).toBe('SELECT *\nFROM `mydb`.`users`;')
  })

  it('buildSelect - PostgreSQL 用 schema 限定，不用库名', () => {
    expect(buildSelect('users', 'POSTGRESQL', 'mydb', 'public')).toBe('SELECT *\nFROM "public"."users";')
  })

  it('buildSelect - SQL Server 用 schema 限定，不用库名', () => {
    expect(buildSelect('users', 'SQLSERVER', 'mydb', 'dbo')).toBe('SELECT *\nFROM [dbo].[users];')
  })

  it('buildSelect - 无 schema 的 PG 不回退到库名', () => {
    // 兜底成 "mydb"."users" 会让 PG 报 relation does not exist
    expect(buildSelect('pg_stat_activity', 'POSTGRESQL', 'mydb')).not.toContain('mydb')
  })

  it('buildSelect - IoTDB 合并库与相对 device path，完整路径不重复也不加引号', () => {
    expect(buildIoTdbPath('root.factory', 'line1.device1')).toBe('root.factory.line1.device1')
    expect(buildIoTdbPath('root.factory', 'root.factory.line1.device1')).toBe('root.factory.line1.device1')
    expect(buildSelect('line1.device1', 'Apache IoTDB', 'root.factory'))
      .toBe('SELECT *\nFROM root.factory.line1.device1;')
    expect(buildSelect('root.factory.line1.device1', 'Apache IoTDB', 'root.factory'))
      .toBe('SELECT *\nFROM root.factory.line1.device1;')
    expect(isIoTdbType('iot_db')).toBe(true)
  })

  it.each([
    ['Cloudberry', 'orders', 'analytics', 'public', 'SELECT *\nFROM "public"."orders";'],
    ['Apache Cloudberry', 'orders', 'analytics', 'public', 'SELECT *\nFROM "public"."orders";'],
    ['KWDB', 'metrics', 'catalog', 'defaultdb', 'SELECT *\nFROM "defaultdb"."metrics";'],
    ['QuestDB', 'trades', 'catalog', 'qdb', 'SELECT *\nFROM "qdb"."trades";'],
    ['Trino', 'events', 'catalog', 'default', 'SELECT *\nFROM "default"."events";'],
  ])('buildSelect - %s 使用双引号和 schema 层级', (dbType, table, database, schema, expected) => {
    expect(buildSelect(table, dbType, database, schema)).toBe(expected)
    expect(buildSelect('odd"name', dbType, database, schema)).toContain('"odd""name"')
  })

  it('结果上下文冻结后不受后续活动连接方言变化影响', () => {
    const result = freezeWorkbenchResultContext({
      tableName: 'line1.device1',
      dbType: undefined as string | undefined,
      dbName: undefined as string | undefined,
      exportQualifiedName: [] as string[],
      readOnly: false,
    }, {
      dbType: 'Apache IoTDB',
      database: 'root.factory',
      schema: 'root.factory',
      tableName: 'line1.device1',
    })
    const snapshot = getWorkbenchResultContext(result, {
      dbType: 'Cloudberry',
      database: 'other',
      schema: 'public',
      readOnly: false,
    })

    expect(snapshot).toEqual({
      dbType: 'Apache IoTDB',
      database: 'root.factory',
      schema: 'root.factory',
      qualifiedName: ['root.factory.line1.device1'],
      readOnly: true,
    })
    expect(Object.isFrozen(snapshot)).toBe(true)
    expect(Object.isFrozen(snapshot.qualifiedName)).toBe(true)
    expect(result.dbType).toBe('Apache IoTDB')
    expect(result.dbName).toBe('root.factory')
    expect(result.readOnly).toBe(true)
  })

  it('静态回退分别遵守表编辑与 EXPLAIN 能力', () => {
    for (const dbType of ['Apache IoTDB', 'SelectDB', 'KWDB', 'Manticore Search', 'QuestDB', 'Trino', 'Apache Spark']) {
      expect(isWorkbenchResultReadOnlyDbType(dbType), dbType).toBe(true)
      expect(isWorkbenchExecPlanUnsupportedDbType(dbType), dbType).toBe(false)
    }
    expect(isWorkbenchResultReadOnlyDbType('Percona Server for MySQL')).toBe(false)
    expect(isWorkbenchExecPlanUnsupportedDbType('Percona Server for MySQL')).toBe(false)
    expect(isWorkbenchResultReadOnlyDbType('ScyllaDB')).toBe(false)
    expect(isWorkbenchExecPlanUnsupportedDbType('ScyllaDB')).toBe(true)
    expect(isWorkbenchResultReadOnlyDbType('unknown-engine')).toBe(true)
    expect(isWorkbenchExecPlanUnsupportedDbType('unknown-engine')).toBe(true)
  })

  it('后端已开放基线的方言不会被工作台误判为只读', () => {
    for (const dbType of ['MySQL', 'PostgreSQL', 'Cloudberry', 'Apache Cloudberry', 'GoldenDB', 'TDSQL', 'PolarDB', 'GreatSQL']) {
      expect(isWorkbenchResultReadOnlyDbType(dbType), dbType).toBe(false)
      expect(isWorkbenchExecPlanUnsupportedDbType(dbType), dbType).toBe(false)
    }
  })

  it('服务端能力快照按功能覆盖静态矩阵，无快照时继续兼容旧版后端', () => {
    expect(isWorkbenchResultReadOnlyDbType('Cloudberry')).toBe(false)
    expect(isWorkbenchResultReadOnlyDbType('Cloudberry', {
      hasSnapshot: true,
      tableDataEditSupported: false,
    })).toBe(true)
    expect(isWorkbenchResultReadOnlyDbType('KWDB', {
      hasSnapshot: true,
      tableDataEditSupported: true,
    })).toBe(false)
    expect(isWorkbenchResultReadOnlyDbType('KWDB', {
      hasSnapshot: false,
      tableDataEditSupported: true,
    })).toBe(true)
    expect(isWorkbenchExecPlanUnsupportedDbType('Apache Spark', {
      hasSnapshot: true,
      explainSupported: false,
    })).toBe(true)
    expect(isWorkbenchExecPlanUnsupportedDbType('ScyllaDB', {
      hasSnapshot: true,
      explainSupported: true,
    })).toBe(false)
    expect(isWorkbenchExecPlanUnsupportedDbType('Apache Spark', {
      hasSnapshot: false,
      explainSupported: false,
    })).toBe(false)
  })

  it('sampleSqlValue - 生成样本数据', () => {
    expect(sampleSqlValue('users', 'id', 'int', 0)).toBe(1)
    expect(sampleSqlValue('users', 'email', 'varchar', 0)).toBe('user1@example.com')
    expect(sampleSqlValue('users', 'name', 'varchar', 0)).toBe('张三')
    expect(sampleSqlValue('users', 'age', 'int', 0)).toBe(1)
    expect(sampleSqlValue('orders', 'amount', 'decimal', 0)).toBe(109.5)
    expect(sampleSqlValue('users', 'is_active', 'boolean', 0)).toBe(1)
  })
})

describe('workbenchHelpers - 集合操作', () => {
  it('filterSavedQueries - 过滤保存的查询', () => {
    const queries = [
      { id: 1, name: 'Q1', sql: 'SELECT 1', connectionId: 1, database: 'db1', updatedAt: 100 },
      { id: 2, name: 'Q2', sql: 'SELECT 2', connectionId: 1, database: 'db1', updatedAt: 200 },
      { id: 3, name: 'Q3', sql: 'SELECT 3', connectionId: 2, database: 'db1', updatedAt: 150 },
      { id: 4, name: 'Q4', sql: 'SELECT 4', connectionId: 1, database: 'db2', updatedAt: 120 }
    ]

    const filtered = filterSavedQueries(queries, 1, 'db1')
    expect(filtered).toHaveLength(2)
    expect(filtered[0].id).toBe(2) // 按 updatedAt 降序
    expect(filtered[1].id).toBe(1)
  })

  it('resolveQueryTimeoutSecs - 解析超时配置', () => {
    expect(resolveQueryTimeoutSecs(30)).toBe(30)
    expect(resolveQueryTimeoutSecs('60')).toBe(60)
    expect(resolveQueryTimeoutSecs(0)).toBeUndefined()
    expect(resolveQueryTimeoutSecs(-10)).toBeUndefined()
    expect(resolveQueryTimeoutSecs(undefined)).toBeUndefined()
    expect(resolveQueryTimeoutSecs(45.9)).toBe(45)
  })
})
