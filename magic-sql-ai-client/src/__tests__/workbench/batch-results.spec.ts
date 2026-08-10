import { describe, expect, it } from 'vitest'
import type { SqlBatchItem, SqlResult } from '../../api/sql'
import {
  batchItemToWorkbenchResult,
  buildBatchResultSets,
  buildBatchSummaryResult,
  canUseServerPagedQuery,
  findFirstFailedBatchItem,
  normalizeSqlRowValue,
  normalizeSqlRows
} from '../../utils/workbench/batchResults'

/**
 * 多语句批量执行的结果集构建。
 *
 * 「多条查询 / 多条插入 / 有插入有查询」三个场景全部经过这里，
 * 而这段逻辑原先是 `WorkbenchView.vue` 的局部函数，不能 import 也就一直没有单测。
 */

function item(overrides: Partial<SqlBatchItem> = {}): SqlBatchItem {
  return {
    index: 1,
    sql: 'SELECT 1',
    sqlType: 'QUERY',
    success: true,
    ...overrides
  } as SqlBatchItem
}

function result(overrides: Partial<SqlResult> = {}): SqlResult {
  return {
    success: true,
    message: '',
    columns: [],
    data: [],
    executionTime: 1,
    sqlType: 'BATCH',
    ...overrides
  } as SqlResult
}

describe('normalizeSqlRowValue：后端类型包装拆壳', () => {
  it('拆开 {type, value} 包装取裸值', () => {
    expect(normalizeSqlRowValue({ type: 'TINYINT', value: 1 })).toBe(1)
    expect(normalizeSqlRowValue({ type: 'BOOLEAN', value: false })).toBe(false)
    expect(normalizeSqlRowValue({ type: 'VARCHAR', value: 'x' })).toBe('x')
  })

  it('包装里的 null 值照样拆出 null', () => {
    expect(normalizeSqlRowValue({ type: 'INT', value: null })).toBeNull()
  })

  it('Date 转成不带 T 和毫秒的可读串', () => {
    expect(normalizeSqlRowValue(new Date('2026-08-01T12:34:56.789Z'))).toBe('2026-08-01 12:34:56')
  })

  it('缺 type 或缺 value 的对象不当包装处理', () => {
    expect(normalizeSqlRowValue({ value: 1 })).toEqual({ value: 1 })
    expect(normalizeSqlRowValue({ type: 'INT' })).toEqual({ type: 'INT' })
  })

  it('数组不当包装处理', () => {
    expect(normalizeSqlRowValue([1, 2])).toEqual([1, 2])
  })

  it('标量与 null/undefined 原样返回', () => {
    expect(normalizeSqlRowValue(42)).toBe(42)
    expect(normalizeSqlRowValue('s')).toBe('s')
    expect(normalizeSqlRowValue(null)).toBeNull()
    expect(normalizeSqlRowValue(undefined)).toBeUndefined()
  })

  it('嵌套 JSON 对象不被误拆（PG jsonb 列）', () => {
    const json = { a: 1, b: { c: 2 } }
    expect(normalizeSqlRowValue(json)).toEqual(json)
  })
})

describe('normalizeSqlRows', () => {
  it('逐行逐列归一化', () => {
    expect(normalizeSqlRows([
      { id: { type: 'INT', value: 1 }, ok: { type: 'BOOLEAN', value: true } },
      { id: { type: 'INT', value: 2 }, ok: { type: 'BOOLEAN', value: false } }
    ])).toEqual([{ id: 1, ok: true }, { id: 2, ok: false }])
  })

  it('空数组与缺参都返回空数组', () => {
    expect(normalizeSqlRows([])).toEqual([])
    expect(normalizeSqlRows()).toEqual([])
  })

  it('保留列顺序与列名大小写（Oracle 全大写列名）', () => {
    const rows = normalizeSqlRows([{ EMPNO: 1, ENAME: 'KING' }])
    expect(Object.keys(rows[0])).toEqual(['EMPNO', 'ENAME'])
  })

  it('不修改入参', () => {
    const input = [{ id: { type: 'INT', value: 1 } }]
    normalizeSqlRows(input as Record<string, unknown>[])
    expect(input[0].id).toEqual({ type: 'INT', value: 1 })
  })
})

