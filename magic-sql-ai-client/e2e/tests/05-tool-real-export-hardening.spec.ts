import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { spawn } from 'node:child_process'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSelect,
  apiExecuteSql,
  apiGetTableDetail,
  apiGetTables,
  apiGetTriggers,
  apiGetViews,
} from '../helpers/api-helpers'
import { parseCsvFile, parseJsonFile, parseXlsxFile, validateSqlFile } from '../helpers/file-validators'
import {
  captureDownload,
  clickContextMenuPath,
  expandTreeNode,
  openTreeContextMenu,
  treeNode,
  type ObjectTreeNodeTarget,
} from '../helpers/object-tree-helpers'
import { createRunId } from '../helpers/real-db-context'
import { writeRealE2eReport } from '../helpers/real-e2e-report'

async function triggerTableExport(page: Page, tableTarget: ObjectTreeNodeTarget, childLabel: string): Promise<void> {
  await openTreeContextMenu(page, tableTarget)
  await clickContextMenuPath(page, ['导出数据', childLabel])
}

async function executeSqliteScript(databaseFile: string, sqlFile: string): Promise<void> {
  const code = [
    'import sqlite3, sys',
    'db, sql_file = sys.argv[1], sys.argv[2]',
    "sql = open(sql_file, 'r', encoding='utf-8-sig').read()",
    'conn = sqlite3.connect(db)',
    'conn.executescript(sql)',
    'conn.commit()',
    'conn.close()',
  ].join('\n')
  await new Promise<void>((resolve, reject) => {
    const child = spawn('python', ['-c', code, databaseFile, sqlFile], { stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr += chunk.toString() })
    child.on('error', reject)
    child.on('exit', exitCode => exitCode === 0 ? resolve() : reject(new Error(stderr || `python exited with ${exitCode}`)))
  })
}

async function querySqliteRows(databaseFile: string, sql: string): Promise<Record<string, unknown>[]> {
  const code = [
    'import json, sqlite3, sys',
    'conn = sqlite3.connect(sys.argv[1])',
    'conn.row_factory = sqlite3.Row',
    'rows = [dict(row) for row in conn.execute(sys.argv[2]).fetchall()]',
    'conn.close()',
    'print(json.dumps(rows, ensure_ascii=False))',
  ].join('\n')
  return new Promise((resolve, reject) => {
    const child = spawn('python', ['-c', code, databaseFile, sql], { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk.toString() })
    child.stderr.on('data', chunk => { stderr += chunk.toString() })
    child.on('error', reject)
    child.on('exit', exitCode => {
      if (exitCode !== 0) reject(new Error(stderr || `python exited with ${exitCode}`))
      else resolve(JSON.parse(stdout || '[]') as Record<string, unknown>[])
    })
  })
}

function normalizeComparableRow(row: Record<string, unknown>): Record<string, string | null> {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value == null ? null : String(value)]))
}

