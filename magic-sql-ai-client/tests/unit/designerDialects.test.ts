import { describe, expect, it } from 'vitest'
import { DESIGNER_DIALECTS, getDesignerDialect } from '../../e2e/config/designer-dialects'
import { quoteIdentifier } from '../../e2e/helpers/designer-helpers'

describe('designer-dialects 九引擎覆盖（2026-09-09 P1）', () => {
  it('DM / KingbaseES 方言条目存在（29 号扩引擎依赖）', () => {
    expect(getDesignerDialect('DM')).toBeDefined()
    expect(getDesignerDialect('KingbaseES')).toBeDefined()
  })

  it('DM 为 Oracle 兼容形态：双引号 + 库即 schema（无第二层 schema）', () => {
    const dm = DESIGNER_DIALECTS.DM
    expect(dm.quoteChar).toBe('"')
    expect(dm.schemaOrCatalog).toBe('schema')
    expect(dm.uiDatabaseName).toBe('MAGIC_TEST')
    expect(dm.uiSchemaName).toBeUndefined()
    expect(quoteIdentifier('CORE_X', dm)).toBe('"CORE_X"')
  })

  it('KingbaseES 为 PG 形态：双引号 + public schema', () => {
    const kb = DESIGNER_DIALECTS.KingbaseES
    expect(kb.quoteChar).toBe('"')
    expect(kb.uiSchemaName).toBe('public')
    expect(quoteIdentifier('core_x', kb)).toBe('"core_x"')
  })

  it('既有方言不受影响（核心方言键全部存在）', () => {
    for (const t of ['MySQL', 'MariaDB', 'PostgreSQL', 'openGauss', 'SQLServer', 'Oracle', 'TiDB', 'ClickHouse', 'SQLite', 'DM', 'KingbaseES']) {
      expect(getDesignerDialect(t), `${t} 方言应存在`).toBeDefined()
    }
    expect(Object.keys(DESIGNER_DIALECTS).length).toBeGreaterThanOrEqual(10)
  })
})
