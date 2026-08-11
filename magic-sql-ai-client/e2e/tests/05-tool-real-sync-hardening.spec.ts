import { expect, test, type Locator, type Page } from '../fixtures/authenticated.fixture'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSelect,
  apiExecuteSql,
  apiGetTableDetail,
} from '../helpers/api-helpers'
import { clickContextMenuPath, expandTreeNode, openTreeContextMenu } from '../helpers/object-tree-helpers'
import { createRunId } from '../helpers/real-db-context'
import { writeRealE2eReport } from '../helpers/real-e2e-report'

async function openSyncDialog(page: Page, sourceName: string): Promise<Locator> {
  await expandTreeNode(page, { type: 'connection', name: sourceName })
  const databaseTarget = { type: 'database' as const, name: 'main', parentNames: [sourceName] }
  await openTreeContextMenu(page, databaseTarget)
  await clickContextMenuPath(page, ['数据同步…'])

  const dialog = page.locator('.el-dialog').filter({ hasText: '数据同步' }).last()
  await expect(dialog).toBeVisible({ timeout: 15_000 })
  await expect(dialog).toContainText('源数据库')
  await expect(dialog).toContainText('main')
  return dialog
}

async function selectElementOption(page: Page, select: Locator, label: string | RegExp): Promise<void> {
  await expect(select).toBeVisible()
  await select.click()
  const dropdown = page.locator('.el-select-dropdown:visible').last()
  await expect(dropdown.locator('.el-select-dropdown__item:not(.is-disabled)').first()).toBeVisible({ timeout: 20_000 })
  const option = dropdown.locator('.el-select-dropdown__item:not(.is-disabled)').filter({ hasText: label }).first()
  await expect(option).toBeVisible({ timeout: 20_000 })
  await option.click()
}

async function waitForSelectedOption(select: Locator, label: string | RegExp): Promise<void> {
  const selectedItem = select.locator('.el-select__selected-item').filter({ hasText: label }).first()
  await expect(selectedItem).toBeVisible({ timeout: 30_000 })
}

function unwrap<T>(body: any): T {
  return (body?.data ?? body) as T
}