describe('batchItemToWorkbenchResult：单条批次项', () => {
  it('QUERY 出网格，列映射成 AG Grid 列定义', () => {
    const r = batchItemToWorkbenchResult(
      item({ sql: 'SELECT id, name FROM users', columns: ['id', 'name'], data: [{ id: 1, name: 'a' }], rowCount: 1 }),
      0, 'SELECT id, name FROM users', 'MYSQL'
    )
    expect(r.kind).toBe('grid')
    expect(r.breadcrumb).toBe('结果 1')
    expect(r.columns).toEqual([
      { prop: 'id', label: 'id', minWidth: 120 },
      { prop: 'name', label: 'name', minWidth: 120 }
    ])
    expect(r.rows).toEqual([{ id: 1, name: 'a' }])
    expect(r.subtitle).toBe('共 1 行')
  })

  it('结果序号按 index 递增（第 3 条显示「结果 3」）', () => {
    expect(batchItemToWorkbenchResult(item(), 2, 'SELECT 1').breadcrumb).toBe('结果 3')
  })

  it('QUERY 的行值走归一化', () => {
    const r = batchItemToWorkbenchResult(
      item({ columns: ['flag'], data: [{ flag: { type: 'BOOLEAN', value: true } }] }),
      0, 'SELECT flag FROM t'
    )
    expect(r.rows).toEqual([{ flag: true }])
  })

  it('截断时副标题说明服务端上限', () => {
    const r = batchItemToWorkbenchResult(
      item({ sql: 'SELECT * FROM big', data: [], rowCount: 2000, truncated: true, maxRows: 2000 }),
      0, 'SELECT * FROM big'
    )
    expect(r.truncated).toBe(true)
    expect(r.maxRows).toBe(2000)
    expect(r.subtitle).toContain('截断')
    expect(r.subtitle).toContain('2,000')
  })

  it('rowCount 缺失时退回真实数据长度', () => {
    const r = batchItemToWorkbenchResult(
      item({ columns: ['id'], data: [{ id: 1 }, { id: 2 }, { id: 3 }], rowCount: undefined }),
      0, 'SELECT id FROM t'
    )
    expect(r.subtitle).toBe('共 3 行')
  })

  it('可编辑 QUERY 带出回写表名且非只读', () => {
    const r = batchItemToWorkbenchResult(
      item({ sql: 'SELECT id, name FROM users', columns: ['id', 'name'], data: [] }),
      0, '', 'MYSQL'
    )
    expect(r.readOnly).toBe(false)
    expect(r.tableName).toBe('users')
  })

  it('聚合 QUERY 判只读且不带表名', () => {
    const r = batchItemToWorkbenchResult(
      item({ sql: 'SELECT COUNT(*) FROM users', columns: ['COUNT(*)'], data: [] }),
      0, '', 'MYSQL'
    )
    expect(r.readOnly).toBe(true)
    expect(r.tableName).toBeUndefined()
  })

  it('写语句出文本结果，正文是影响行数', () => {
    const r = batchItemToWorkbenchResult(
      item({ sql: "INSERT INTO users(name) VALUES('a')", sqlType: 'INSERT', updateCount: 1, message: '' }),
      0, ''
    )
    expect(r.kind).toBe('code')
    expect(r.code).toBe('影响 1 行')
    expect(r.sqlType).toBe('INSERT')
  })

  it('写语句有后端消息时优先用消息', () => {
    const r = batchItemToWorkbenchResult(
      item({ sqlType: 'UPDATE', updateCount: 5, message: '更新成功' }),
      0, ''
    )
    expect(r.code).toBe('更新成功')
  })

  it('影响行数按中文千分位格式化', () => {
    const r = batchItemToWorkbenchResult(
      item({ sqlType: 'INSERT', updateCount: 123456, message: '' }),
      0, ''
    )
    expect(r.code).toBe('影响 123,456 行')
  })

  it('失败项出文本结果并带上错误消息', () => {
    const r = batchItemToWorkbenchResult(
      item({ success: false, sqlType: 'INSERT', message: "Duplicate entry '1' for key 'PRIMARY'" }),
      3, ''
    )
    expect(r.kind).toBe('code')
    expect(r.breadcrumb).toBe('结果 4 · 执行失败')
    expect(r.code).toContain('Duplicate entry')
    expect(r.subtitle).toContain('Duplicate entry')
  })

  it('失败项无消息时给兜底文案', () => {
    const r = batchItemToWorkbenchResult(item({ success: false, message: undefined }), 0, '')
    expect(r.code).toBe('执行失败')
  })

  it('批次项自带 sql 时优先于整段脚本，用于分页续查', () => {
    const r = batchItemToWorkbenchResult(
      item({ sql: 'SELECT * FROM a', columns: ['id'], data: [] }),
      0, 'SELECT * FROM a; SELECT * FROM b'
    )
    expect(r.paginationSql).toBe('SELECT * FROM a')
  })

  it('批次项无 sql 时回退到整段脚本', () => {
    const r = batchItemToWorkbenchResult(
      item({ sql: '', columns: ['id'], data: [] }),
      0, 'SELECT * FROM fallback'
    )
    expect(r.paginationSql).toBe('SELECT * FROM fallback')
  })

  it('sqlType 大小写不敏感', () => {
    expect(batchItemToWorkbenchResult(item({ sqlType: 'query', data: [] }), 0, '').kind).toBe('grid')
    expect(batchItemToWorkbenchResult(item({ sqlType: 'Query', data: [] }), 0, '').kind).toBe('grid')
  })
})

