import { describe, expect, it } from 'vitest'
import { buildErForwardEngineeringPlan } from './erForwardEngineering'
import type { ErModelRelation, ErModelTable } from './erModelStorage'

function fixtures(): { tables: ErModelTable[]; relation: ErModelRelation } {
  const parent: ErModelTable = {
    id: 'parent-id', name: 'er_parent', fromDb: false,
    columns: [
      { id: 'parent-pk', name: 'id', dataType: 'INTEGER', nullable: false, defaultValue: '', comment: '', primaryKey: true, autoIncrement: false, foreignKey: false },
      { id: 'parent-code', name: 'code', dataType: 'VARCHAR(120)', nullable: false, defaultValue: 'seed', comment: 'business code', primaryKey: false, autoIncrement: false, foreignKey: false },
    ],
    indices: [{ name: 'uk_er_parent_code', unique: true, columns: ['code'] }],
  }
  const child: ErModelTable = {
    id: 'child-id', name: 'er_child', fromDb: false,
    columns: [
      { id: 'child-pk', name: 'id', dataType: 'INTEGER', nullable: false, defaultValue: '', comment: '', primaryKey: true, autoIncrement: false, foreignKey: false },
      { id: 'child-parent', name: 'parent_id', dataType: 'INTEGER', nullable: false, defaultValue: '', comment: '', primaryKey: false, autoIncrement: false, foreignKey: true },
      { id: 'child-note', name: 'note', dataType: 'VARCHAR(80)', nullable: true, defaultValue: 'draft', comment: '', primaryKey: false, autoIncrement: false, foreignKey: false },
    ],
    indices: [{ name: 'idx_er_child_parent', unique: false, columns: ['parent_id'] }],
  }
  const relation: ErModelRelation = {
    id: 'relation-1', sourceTable: parent.id, sourceColumn: 'id', targetTable: child.id, targetColumn: 'parent_id',
    columnMappings: [{ sourceColumn: 'id', targetColumn: 'parent_id' }],
  }
  return { tables: [child, parent], relation }
}