test.describe('T1 真实 SQLite 数据同步加固', () => {
  test.describe.configure({ mode: 'serial', retries: 0 })
  test('对象树同步真实执行、逐条耗时、二次比较和失败恢复闭环', async ({ page, request }, testInfo) => {
    test.setTimeout(180_000)
    const runId = createRunId()
    const safeRunId = runId.replace(/[^a-zA-Z0-9_]/g, '_')
    const tableName = `sync_customer_${safeRunId}`
    const sourceName = `E2E-SQLite-Sync-Source-${runId}`
    const targetName = `E2E-SQLite-Sync-Target-${runId}`
    const dataDir = path.resolve(
      process.cwd(),
      '..',
      '.data',
      `sync-e2e-${safeRunId.slice(-8)}`,
    )
    const sourceFile = path.join(dataDir, 'source.db')
    const targetFile = path.join(dataDir, 'target.db')
    let sourceId: number | undefined
    let targetId: number | undefined

    await fs.mkdir(dataDir, { recursive: true })
    try {
      sourceId = await apiCreateDataSource(request, {
        name: sourceName,
        dbType: 'SQLite',
        host: '',
        port: 0,
        databaseName: sourceFile,
        username: '',
        password: '',
        driverClass: 'org.sqlite.JDBC',
        url: `jdbc:sqlite:${sourceFile.replace(/\\/g, '/')}`,
      })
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

      await apiExecuteSql(request, {
        dataSourceId: sourceId,
        databaseName: 'main',
        sql: `CREATE TABLE "${tableName}" (
          id INTEGER PRIMARY KEY,
          name VARCHAR(160) NOT NULL DEFAULT 'UNKNOWN',
          status VARCHAR(20) DEFAULT 'ACTIVE',
          created_at DATETIME
        )`,
      })
      await apiExecuteSql(request, {
        dataSourceId: sourceId,
        databaseName: 'main',
        sql: `CREATE INDEX "idx_status_${safeRunId}" ON "${tableName}" (status)`,
      })
      await apiExecuteSql(request, {
        dataSourceId: targetId,
        databaseName: 'main',
        sql: `CREATE TABLE "${tableName}" (id INTEGER PRIMARY KEY, name VARCHAR(40))`,
      })
      await apiExecuteSql(request, {
        dataSourceId: targetId,
        databaseName: 'main',
        sql: `INSERT INTO "${tableName}" (id, name) VALUES (1, 'before-rebuild')`,
      })
      await apiEvictMetadataCache(request, sourceId)
      await apiEvictMetadataCache(request, targetId)

      await page.addInitScript(() => {
        sessionStorage.setItem('session.localUnlocked', '1')
        localStorage.setItem('workbench.aiPanelCollapsed', 'true')
        localStorage.setItem('workbench.outputPanelCollapsed', 'false')
      })
      await page.goto(`/workspace?connectionId=${sourceId}`)
      await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })

      const dialog = await openSyncDialog(page, sourceName)
      const targetDataSourceSelect = dialog.getByTestId('sync-target-datasource')
      const targetDatabaseSelect = dialog.getByTestId('sync-target-database')
      const databasesResponsePromise = page.waitForResponse(response => {
        const url = new URL(response.url())
        return response.request().method() === 'GET'
          && url.pathname.endsWith('/api/metadata/databases')
          && url.searchParams.get('dataSourceId') === String(targetId)
      }, { timeout: 30_000 })
      await selectElementOption(page, targetDataSourceSelect, targetName)
      const databasesResponse = await databasesResponsePromise
      expect(databasesResponse.ok(), await databasesResponse.text()).toBeTruthy()
      await waitForSelectedOption(targetDatabaseSelect, /^main$/)
      await expect(dialog.getByRole('button', { name: '开始比较' })).toBeEnabled()
      await dialog.getByRole('button', { name: '开始比较' }).click()

      await expect(dialog).toContainText('修改 1 表', { timeout: 30_000 })
      await expect(dialog).toContainText('3 列变更')
      await expect(dialog).toContainText('1 索引变更')
      await dialog.getByRole('button', { name: '生成脚本' }).click()
      const scriptList = dialog.locator('.ds-script-list')
      await expect(scriptList).toContainText('MAGIC_SYNC_SQLITE_REBUILD', { timeout: 30_000 })
      await expect(scriptList).toContainText('status')
      await expect(scriptList).toContainText('created_at')
      await expect(scriptList).toContainText('idx_status_')
      await expect(scriptList).not.toContainText('ALTER COLUMN')

      await dialog.getByRole('button', { name: '执行同步' }).click()
      await expect(dialog).toContainText('二次比较通过：目标结构已收敛为 0 差异', { timeout: 60_000 })
      await expect(dialog.getByText(/\d+ ms/).first()).toBeVisible()

      const detail = unwrap<any>(await apiGetTableDetail(request, targetId, tableName, 'main'))
      const columns = detail.columns as any[]
      const nameColumn = columns.find(column => column.columnName === 'name')
      const statusColumn = columns.find(column => column.columnName === 'status')
      expect(nameColumn?.columnSize).toBe(160)
      expect(nameColumn?.nullable).toBe(false)
      expect(nameColumn?.defaultValue).toBe("'UNKNOWN'")
      expect(statusColumn?.defaultValue).toBe("'ACTIVE'")
      expect(columns.some(column => column.columnName === 'created_at')).toBeTruthy()
      expect((detail.indices as any[]).some(index => String(index.indexName).startsWith('idx_status_'))).toBeTruthy()

      const preservedRows = await apiExecuteSelect(request, {
        dataSourceId: targetId,
        databaseName: 'main',
        sql: `SELECT id, name, status FROM "${tableName}" ORDER BY id`,
      })
      expect(preservedRows.data).toEqual([{ id: 1, name: 'before-rebuild', status: 'ACTIVE' }])

      const baseUrl = process.env.TEST_BASE_URL || 'http://localhost:18080'
      const compareResponse = await request.post(`${baseUrl}/api/sync/compare`, {
        data: {
          sourceDataSourceId: sourceId,
          sourceDatabaseName: 'main',
          targetDataSourceId: targetId,
          targetDatabaseName: 'main',
          tableNames: [tableName],
        },
      })
      const compareBody = unwrap<any>(await compareResponse.json())
      expect(compareBody.tableDiffs).toEqual([])

      const failureResponse = await request.post(`${baseUrl}/api/sync/execute`, {
        data: {
          targetDataSourceId: targetId,
          targetDatabaseName: 'main',
          scripts: [
            `CREATE INDEX "idx_retry_${safeRunId}" ON "missing_${safeRunId}" (id)`,
            `CREATE INDEX "idx_name_${safeRunId}" ON "${tableName}" (name)`,
          ],
        },
      })
      const failureBody = unwrap<any>(await failureResponse.json())
      expect(failureBody.total).toBe(2)
      expect(failureBody.success).toBe(1)
      expect(failureBody.failed).toBe(1)
      expect(failureBody.results[0].error).toBeTruthy()
      expect(failureBody.results.every((item: any) => typeof item.executionTimeMs === 'number')).toBeTruthy()

      const reportPath = await writeRealE2eReport(dataDir, runId, {
        entry: '工作台对象树 → SQLite main → 数据同步',
        dataSource: `${sourceName} → ${targetName}`,
        dbType: 'SQLite',
        databaseContext: 'main → main',
        testObject: tableName,
        realOperation: '比较 1 个字段修改、2 个字段新增和 1 个索引差异，生成并事务执行真实 SQLite 重建',
        apiResult: '逐条 SQL 状态、错误和 executionTimeMs 均返回',
        verification: "目标字段类型/非空/default、created_at 和索引收敛，旧数据保留且二次比较 0 差异",
        failureScenario: '两条脚本一条失败、一条成功，失败 SQL 和耗时可定位',
        cleanupResult: 'finally 删除临时数据源和 SQLite 文件',
        artifacts: [sourceFile, targetFile],
      })
      await testInfo.attach('real-sync-report', { path: reportPath, contentType: 'text/plain' })
    } finally {
      const failures: string[] = []
      if (targetId) await apiDeleteDataSource(request, targetId).catch(error => failures.push(String(error)))
      if (sourceId) await apiDeleteDataSource(request, sourceId).catch(error => failures.push(String(error)))
      await fs.rm(dataDir, { recursive: true, force: true }).catch(error => failures.push(String(error)))
      expect(failures, `清理失败：${failures.join('; ')}`).toEqual([])
    }
  })
})