describe('buildBatchResultSets：纯写批次出单个汇总', () => {
  it('多条插入全成功 → 一个汇总结果，不是三个空网格', () => {
    const sets = buildBatchResultSets(result({
      message: '批量执行完成',
      hasErrors: false,
      batchItems: [
        item({ index: 1, sqlType: 'INSERT', sql: "INSERT INTO users(name) VALUES('a')", updateCount: 1, message: '影响 1 行' }),
        item({ index: 2, sqlType: 'INSERT', sql: "INSERT INTO users(name) VALUES('b')", updateCount: 1, message: '影响 1 行' }),
        item({ index: 3, sqlType: 'INSERT', sql: "INSERT INTO users(name) VALUES('c')", updateCount: 1, message: '影响 1 行' })
      ]
    }), 'script')
    expect(sets).toHaveLength(1)
    expect(sets[0].kind).toBe('code')
    expect(sets[0].breadcrumb).toBe('执行完成')
    // 全成功时不打「【成功】」小节标题 —— 只有一个小节时标题是噪音，
    // 逐条清单直接跟在汇总行后面。
    expect(sets[0].code).not.toContain('【成功】')
    expect(sets[0].code).not.toContain('【失败】')
    expect(sets[0].code).toContain('1. [成功] INSERT - 影响 1 行')
    expect(sets[0].code).toContain('3. [成功] INSERT - 影响 1 行')
    expect(sets[0].batchItems).toHaveLength(3)
  })

  it('DDL + DML 混合的纯写脚本也走汇总', () => {
    const sets = buildBatchResultSets(result({
      batchItems: [
        item({ index: 1, sqlType: 'CREATE', sql: 'CREATE TABLE t (id INT)', message: '执行成功' }),
        item({ index: 2, sqlType: 'INSERT', sql: 'INSERT INTO t VALUES (1)', updateCount: 1 }),
        item({ index: 3, sqlType: 'UPDATE', sql: 'UPDATE t SET id = 2', updateCount: 1 })
      ]
    }), 'script')
    expect(sets).toHaveLength(1)
  })

  it('空批次不出任何结果集', () => {
    expect(buildBatchResultSets(result({ batchItems: [] }), 'script')).toEqual([])
    expect(buildBatchResultSets(result({ batchItems: undefined }), 'script')).toEqual([])
  })
})

