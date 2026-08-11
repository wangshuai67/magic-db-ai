import { APIRequestContext, expect, Page } from '@playwright/test'
import { DatabaseConfig } from '../config/databases'
import { DesignerDialect } from '../config/designer-dialects'
import {
  apiEvictMetadataCache,
  apiExecuteSql,
  apiGetSqlSafety,
  apiUpdateSqlSafety,
} from './api-helpers'

export function quoteIdentifier(name: string, dialect: DesignerDialect): string {
  const end = (dialect as any).quoteEndChar ?? dialect.quoteChar
  return `${dialect.quoteChar}${name}${end}`
}

export function buildCreateTableSql(
  tableName: string,
  dialect: DesignerDialect,
): string {
  const qt = (n: string) => quoteIdentifier(n, dialect)
  const isSQLite = dialect.dbType === 'SQLite'
  const pkExtras = isSQLite
    ? ' PRIMARY KEY AUTOINCREMENT'
    : dialect.autoIncrement
      ? ` ${dialect.autoIncrement}`
      : ''
  const pkClause = isSQLite
    ? ''
    : `,\n  PRIMARY KEY (${qt('id')})`
  const idNullable = isSQLite ? '' : ' NOT NULL'
  const valType = isSQLite ? 'INTEGER' : 'BIGINT'
  return `CREATE TABLE ${qt(tableName)} (
  ${qt('id')} ${dialect.defaultPkType}${idNullable}${pkExtras},
  ${qt('name')} ${dialect.defaultStringType},
  ${qt('val')} ${valType} DEFAULT 0${pkClause}
)`
}

export function buildDropTableSql(
  tableName: string,
  dialect: DesignerDialect,
): string {
  const qt = (n: string) => quoteIdentifier(n, dialect)
  if (dialect.dbType === 'Oracle') {
    return `DROP TABLE ${qt(tableName)}`
  }
  return `DROP TABLE IF EXISTS ${qt(tableName)}`
}

export async function forceDropTableForDialect(
  request: APIRequestContext,
  dataSourceId: number,
  databaseName: string,
  dialect: DesignerDialect,
  tableName: string,
) {
  const original = await apiGetSqlSafety(request)
  try {
    await apiUpdateSqlSafety(request, {
      guardEnabled: false,
      readOnlyDefault: original.readOnlyDefault,
    })
    const dropResult = await apiExecuteSql(request, {
      dataSourceId,
      databaseName,
      sql: buildDropTableSql(tableName, dialect),
    })
    const isMissingOracleTable = dialect.dbType === 'Oracle' && /ORA-00942/.test(dropResult.message || '')
    expect(
      dropResult.success || isMissingOracleTable,
      dropResult.message || `Failed to drop ${dialect.dbType} table ${tableName}`,
    ).toBe(true)
    await apiEvictMetadataCache(request, dataSourceId)
  } finally {
    await apiUpdateSqlSafety(request, original)
  }
}

export async function createFixtureTableForDialect(
  request: APIRequestContext,
  dataSourceId: number,
  databaseName: string,
  dialect: DesignerDialect,
  tableName: string,
) {
  await forceDropTableForDialect(request, dataSourceId, databaseName, dialect, tableName)
  const createResult = await apiExecuteSql(request, {
    dataSourceId,
    databaseName,
    sql: buildCreateTableSql(tableName, dialect),
  })
  expect(createResult.success, createResult.message || `Failed to create ${dialect.dbType} table ${tableName}`).toBe(true)
  const qt = (n: string) => quoteIdentifier(n, dialect)
  const insertResult = await apiExecuteSql(request, {
    dataSourceId,
    databaseName,
    sql: `INSERT INTO ${qt(tableName)} (name, val) VALUES ('alpha', 1), ('beta', 2)`,
  })
  expect(insertResult.success, insertResult.message || `Failed to seed ${dialect.dbType} table ${tableName}`).toBe(true)
  expect(insertResult.updateCount, `Expected two seed rows in ${dialect.dbType} table ${tableName}`).toBe(2)
  await apiEvictMetadataCache(request, dataSourceId)
}

export async function fillDesignerColumn(
  page: Page,
  rowIndex: number,
  columnName: string,
  dataType?: string,
) {
  const typeMatch = dataType?.match(/^([A-Za-z][A-Za-z0-9_ ]*)(?:\((\d+)(?:,\s*(\d+))?\))?$/)
  const typeName = typeMatch?.[1]?.trim() || dataType
  const columnSize = typeMatch?.[2]
  const decimalDigits = typeMatch?.[3]
  const rows = page.locator('.td-col-table .el-table__row')
  await expect(rows.nth(rowIndex)).toBeVisible({ timeout: 10000 })
  const row = rows.nth(rowIndex)
  const nameInput = row.locator('.el-input input').first()
  await expect(nameInput).toBeVisible({ timeout: 10000 })
  await nameInput.fill(columnName)
  await nameInput.blur()

  if (typeName) {
    // The data type cell is an el-select.
    const typeSelect = row.locator('.el-select').first()
    if (await typeSelect.isVisible().catch(() => false)) {
      await typeSelect.click()
      await page.waitForTimeout(300)
      const option = page.locator('.el-select-dropdown__item').filter({ hasText: new RegExp(`^\\s*${typeName}\\s*$`, 'i') }).first()
      if (await option.isVisible().catch(() => false)) {
        await option.click()
      } else {
        // Fallback: filterable select allows typing.
        const typeInput = row.locator('.el-select input').first()
        await typeInput.fill(typeName)
        await page.keyboard.press('Enter')
        await page.waitForTimeout(300)
      }
      await nameInput.click() // blur the type cell to trigger DDL update
      await page.waitForTimeout(300)
    }
  }

  if (columnSize) {
    const lengthInput = row.locator('input[type="number"]').first()
    if (await lengthInput.isVisible().catch(() => false)) {
      await lengthInput.fill(columnSize)
      await lengthInput.blur()
    }
  }

  if (decimalDigits) {
    const precisionInput = row.locator('input[type="number"]').nth(1)
    if (await precisionInput.isVisible().catch(() => false)) {
      await precisionInput.fill(decimalDigits)
      await precisionInput.blur()
    }
  }
}

export async function expectDdlContains(page: Page, text: string | RegExp) {
  const ddl = page.locator('.td-ddl-code').first()
  if (typeof text === 'string') {
    // DDL databases such as Oracle may return identifiers in upper case; do a case-insensitive check.
    const expected = text.toLowerCase()
    await expect.poll(async () => (await ddl.textContent() || '').toLowerCase().includes(expected), {
      timeout: 10000,
      message: `Expected DDL to contain: ${text}`,
    }).toBe(true)
  } else {
    await expect(ddl).toContainText(text, { timeout: 10000 })
  }
}
