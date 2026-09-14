import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
const source = readFileSync(resolve(process.cwd(), 'e2e/tests/42-four-db-object-metadata.spec.ts'), 'utf8')
describe('four database object metadata E2E contract', () => {
  it('uses a strict four-database gate without runtime skip', () => {
    expect(source).toContain('requireFourDbConfigs()')
    expect(source).not.toMatch(/test\.skip\(true/)
  })
  it('verifies tables, views, columns, keys, indices, DDL, and cache eviction', () => {
    for (const token of ['apiGetTables', 'apiGetViews', 'apiGetTableDetail', 'primaryKey', 'indices', 'foreignKeys', '/metadata/ddl/table', 'apiEvictMetadataCache']) expect(source).toContain(token)
  })
  it('drops dependent objects in order and scans object/datasource residue', () => {
    expect(source).toContain("['view', `DROP VIEW")
    expect(source).toContain("['child', d.dropTableSql")
    expect(source).toContain('object residue=')
    expect(source).toContain('metadata datasource residue')
  })
})
