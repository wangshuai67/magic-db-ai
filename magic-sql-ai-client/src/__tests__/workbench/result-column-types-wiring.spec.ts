import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')
const workbench = readFileSync(resolve(root, 'src/views/WorkbenchView.vue'), 'utf8')

describe('result JDBC column metadata wiring', () => {
  it('keeps response metadata on columns and sends it with database result queries', () => {
    expect(workbench).toContain("function buildSqlResultColumns(columns: string[] = [], columnTypes?: SqlResult['columnTypes'])")
    expect(workbench).toContain('jdbcType: type?.jdbcType')
    expect(workbench).toContain('typeName: type?.typeName')
    expect(workbench).toContain('const columnTypes = Object.fromEntries(resultState.value.columns.flatMap')
    expect(workbench).toContain('columnTypes,')
    expect(workbench.match(/buildSqlResultColumns\(res\.columns \|\| \[\], res\.columnTypes\)/g)).toHaveLength(3)
  })
})
