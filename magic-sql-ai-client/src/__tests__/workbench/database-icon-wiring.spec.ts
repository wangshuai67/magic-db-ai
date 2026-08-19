import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveDatabaseIconKey } from '../../catalog/databasePresentation'

const workbenchSource = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf8')

describe('Workbench database icon wiring', () => {
  it('keeps dbType compatibility while passing stable icon keys to both DbIcon call sites', () => {
    const treeIcon = workbenchSource.match(
      /<DbIcon\s+v-if="data\.nodeKind === 'conn'"[\s\S]*?\/>/,
    )?.[0]

    expect(workbenchSource).toContain(
      "import { resolveDatabaseIconKey } from '../catalog/databasePresentation'",
    )
    expect(treeIcon).toContain(
      ':db-type="data.dbType || connections.find(c => c.id === data.connId)?.dbType || \'\'"',
    )
    expect(treeIcon).toContain(
      ':icon-key="resolveDatabaseIconKey(data.dbType || connections.find(c => c.id === data.connId)?.dbType)"',
    )
    expect(workbenchSource).toContain(
      '<DbIcon :db-type="c.dbType" :icon-key="resolveDatabaseIconKey(c.dbType)" :size="14" />',
    )
  })

  it.each([
    ['SQLSERVER', 'sqlserver'],
    ['SQL Server', 'sqlserver'],
    ['MSSQL', 'sqlserver'],
  ])('normalizes backend enum, display name, and historical value %s', (dbType, iconKey) => {
    expect(resolveDatabaseIconKey(dbType)).toBe(iconKey)
  })
})