describe('buildErForwardEngineeringPlan', () => {
  it('builds executable SQLite DDL in parent-to-child order with constraints and indexes', () => {
    const { tables, relation } = fixtures()
    const plan = buildErForwardEngineeringPlan(tables, [relation], 'SQLite')
    expect(plan.orderedTableIds).toEqual(['parent-id', 'child-id'])
    expect(plan.sql.indexOf('CREATE TABLE "er_parent"')).toBeLessThan(plan.sql.indexOf('CREATE TABLE "er_child"'))
    expect(plan.sql).toContain('"code" VARCHAR(120) NOT NULL DEFAULT \'seed\'')
    expect(plan.sql).toContain('PRIMARY KEY ("id")')
    expect(plan.sql).toContain('CREATE UNIQUE INDEX "uk_er_parent_code"')
    expect(plan.sql).toContain('CREATE INDEX "idx_er_child_parent"')
    expect(plan.sql).toContain('FOREIGN KEY ("parent_id") REFERENCES "er_parent"("id")')
    expect(plan.sql).not.toContain('ALTER COLUMN')
    expect(plan.sql).not.toContain('ALTER TABLE')
    expect(plan.sql).not.toContain('COMMENT ON COLUMN')
  })

  it.each([
    { dbType: 'MySQL', parent: '`er_parent`', child: '`er_child`' },
    { dbType: 'PostgreSQL', parent: '"er_parent"', child: '"er_child"' },
  ])('creates all tables before deferred foreign keys for $dbType', ({ dbType, parent, child }) => {
    const { tables, relation } = fixtures()
    const plan = buildErForwardEngineeringPlan(tables, [relation], dbType)
    const lastCreate = plan.sql.lastIndexOf('CREATE TABLE')
    const addForeignKey = plan.sql.indexOf('ADD CONSTRAINT')
    expect(addForeignKey).toBeGreaterThan(lastCreate)
    expect(plan.sql).toContain('ALTER TABLE ' + child)
    expect(plan.sql).toContain('REFERENCES ' + parent)
  })

  it('keeps cyclic models executable for non-SQLite dialects and reports the cycle', () => {
    const { tables, relation } = fixtures()
    const reverse: ErModelRelation = {
      id: 'relation-2', sourceTable: 'child-id', sourceColumn: 'id', targetTable: 'parent-id', targetColumn: 'id',
      columnMappings: [{ sourceColumn: 'id', targetColumn: 'id' }],
    }
    const plan = buildErForwardEngineeringPlan(tables, [relation, reverse], 'PostgreSQL')
    expect(plan.warnings).toContain('检测到循环依赖：已先创建所有表，再添加外键约束。')
    expect(plan.sql.match(/CREATE TABLE/g)).toHaveLength(2)
    expect(plan.sql.match(/ADD CONSTRAINT/g)).toHaveLength(2)
    expect(plan.sql.indexOf('ADD CONSTRAINT')).toBeGreaterThan(plan.sql.lastIndexOf('CREATE TABLE'))
  })

  // 不带限定名时，DDL 落到哪个 schema 取决于会话默认值。SQL Server 尤其危险：
  // 后端切上下文只发 USE [db]（T-SQL 没有会话级 default schema 语法），所以对象树上
  // 选中 sales schema 做正向工程，表会静默建到 dbo 里去。
  it.each([
    { dbType: 'SQLServer', create: 'CREATE TABLE [sales].[er_parent]', alter: 'ALTER TABLE [sales].[er_child]', ref: 'REFERENCES [sales].[er_parent]' },
    { dbType: 'PostgreSQL', create: 'CREATE TABLE "sales"."er_parent"', alter: 'ALTER TABLE "sales"."er_child"', ref: 'REFERENCES "sales"."er_parent"' },
    // Oracle 走生成器既有约定：标识符统一大写
    { dbType: 'Oracle', create: 'CREATE TABLE "SALES"."ER_PARENT"', alter: 'ALTER TABLE "SALES"."ER_CHILD"', ref: 'REFERENCES "SALES"."ER_PARENT"' },
    { dbType: 'MySQL', create: 'CREATE TABLE `sales`.`er_parent`', alter: 'ALTER TABLE `sales`.`er_child`', ref: 'REFERENCES `sales`.`er_parent`' },
  ])('qualifies every generated object with the selected schema for $dbType', ({ dbType, create, alter, ref }) => {
    const { tables, relation } = fixtures()
    const plan = buildErForwardEngineeringPlan(tables, [relation], dbType, 'sales')
    expect(plan.sql).toContain(create)
    expect(plan.sql).toContain(alter)
    expect(plan.sql).toContain(ref)
  })

  // 下面两条对应 Oracle 上实测的 ORA-00907：正向工程生成的 DDL 直接执行失败。
  it('puts DEFAULT before NOT NULL for Oracle, which rejects the reverse order', () => {
    const { tables, relation } = fixtures()
    const plan = buildErForwardEngineeringPlan(tables, [relation], 'Oracle')
    expect(plan.sql).toContain(`"CODE" VARCHAR(120) DEFAULT 'seed' NOT NULL`)
    expect(plan.sql).not.toContain('NOT NULL DEFAULT')
  })

  it('omits ON UPDATE and unspellable ON DELETE rules for Oracle foreign keys', () => {
    const { tables, relation } = fixtures()
    const plan = buildErForwardEngineeringPlan(tables, [relation], 'Oracle')
    expect(plan.sql).toContain('FOREIGN KEY ("PARENT_ID") REFERENCES "ER_PARENT"("ID");')
    expect(plan.sql).not.toContain('ON UPDATE')
    expect(plan.sql).not.toContain('ON DELETE NO ACTION')
  })

  it('keeps the referential actions other dialects do support', () => {
    const { tables, relation } = fixtures()
    const plan = buildErForwardEngineeringPlan(tables, [relation], 'PostgreSQL')
    expect(plan.sql).toContain('ON DELETE NO ACTION ON UPDATE NO ACTION')
    expect(plan.sql).toContain(`"code" VARCHAR(120) NOT NULL DEFAULT 'seed'`)
  })

  // Oracle 11g/XE 的标识符上限是 30；自动生成的 `fk_<子表>_<列>_<父表>` 很容易超，
  // 超了就是 ORA-00972，正向工程整批失败。
  // 表名本身合法（≤30），但拼成 `fk_<子表>_<列>_<父表>` 就超了 —— 这才是 T9 踩到的形态。
  const nearLimit = (tables: ErModelTable[], parentName: string, childName: string) => tables.map(table => (table.name === 'er_parent'
    ? { ...table, name: parentName, indices: [] }
    : { ...table, name: childName, indices: [] }))

  it('truncates auto-generated constraint names to the Oracle identifier limit', () => {
    const { tables, relation } = fixtures()
    const plan = buildErForwardEngineeringPlan(nearLimit(tables, 'er_forward_parent_3548mxzo', 'er_forward_child_3548mxzo'), [relation], 'Oracle')
    const names = (plan.sql.match(/ADD CONSTRAINT "([^"]+)"/g) || []).map(match => match.replace(/ADD CONSTRAINT "|"/g, ''))
    expect(names).toHaveLength(1)
    expect(names[0].length).toBeLessThanOrEqual(30)
  })

  it('keeps the longer limit other dialects allow', () => {
    const { tables, relation } = fixtures()
    const plan = buildErForwardEngineeringPlan(nearLimit(tables, 'er_forward_parent_3548mxzo', 'er_forward_child_3548mxzo'), [relation], 'PostgreSQL')
    const name = (plan.sql.match(/ADD CONSTRAINT "([^"]+)"/) || [])[1] || ''
    expect(name.length).toBeGreaterThan(30)
    expect(name.length).toBeLessThanOrEqual(63)
  })

  it('generates distinct names when two long models truncate to the same prefix', () => {
    const { tables, relation } = fixtures()
    const build = (suffix: string) => {
      const model = nearLimit(tables, 'er_forward_parent_' + suffix, 'er_forward_child_' + suffix)
      return (buildErForwardEngineeringPlan(model, [relation], 'Oracle').sql.match(/ADD CONSTRAINT "([^"]+)"/) || [])[1]
    }
    expect(build('3548mxzo')).not.toEqual(build('3548mxz1'))
  })

  // 用户自己填的名字不能偷偷改掉：改了他之后在库里按原名找索引会找不到。
  it('reports oversized user-supplied names instead of silently renaming them', () => {
    const { tables, relation } = fixtures()
    const named = tables.map(table => (table.name === 'er_parent'
      ? { ...table, indices: [{ name: 'uk_er_parent_code_with_a_name_far_too_long', unique: true, columns: ['code'] }] }
      : table))
    expect(() => buildErForwardEngineeringPlan(named, [relation], 'Oracle')).toThrow(/索引名.*超出 Oracle 标识符长度上限（30 字符，当前 42）/)
    expect(buildErForwardEngineeringPlan(named, [relation], 'PostgreSQL').sql)
      .toContain('"uk_er_parent_code_with_a_name_far_too_long"')
  })

  it('reports oversized table and column names for Oracle', () => {
    const { tables, relation } = fixtures()
    const longTable = tables.map(table => (table.name === 'er_parent' ? { ...table, name: 'er_parent_name_that_will_not_fit_in_oracle' } : table))
    expect(() => buildErForwardEngineeringPlan(longTable, [relation], 'Oracle')).toThrow(/表名.*超出 Oracle 标识符长度上限/)

    const longColumn = tables.map(table => (table.name === 'er_parent'
      ? { ...table, indices: [], columns: table.columns.map(column => (column.name === 'code' ? { ...column, name: 'code_column_name_that_will_not_fit_here' } : column)) }
      : table))
    expect(() => buildErForwardEngineeringPlan(longColumn, [relation], 'Oracle')).toThrow(/字段名.*超出 Oracle 标识符长度上限/)
  })

  it('leaves DDL unqualified when no schema is selected', () => {
    const { tables, relation } = fixtures()
    const plan = buildErForwardEngineeringPlan(tables, [relation], 'SQLServer')
    expect(plan.sql).toContain('CREATE TABLE [er_parent]')
    expect(plan.sql).not.toContain('].[er_parent]')
  })

  it('never qualifies SQLite, which has no schema concept', () => {
    const { tables, relation } = fixtures()
    const plan = buildErForwardEngineeringPlan(tables, [relation], 'SQLite', 'main')
    expect(plan.sql).toContain('CREATE TABLE "er_parent"')
    expect(plan.sql).not.toContain('"main"."er_parent"')
  })

  it('rejects invalid names, index columns and relation mappings with readable errors', () => {
    const { tables, relation } = fixtures()
    const invalidIndex = structuredClone(tables)
    invalidIndex[0].indices[0].columns = ['missing']
    expect(() => buildErForwardEngineeringPlan(invalidIndex, [relation], 'SQLite')).toThrow('引用了不存在的字段 missing')
    const invalidRelation = structuredClone(relation)
    invalidRelation.columnMappings[0].targetColumn = 'missing'
    expect(() => buildErForwardEngineeringPlan(tables, [invalidRelation], 'SQLite')).toThrow('不存在的子表字段 missing')
  })
})
