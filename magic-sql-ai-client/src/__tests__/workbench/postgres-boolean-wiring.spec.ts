import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')
const dataGrid = readFileSync(resolve(root, 'src/components/datagrid/DataGrid.vue'), 'utf8')
const outputPanel = readFileSync(resolve(root, 'src/components/workbench/OutputPanel.vue'), 'utf8')

describe('PostgreSQL boolean result-grid wiring', () => {
  it('passes the active dialect into DataGrid boolean parsing and SQL previews', () => {
    expect(dataGrid).toContain('dbType?: string')
    expect(dataGrid).toContain('parseBooleanCellValue(p.newValue, p.oldValue, dt, props.dbType)')
    expect(outputPanel).toContain(':db-type="dbType"')
    expect(outputPanel).toContain('postgresBooleanLiteral(v, props.dbType) ?? (v ? \'1\' : \'0\')')
  })
})