describe('buildBatchResultSets：含查询的批次逐条出结果集', () => {
  it('多条查询 → 每条一个网格，供标签页切换', () => {
    const sets = buildBatchResultSets(result({
      batchItems: [
        item({ index: 1, sql: 'SELECT * FROM users', columns: ['id'], data: [{ id: 1 }], rowCount: 1 }),
        item({ index: 2, sql: 'SELECT * FROM orders', columns: ['oid'], data: [{ oid: 9 }], rowCount: 1 })
      ]
    }), 'script', 'MYSQL')
    expect(sets).toHaveLength(2)
    expect(sets.map(s => s.kind)).toEqual(['grid', 'grid'])
    expect(sets.map(s => s.breadcrumb)).toEqual(['结果 1', '结果 2'])
    expect(sets[0].tableName).toBe('users')
    expect(sets[1].tableName).toBe('orders')
  })

  /**
   * 混合脚本里写语句也各自出一个文本结果集 —— 标签序号必须和脚本里的语句顺序
   * 一一对应，否则用户点「结果 3」看到的不是第 3 条语句的结果。
   */
  it('有插入有查询 → 标签序号与脚本语句顺序一一对应', () => {
    const sets = buildBatchResultSets(result({
      batchItems: [
        item({ index: 1, sqlType: 'INSERT', sql: "INSERT INTO users(name) VALUES('a')", updateCount: 1, message: '影响 1 行' }),
        item({ index: 2, sqlType: 'QUERY', sql: 'SELECT * FROM users', columns: ['id', 'name'], data: [{ id: 1, name: 'a' }], rowCount: 1 }),
        item({ index: 3, sqlType: 'UPDATE', sql: "UPDATE users SET name='b'", updateCount: 1, message: '影响 1 行' }),
        item({ index: 4, sqlType: 'QUERY', sql: 'SELECT COUNT(*) FROM users', columns: ['c'], data: [{ c: 1 }], rowCount: 1 })
      ]
    }), 'script', 'MYSQL')
    expect(sets).toHaveLength(4)
    expect(sets.map(s => s.kind)).toEqual(['code', 'grid', 'code', 'grid'])
    expect(sets.map(s => s.breadcrumb)).toEqual(['结果 1', '结果 2', '结果 3', '结果 4'])
    expect(sets[1].tableName).toBe('users')
    expect(sets[1].readOnly).toBe(false)
    // 第 4 条是聚合查询，只读
    expect(sets[3].readOnly).toBe(true)
    expect(sets[3].tableName).toBeUndefined()
  })

  it('部分失败的混合批次：失败项也占一个结果集，序号不塌缩', () => {
    const sets = buildBatchResultSets(result({
      hasErrors: true,
      batchItems: [
        item({ index: 1, sqlType: 'INSERT', sql: 'INSERT INTO users VALUES (1)', updateCount: 1 }),
        item({ index: 2, sqlType: 'INSERT', sql: 'INSERT INTO users VALUES (1)', success: false, message: 'Duplicate entry' }),
        item({ index: 3, sqlType: 'QUERY', sql: 'SELECT * FROM users', columns: ['id'], data: [{ id: 1 }], rowCount: 1 })
      ]
    }), 'script', 'MYSQL')
    expect(sets).toHaveLength(3)
    expect(sets[1].breadcrumb).toBe('结果 2 · 执行失败')
    expect(sets[2].breadcrumb).toBe('结果 3')
    expect(sets[2].kind).toBe('grid')
  })

  it('每条结果集各自带 paginationSql，翻页只翻自己那条', () => {
    const sets = buildBatchResultSets(result({
      batchItems: [
        item({ index: 1, sql: 'SELECT * FROM a', columns: ['id'], data: [] }),
        item({ index: 2, sql: 'SELECT * FROM b', columns: ['id'], data: [] })
      ]
    }), 'SELECT * FROM a; SELECT * FROM b')
    expect(sets.map(s => s.paginationSql)).toEqual(['SELECT * FROM a', 'SELECT * FROM b'])
  })
})