test.describe('T3 real SQLite object-tree exports', () => {
  test.describe.configure({ mode: 'serial', retries: 0 })
  test('downloads parseable data files and executable full schema DDL', async ({ page, request }, testInfo) => {
    test.setTimeout(240_000)
    await page.setViewportSize({ width: 1600, height: 1200 })
    const runId = createRunId()
    const safeRunId = runId.replace(/[^a-zA-Z0-9_]/g, '_')
    const suffix = safeRunId.slice(-10)
    const connectionName = `E2E-SQLite-Export-${runId}`
    const targetName = `E2E-SQLite-Rebuild-${runId}`
    const tableName = `export_fixture_${suffix}`
    const parentTable = `export_parent_${suffix}`
    const auditTable = `export_audit_${suffix}`
    const viewName = `export_view_${suffix}`
    const triggerName = `export_trigger_${suffix}`
    const normalIndex = `idx_export_text_${suffix}`
    const uniqueIndex = `ux_export_big_${suffix}`
    const dataDir = path.resolve(process.cwd(), '..', '.data', `export-e2e-${suffix}`)
    const sourceFile = path.join(dataDir, 'source.db')
    const targetFile = path.join(dataDir, 'rebuilt.db')
    const downloadDir = path.join(dataDir, 'downloads')
    let sourceId: number | undefined
    let targetId: number | undefined

    await fs.mkdir(downloadDir, { recursive: true })
    try {
      sourceId = await apiCreateDataSource(request, {
        name: connectionName,
        dbType: 'SQLite',
        host: '',
        port: 0,
        databaseName: sourceFile,
        username: '',
        password: '',
        driverClass: 'org.sqlite.JDBC',
        url: `jdbc:sqlite:${sourceFile.replace(/\\/g, '/')}`,
      })
      await apiExecuteSql(request, {
        dataSourceId: sourceId,
        databaseName: 'main',
        sql: `CREATE TABLE "${parentTable}" (id INTEGER PRIMARY KEY, label TEXT NOT NULL)`,
      })
      await apiExecuteSql(request, {
        dataSourceId: sourceId,
        databaseName: 'main',
        sql: `CREATE TABLE "${auditTable}" (id INTEGER PRIMARY KEY AUTOINCREMENT, source_id INTEGER NOT NULL, action TEXT NOT NULL)`,
      })
      await apiExecuteSql(request, {
        dataSourceId: sourceId,
        databaseName: 'main',
        sql: `CREATE TABLE "${tableName}" (
          id INTEGER PRIMARY KEY,
          parent_id INTEGER NOT NULL,
          text_value TEXT NOT NULL,
          nullable_value TEXT,
          empty_value TEXT NOT NULL,
          decimal_value NUMERIC NOT NULL,
          boolean_value BOOLEAN NOT NULL,
          big_value TEXT NOT NULL DEFAULT '9007199254740993',
          blob_value BLOB,
          created_at TEXT NOT NULL DEFAULT '2026-07-16T08:00:00.000Z',
          status TEXT NOT NULL DEFAULT 'ACTIVE',
          FOREIGN KEY (parent_id) REFERENCES "${parentTable}"(id)
        )`,
      })
      await apiExecuteSql(request, { dataSourceId: sourceId, databaseName: 'main', sql: `CREATE INDEX "${normalIndex}" ON "${tableName}" (text_value)` })
      await apiExecuteSql(request, { dataSourceId: sourceId, databaseName: 'main', sql: `CREATE UNIQUE INDEX "${uniqueIndex}" ON "${tableName}" (big_value)` })
      await apiExecuteSql(request, { dataSourceId: sourceId, databaseName: 'main', sql: `CREATE VIEW "${viewName}" AS SELECT id, text_value, status FROM "${tableName}"` })
      await apiExecuteSql(request, {
        dataSourceId: sourceId,
        databaseName: 'main',
        sql: `CREATE TRIGGER "${triggerName}" AFTER INSERT ON "${tableName}" BEGIN INSERT INTO "${auditTable}" (source_id, action) VALUES (NEW.id, 'INSERT'); END`,
      })
      await apiExecuteSql(request, { dataSourceId: sourceId, databaseName: 'main', sql: `INSERT INTO "${parentTable}" (id, label) VALUES (10, '\u7236\u7ea7')` })
      await apiExecuteSql(request, {
        dataSourceId: sourceId,
        databaseName: 'main',
        sql: `INSERT INTO "${tableName}" (
          id, parent_id, text_value, nullable_value, empty_value, decimal_value,
          boolean_value, big_value, blob_value, created_at, status
        ) VALUES (
          1, 10, '\u4e2d\u6587, "double", ''single''\nline2', NULL, '', 12345.6789,
          TRUE, '9007199254740993', X'000FFF', '2026-07-16T08:00:00.000Z', 'ACTIVE'
        )`,
      })
      await apiEvictMetadataCache(request, sourceId)

      const databaseResult = await apiExecuteSelect(request, {
        dataSourceId: sourceId,
        databaseName: 'main',
        sql: `SELECT * FROM "${tableName}" ORDER BY id`,
      })
      expect(databaseResult.data).toHaveLength(1)
      const databaseRow = normalizeComparableRow(databaseResult.data[0])

      await page.addInitScript(() => {
        sessionStorage.setItem('session.localUnlocked', '1')
        localStorage.setItem('workbench.aiPanelCollapsed', 'true')
        localStorage.setItem('workbench.outputPanelCollapsed', 'false')
      })
      await page.goto(`/workspace?connectionId=${sourceId}`)
      await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })
      const connectionTarget: ObjectTreeNodeTarget = { type: 'connection', name: connectionName }
      const databaseTarget: ObjectTreeNodeTarget = {
        type: 'database',
        name: 'main',
        parentNames: [connectionName],
      }
      const tableFolderName = /^表(?:\s*\(\d[\d,]*\))?$/
      const tableFolderTarget: ObjectTreeNodeTarget = {
        type: 'folder',
        name: tableFolderName,
        parentNames: [connectionName, 'main'],
      }
      const tableTarget: ObjectTreeNodeTarget = {
        type: 'table',
        name: tableName,
        parentNames: [connectionName, 'main', tableFolderName],
      }
      await expandTreeNode(page, connectionTarget)
      await expandTreeNode(page, databaseTarget)
      await expandTreeNode(page, tableFolderTarget)
      const search = page.locator('.left-panel input').first()
      await expect(search).toBeVisible()
      await search.fill(tableName)
      await expect(treeNode(page, tableTarget)).toBeVisible({ timeout: 20_000 })

      const csvDownload = await captureDownload(page, () => triggerTableExport(page, tableTarget, '\u5feb\u901f\u5bfc\u51fa CSV'), downloadDir)
      const csvRows = await parseCsvFile(csvDownload.filePath)
      expect(csvRows).toHaveLength(1)
      expect(csvRows[0].text_value).toBe(databaseRow.text_value)
      expect(csvRows[0].nullable_value).toBe('\\N')
      expect(csvRows[0].empty_value).toBe('')
      expect(csvRows[0].big_value).toBe('9007199254740993')

      const jsonDownload = await captureDownload(page, () => triggerTableExport(page, tableTarget, '\u5feb\u901f\u5bfc\u51fa JSON'), downloadDir)
      const jsonRows = await parseJsonFile<Record<string, unknown>[]>(jsonDownload.filePath)
      expect(Array.isArray(jsonRows)).toBeTruthy()
      expect(jsonRows).toHaveLength(1)
      expect(normalizeComparableRow(jsonRows[0])).toEqual(databaseRow)

      const xlsxDownload = await captureDownload(page, () => triggerTableExport(page, tableTarget, '\u5bfc\u51fa XLSX'), downloadDir)
      const xlsxRows = await parseXlsxFile(xlsxDownload.filePath)
      expect(xlsxRows).toHaveLength(1)
      expect(String(xlsxRows[0].text_value)).toBe(databaseRow.text_value)
      expect(xlsxRows[0].nullable_value).toBeNull()
      expect(xlsxRows[0].empty_value).toBe('')
      expect(String(xlsxRows[0].big_value)).toBe('9007199254740993')

      const insertDownload = await captureDownload(page, () => triggerTableExport(page, tableTarget, '\u5bfc\u51fa INSERT SQL'), downloadDir)
      const insertSql = await validateSqlFile(insertDownload.filePath, [tableName, '9007199254740993'])
      expect(insertSql).toContain("'\u4e2d\u6587, \"double\", ''single''")
      expect(insertSql).toContain('NULL')
      expect(insertSql).toContain("''")

      await openTreeContextMenu(page, databaseTarget)
      await clickContextMenuPath(page, ['Schema / DDL', '高级 DDL 导出…'])
      const ddlDialog = page.locator('.el-dialog').filter({ hasText: '\u5bfc\u51fa Schema DDL' }).last()
      await expect(ddlDialog).toBeVisible({ timeout: 10_000 })
      const enableSwitch = async (label: string) => {
        const formItem = ddlDialog.locator('.el-form-item').filter({ hasText: label })
        const input = formItem.locator('[role="switch"]')
        if ((await input.getAttribute('aria-checked')) !== 'true') {
          await formItem.locator('.el-switch').click()
          await expect(input).toHaveAttribute('aria-checked', 'true')
        }
      }
      await enableSwitch('\u5305\u542b\u89c6\u56fe')
      await enableSwitch('\u5305\u542b\u5b58\u50a8\u8fc7\u7a0b')
      const ddlDownload = await captureDownload(
        page,
        () => ddlDialog.getByRole('button', { name: '\u5bfc\u51fa SQL \u6587\u4ef6' }).click(),
        downloadDir,
      )
      const ddl = await validateSqlFile(ddlDownload.filePath, [
        tableName, parentTable, auditTable, normalIndex, uniqueIndex, viewName, triggerName,
      ])
      expect(ddl).toContain(`FOREIGN KEY (parent_id) REFERENCES "${parentTable}"(id)`)
      expect(ddl.indexOf(`CREATE TABLE "${tableName}"`)).toBeLessThan(ddl.indexOf(`CREATE INDEX "${normalIndex}"`))
      expect(ddl.indexOf(`CREATE INDEX "${normalIndex}"`)).toBeLessThan(ddl.indexOf(`CREATE VIEW "${viewName}"`))
      expect(ddl.indexOf(`CREATE VIEW "${viewName}"`)).toBeLessThan(ddl.indexOf(`CREATE TRIGGER "${triggerName}"`))

      await executeSqliteScript(targetFile, ddlDownload.filePath)
      targetId = await apiCreateDataSource(request, {
        name: targetName,
        dbType: 'SQLite',
        host: '',
        port: 0,
        databaseName: targetFile,
        username: '',
        password: '',
        driverClass: 'org.sqlite.JDBC',
        url: `jdbc:sqlite:${targetFile.replace(/\\/g, '/')}`,
      })
      await apiEvictMetadataCache(request, targetId)
      const rebuiltTables = await apiGetTables(request, targetId, 'main')
      expect(rebuiltTables).toEqual(expect.arrayContaining([tableName, parentTable, auditTable]))
      expect(await apiGetViews(request, targetId, 'main')).toContain(viewName)
      expect(await apiGetTriggers(request, targetId, 'main')).toContain(triggerName)
      const detail = await apiGetTableDetail(request, targetId, tableName, 'main') as any
      expect(detail.columns.some((column: any) => column.columnName === 'status' && String(column.defaultValue).includes('ACTIVE'))).toBeTruthy()
      expect(detail.indices.some((index: any) => index.indexName === normalIndex)).toBeTruthy()
      expect(detail.indices.some((index: any) => index.indexName === uniqueIndex)).toBeTruthy()
      const fkRows = await querySqliteRows(targetFile, `PRAGMA foreign_key_list("${tableName}")`)
      expect(fkRows.some(row => String(row.table) === parentTable)).toBeTruthy()

      const reportPath = await writeRealE2eReport(dataDir, runId, {
        entry: '\u5de5\u4f5c\u53f0\u5bf9\u8c61\u6811 \u2192 \u8868/\u6570\u636e\u5e93\u53f3\u952e\u5bfc\u51fa',
        dataSource: connectionName,
        dbType: 'SQLite',
        databaseContext: 'main',
        testObject: tableName,
        realOperation: 'CSV/JSON/XLSX/INSERT SQL \u771f\u5b9e\u4e0b\u8f7d\uff0c\u5b8c\u6574 Schema DDL \u5728\u7a7a\u5e93\u6267\u884c',
        apiResult: '\u5bf9\u8c61\u6811\u67e5\u8be2\u4e0e\u4e0b\u8f7d\u5b8c\u6210',
        verification: '\u9010\u5b57\u6bb5 parser \u56de\u67e5\uff0cmetadata \u9a8c\u8bc1\u8868/\u7d22\u5f15/\u5916\u952e/View/trigger/default',
        failureScenario: '\u4e0b\u8f7d\u6587\u4ef6\u4e3a\u7a7a\u6216 DDL \u65e0\u6cd5\u6267\u884c\u65f6\u6d4b\u8bd5\u7acb\u5373\u5931\u8d25',
        cleanupResult: 'finally \u5220\u9664\u4e24\u4e2a\u6570\u636e\u6e90\u3001SQLite \u6587\u4ef6\u548c\u4e0b\u8f7d\u76ee\u5f55',
        artifacts: [csvDownload.filePath, jsonDownload.filePath, xlsxDownload.filePath, insertDownload.filePath, ddlDownload.filePath],
      })
      await testInfo.attach('real-export-report', { path: reportPath, contentType: 'text/plain' })
    } finally {
      const failures: string[] = []
      if (targetId) await apiDeleteDataSource(request, targetId).catch(error => failures.push(String(error)))
      if (sourceId) await apiDeleteDataSource(request, sourceId).catch(error => failures.push(String(error)))
      await fs.rm(dataDir, { recursive: true, force: true }).catch(error => failures.push(String(error)))
      expect(failures, `cleanup failed: ${failures.join('; ')}`).toEqual([])
    }
  })
})
