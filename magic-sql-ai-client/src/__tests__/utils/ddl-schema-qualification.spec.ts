import { describe, expect, it } from 'vitest'
import {
  tref,
  generateCreateTableSql,
  generateAlterTableSql,
  generateAddForeignKeySql,
  generateDropTableSql,
  type DesignerColumn,
  type DesignerIndex
} from '../../utils/ddlGenerator'
import type { ColumnVO, IndexVO } from '../../api/metadata'

function col(name: string, over: Partial<DesignerColumn> = {}): DesignerColumn {
  return {
    columnName: name,
    dataType: 'VARCHAR',
    columnSize: 50,
    nullable: true,
    primaryKey: false,
    autoIncrement: false,
    defaultValue: '',
    columnComment: '',
    ...over
  } as DesignerColumn
}

describe('tref', () => {
  it('无 schema 时与 q(tableName) 等价', () => {
    expect(tref('user', 'MYSQL')).toBe('`user`')
    expect(tref('user', 'MYSQL', '')).toBe('`user`')
  })

  it('按方言加 schema 前缀', () => {
    expect(tref('ORDERS', 'SQLSERVER', 'sales')).toBe('[sales].[ORDERS]')
    expect(tref('orders', 'POSTGRESQL', 'analytics')).toBe('"analytics"."orders"')
    expect(tref('emp', 'ORACLE', 'scott')).toBe('"SCOTT"."EMP"')
  })
})

describe('CREATE TABLE 带 schema 限定', () => {
  const columns = [col('id', { dataType: 'INT', primaryKey: true, nullable: false }), col('name')]
  const indices: DesignerIndex[] = []

  it('SQLServer：CREATE TABLE 落到指定 schema', () => {
    const sql = generateCreateTableSql('ORDERS', '', columns, indices, 'SQLSERVER', [], [], undefined, 'sales')
    expect(sql).toContain('CREATE TABLE [sales].[ORDERS]')
  })

  it('PostgreSQL：CREATE TABLE 与 COMMENT ON 都带 schema', () => {
    const withComment = [col('id', { dataType: 'INT', columnComment: '主键' })]
    const sql = generateCreateTableSql('orders', '订单表', withComment, indices, 'POSTGRESQL', [], [], undefined, 'analytics')
    expect(sql).toContain('CREATE TABLE "analytics"."orders"')
    expect(sql).toContain('COMMENT ON TABLE "analytics"."orders"')
    expect(sql).toContain('COMMENT ON COLUMN "analytics"."orders"."id"')
  })

  it('不传 schema 时行为不变（MySQL 系不受影响）', () => {
    const sql = generateCreateTableSql('user', '', columns, indices, 'MYSQL')
    expect(sql).toContain('CREATE TABLE `user`')
    expect(sql).not.toContain('.`user`')
  })

  it('索引语句的 ON 子句也带 schema', () => {
    const idx: DesignerIndex[] = [{ indexName: 'idx_name', columnNames: ['name'], unique: false } as DesignerIndex]
    const sql = generateCreateTableSql('orders', '', columns, idx, 'POSTGRESQL', [], [], undefined, 'analytics')
    expect(sql).toContain('ON "analytics"."orders"')
  })
})

describe('ALTER TABLE 带 schema 限定', () => {
  const oldColumns: ColumnVO[] = [
    { columnName: 'id', dataType: 'INT', nullable: false, primaryKey: true } as ColumnVO
  ]
  const oldIndices: IndexVO[] = []

  it('SQLServer：新增列的 ALTER 落到指定 schema', () => {
    const columns = [
      col('id', { dataType: 'INT', nullable: false, primaryKey: true, _origColumnName: 'id' }),
      col('memo', { _status: 'new' })
    ]
    const sql = generateAlterTableSql(
      'ORDERS', '', '', columns, [], 'SQLSERVER', oldColumns, oldIndices,
      [], [], undefined, undefined, 'sales'
    )
    expect(sql).toContain('ALTER TABLE [sales].[ORDERS]')
    expect(sql).not.toMatch(/ALTER TABLE \[ORDERS\]/)
  })

  it('PostgreSQL：删除列的 ALTER 带 schema', () => {
    const columns = [
      col('id', { dataType: 'INT', nullable: false, primaryKey: true, _origColumnName: 'id' }),
      col('memo', { _status: 'deleted', _origColumnName: 'memo' })
    ]
    const sql = generateAlterTableSql(
      'orders', '', '', columns, [], 'POSTGRESQL', oldColumns, oldIndices,
      [], [], undefined, undefined, 'analytics'
    )
    expect(sql).toContain('ALTER TABLE "analytics"."orders" DROP COLUMN "memo"')
  })

  it('不传 schema 时与旧行为一致', () => {
    const columns = [
      col('id', { dataType: 'INT', nullable: false, primaryKey: true, _origColumnName: 'id' }),
      col('memo', { _status: 'new' })
    ]
    const sql = generateAlterTableSql('user', '', '', columns, [], 'MYSQL', oldColumns, oldIndices)
    expect(sql).toContain('ALTER TABLE `user`')
  })
})

describe('其他 DDL 入口', () => {
  it('外键语句带 schema', () => {
    const sql = generateAddForeignKeySql(
      'ORDERS',
      { constraintName: 'fk_u', columnName: 'uid', referencedTableName: 'USERS', referencedColumnName: 'id' } as any,
      'SQLSERVER',
      'sales'
    )
    expect(sql).toContain('ALTER TABLE [sales].[ORDERS]')
  })

  it('DROP TABLE 带 schema', () => {
    expect(generateDropTableSql('ORDERS', 'SQLSERVER', 'sales')).toBe('DROP TABLE IF EXISTS [sales].[ORDERS];')
    expect(generateDropTableSql('user', 'MYSQL')).toBe('DROP TABLE IF EXISTS `user`;')
  })
})