describe('buildBatchSummaryResult：汇总文本', () => {
  it('全成功时统计 n/n', () => {
    const r = buildBatchSummaryResult(result({
      message: '',
      batchItems: [
        item({ index: 1, sqlType: 'INSERT', message: '影响 1 行' }),
        item({ index: 2, sqlType: 'INSERT', message: '影响 1 行' })
      ]
    }))
    expect(r.breadcrumb).toBe('执行完成')
    expect(r.code).toContain('执行完成：2/2 条成功')
    expect(r.code).toContain('1. [成功] INSERT - 影响 1 行')
    expect(r.code).toContain('2. [成功] INSERT - 影响 1 行')
    // 无失败项时不出小节标题
    expect(r.code).not.toContain('【成功】')
  })

  /**
   * 20 条插入里第 13 条失败时，用户要的是「哪条错了、错在哪」，
   * 所以失败项排在成功项之前，并且跟着原 SQL。
   */
  it('部分失败时失败项排在成功项之前并附原 SQL', () => {
    const r = buildBatchSummaryResult(result({
      message: '',
      hasErrors: true,
      batchItems: [
        item({ index: 1, sqlType: 'INSERT', sql: 'INSERT INTO t VALUES (1)', message: '影响 1 行' }),
        item({ index: 2, sqlType: 'INSERT', sql: 'INSERT INTO t VALUES (1)', success: false, message: 'Duplicate entry' }),
        item({ index: 3, sqlType: 'INSERT', sql: 'INSERT INTO t VALUES (2)', message: '影响 1 行' })
      ]
    }))
    expect(r.breadcrumb).toBe('部分执行失败')
    expect(r.code).toContain('执行完成：2 条成功，1 条失败')
    const failedAt = r.code!.indexOf('【失败】')
    const successAt = r.code!.indexOf('【成功】')
    expect(failedAt).toBeGreaterThan(-1)
    expect(successAt).toBeGreaterThan(failedAt)
    expect(r.code).toContain('2. [失败] INSERT - Duplicate entry')
    expect(r.code).toContain('   INSERT INTO t VALUES (1)')
    expect(r.hasErrors).toBe(true)
  })

  it('全失败时面包屑是「执行失败」', () => {
    const r = buildBatchSummaryResult(result({
      hasErrors: true,
      batchItems: [
        item({ index: 1, sqlType: 'INSERT', sql: 'x', success: false, message: 'e1' }),
        item({ index: 2, sqlType: 'INSERT', sql: 'y', success: false, message: 'e2' })
      ]
    }))
    expect(r.breadcrumb).toBe('执行失败')
    expect(r.code).toContain('【失败】')
    expect(r.code).not.toContain('【成功】')
  })

  it('后端消息优先于自算汇总行', () => {
    const r = buildBatchSummaryResult(result({
      message: '后端说的话',
      batchItems: [item({ index: 1, sqlType: 'INSERT' })]
    }))
    expect(r.subtitle).toBe('后端说的话')
    expect(r.code!.startsWith('后端说的话')).toBe(true)
  })

  it('批次项缺 sqlType 时用 SQL 占位', () => {
    const r = buildBatchSummaryResult(result({
      batchItems: [item({ index: 1, sqlType: undefined, message: '执行成功' })]
    }))
    expect(r.code).toContain('1. [成功] SQL - 执行成功')
  })

  it('汇总结果透传 batchItems 给下游（AI 修复、日志）', () => {
    const items = [item({ index: 1, sqlType: 'INSERT' }), item({ index: 2, sqlType: 'INSERT' })]
    expect(buildBatchSummaryResult(result({ batchItems: items })).batchItems).toHaveLength(2)
  })
})

describe('findFirstFailedBatchItem：喂给 AI 自动修复', () => {
  it('取最先出错的那条，不是最后一条', () => {
    const found = findFirstFailedBatchItem(result({
      batchItems: [
        item({ index: 1 }),
        item({ index: 2, success: false, message: 'first error' }),
        item({ index: 3, success: false, message: 'second error' })
      ]
    }))
    expect(found?.index).toBe(2)
    expect(found?.message).toBe('first error')
  })

  it('全成功时返回 undefined', () => {
    expect(findFirstFailedBatchItem(result({
      batchItems: [item({ index: 1 }), item({ index: 2 })]
    }))).toBeUndefined()
  })

  it('空批次与缺字段都返回 undefined', () => {
    expect(findFirstFailedBatchItem(result({ batchItems: [] }))).toBeUndefined()
    expect(findFirstFailedBatchItem(result({ batchItems: undefined }))).toBeUndefined()
  })

  /** 只认显式 `success === false`，success 缺失不算失败，免得把未知状态当错误喂给 AI。 */
  it('success 缺失不算失败', () => {
    expect(findFirstFailedBatchItem(result({
      batchItems: [{ index: 1, sql: 'x', sqlType: 'INSERT' } as SqlBatchItem]
    }))).toBeUndefined()
  })
})

describe('canUseServerPagedQuery：读语句前缀', () => {
  it.each([
    'SELECT * FROM users',
    'select * from users',
    'SHOW TABLES',
    'DESC users',
    'DESCRIBE users',
    'EXPLAIN SELECT * FROM users',
    'WITH t AS (SELECT 1) SELECT * FROM t',
    'VALUES (1), (2)',
    'TABLE users'
  ])('%s 可走服务端分页', sql => {
    expect(canUseServerPagedQuery(sql, 'MYSQL')).toBe(true)
  })

  it.each([
    "INSERT INTO users(name) VALUES('a')",
    "UPDATE users SET name='a'",
    'DELETE FROM users',
    'CREATE TABLE t (id INT)',
    'DROP TABLE users',
    'TRUNCATE TABLE users',
    'ALTER TABLE users ADD age INT',
    'CALL sp_x()',
    'SET autocommit = 1',
    'BEGIN',
    'COMMIT',
    'GRANT SELECT ON t TO u',
    '',
    '   '
  ])('%s 不走服务端分页', sql => {
    expect(canUseServerPagedQuery(sql, 'MYSQL')).toBe(false)
  })

  it('前导注释剥掉后仍识别为读语句', () => {
    expect(canUseServerPagedQuery('-- 查用户\nSELECT * FROM users', 'MYSQL')).toBe(true)
    expect(canUseServerPagedQuery('/* 查用户 */ SELECT * FROM users', 'MYSQL')).toBe(true)
    expect(canUseServerPagedQuery('/* 多行\n注释 */\nSELECT 1', 'MYSQL')).toBe(true)
  })

  it('注释掉的 SELECT 不算读语句', () => {
    expect(canUseServerPagedQuery('-- SELECT * FROM users', 'MYSQL')).toBe(false)
  })

  it('SELECT 打头的词不算 SELECT（词边界）', () => {
    expect(canUseServerPagedQuery('SELECTED_VALUE()', 'MYSQL')).toBe(false)
  })

  it('单条语句带结尾分号仍可分页', () => {
    expect(canUseServerPagedQuery('SELECT * FROM users;', 'MYSQL')).toBe(true)
  })

  it('多条语句一律不分页', () => {
    expect(canUseServerPagedQuery('SELECT 1; SELECT 2', 'MYSQL')).toBe(false)
    expect(canUseServerPagedQuery("INSERT INTO t VALUES(1); SELECT * FROM t", 'MYSQL')).toBe(false)
  })

  it('分号在字符串内不算分隔符，仍是单条', () => {
    expect(canUseServerPagedQuery("SELECT * FROM t WHERE s = 'a;b'", 'MYSQL')).toBe(true)
  })
})

/**
 * 方言感知是这个闸门的关键：拿单一切分规则去数语句，
 * `SELECT ... GO SELECT ...` 在 SQL Server 上会被当成一条送去分页接口，
 * 服务端直接语法错误。
 */
describe('canUseServerPagedQuery：方言感知的语句切分', () => {
  it('MySQL：DELIMITER 块算一条，但不是读语句', () => {
    const sql = 'DELIMITER $$\nCREATE PROCEDURE p() BEGIN SELECT 1; END$$\nDELIMITER ;'
    expect(canUseServerPagedQuery(sql, 'MYSQL')).toBe(false)
  })

  it('PostgreSQL：dollar-quote 体内的分号不切分', () => {
    const sql = "CREATE FUNCTION f() RETURNS int AS $$ BEGIN RETURN 1; END; $$ LANGUAGE plpgsql"
    expect(canUseServerPagedQuery(sql, 'POSTGRESQL')).toBe(false)
  })

  it('PostgreSQL：单条 SELECT 正常分页', () => {
    expect(canUseServerPagedQuery('SELECT * FROM "public"."users"', 'POSTGRESQL')).toBe(true)
  })

  it('Oracle：斜杠分隔的两条语句不分页', () => {
    expect(canUseServerPagedQuery('SELECT * FROM dual\n/\nSELECT * FROM dual\n/', 'ORACLE')).toBe(false)
  })

  it('Oracle：单条 SELECT 带结尾斜杠仍可分页', () => {
    expect(canUseServerPagedQuery('SELECT * FROM employees\n/', 'ORACLE')).toBe(true)
  })

  it('Oracle：PL/SQL 匿名块不是读语句', () => {
    expect(canUseServerPagedQuery('BEGIN NULL; END;\n/', 'ORACLE')).toBe(false)
  })

  it('SQL Server：GO 分隔的两条 SELECT 不分页', () => {
    expect(canUseServerPagedQuery('SELECT 1\nGO\nSELECT 2\nGO', 'SQLSERVER')).toBe(false)
  })

  it('SQL Server：单条 SELECT 带结尾 GO 仍可分页', () => {
    expect(canUseServerPagedQuery('SELECT * FROM [dbo].[users]\nGO', 'SQLSERVER')).toBe(true)
  })

  it('SQL Server：GO 的重复次数写法同样切分', () => {
    expect(canUseServerPagedQuery('SELECT 1\nGO 3\nSELECT 2', 'SQLSERVER')).toBe(false)
  })

  it('SQL Server：语句内出现 go 字样不当批次分隔符', () => {
    expect(canUseServerPagedQuery("SELECT * FROM t WHERE name = 'go'", 'SQLSERVER')).toBe(true)
  })

  it('dbType 缺失时退化为默认切分，读语句判定不受影响', () => {
    expect(canUseServerPagedQuery('SELECT * FROM users')).toBe(true)
    expect(canUseServerPagedQuery('SELECT 1; SELECT 2')).toBe(false)
  })
})
