import { test, expect } from '../fixtures/authenticated.fixture'
import * as fs from 'fs'
import * as fflate from 'fflate'
import {
  openToolsPage,
  openToolCard,
  prepareToolDataSource,
  cleanupDataSource,
  cleanupDataExportTasksAndAssertNoResidue,
  cleanupMySqlTempTableAndAssertNoResidue,
  closeToolDialogs,
  createTempTable,
  removeDownloadedFileAndAssertNoResidue,
  runToolCleanupLifo,
  assertWorkspaceExportFilesAbsent,
  type ToolCleanupAction,
} from '../helpers/tools-helpers'
import { apiExecuteSql } from '../helpers/api-helpers'

test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', screenshot: 'off', video: 'off' })

function readFirstZipEntry(path: string): string {
  const data = fs.readFileSync(path)
  const entries = fflate.unzipSync(data)
  const firstKey = Object.keys(entries)[0]
  if (!firstKey) throw new Error('下载失败：zip 内没有文件')
  return fflate.strFromU8(entries[firstKey])
}

test.describe('真实 DB - 大数据导出', () => {
  test('MySQL 按 SQL 创建导出任务并下载验证文件内容', async ({ page, request }) => {
    test.setTimeout(120000)
    const cleanupActions: ToolCleanupAction[] = []
    let primaryError: unknown

    try {
      const { dsId, name, db, runId } = await prepareToolDataSource(
        request,
        'big-data-export',
        'Percona Server for MySQL',
        'magic_test',
      )
      cleanupActions.push({
        label: `删除临时数据源 ${name}`,
        run: () => cleanupDataSource(request, dsId, name),
      })

      const tableName = await createTempTable(
        request,
        dsId,
        db.databaseName,
        'CREATE TABLE __TABLE_NAME__ (id INT PRIMARY KEY, val VARCHAR(50))',
        runId,
        'export_source',
      )
      cleanupActions.push({
        label: `删除导出源表并核验零残留 ${tableName}`,
        run: () => cleanupMySqlTempTableAndAssertNoResidue(request, dsId, db.databaseName, tableName),
      })
      cleanupActions.push({
        label: `核验服务端导出文件零残留 ${tableName}`,
        run: () => assertWorkspaceExportFilesAbsent(tableName),
      })
      cleanupActions.push({
        label: `删除导出任务并核验零残留 ${tableName}`,
        run: () => cleanupDataExportTasksAndAssertNoResidue(request, dsId, tableName),
      })

      const insertResult = await apiExecuteSql(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `INSERT INTO \`${tableName}\` (id, val) VALUES (1, 'a'), (2, 'b')`,
      })
      expect(insertResult.success, insertResult.message).toBe(true)

      await openToolsPage(page)
      await openToolCard(page, '大数据导出')

      const dialog = page.locator('.tool-host-dialog').filter({ hasText: '大数据导出' }).last()
      await expect(dialog).toBeVisible()

      await dialog.locator('.el-form-item').filter({ hasText: '数据源' }).first().locator('.el-select').click()
      await page.locator('.el-select-dropdown__item').filter({ hasText: name }).last().click()
      await dialog.locator('.el-form-item').filter({ hasText: '数据库' }).first().locator('.el-select').click()
      await page.locator('.el-select-dropdown__item').filter({ hasText: db.databaseName }).last().click()

      await dialog.locator('.el-radio-button').filter({ hasText: 'SQL' }).click()
      await dialog.locator('textarea').fill(`SELECT * FROM \`${tableName}\``)

      await dialog.locator('.el-form-item').filter({ hasText: '格式' }).first().locator('.el-select').click()
      await page.locator('.el-select-dropdown__item').filter({ hasText: 'CSV' }).last().click()

      await page.route(/\/api\/data-export\/tasks(?:\?|$)/, async (route) => {
        if (route.request().method() !== 'POST') return route.continue()
        const payload = route.request().postDataJSON() as Record<string, unknown>
        await route.continue({ postData: JSON.stringify({ ...payload, fileName: tableName }) })
      })

      const [createResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/data-export/tasks') && res.request().method() === 'POST'),
        dialog.getByRole('button', { name: '异步导出' }).click(),
      ])
      expect(createResponse.ok()).toBe(true)
      const createEnvelope = await createResponse.json() as {
        code?: number
        data?: { taskId?: string; fileName?: string }
      }
      expect(createEnvelope.code).toBe(200)
      expect(createEnvelope.data?.taskId).toBeTruthy()
      expect(createEnvelope.data?.fileName).toContain(tableName)

      const taskRow = dialog.locator('.export-task-list .task-table .el-table__row').filter({ hasText: tableName }).first()
      await expect(taskRow).toBeVisible({ timeout: 30000 })
      await expect(taskRow).toContainText('已完成', { timeout: 60000 })

      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 30000 }),
        taskRow.getByRole('button', { name: '下载' }).click(),
      ])
      const downloadPath = await download.path()
      if (!downloadPath) throw new Error('下载失败：未获取到文件路径')
      cleanupActions.push({
        label: `删除下载文件并核验零残留 ${downloadPath}`,
        run: () => removeDownloadedFileAndAssertNoResidue(downloadPath),
      })

      const content = readFirstZipEntry(downloadPath)
      expect(content).toContain('1')
      expect(content).toContain('a')
      expect(content).toContain('2')
      expect(content).toContain('b')
    } catch (error) {
      primaryError = error
    } finally {
      cleanupActions.push({ label: '关闭大数据导出弹窗', run: () => closeToolDialogs(page) })
      await runToolCleanupLifo(cleanupActions, primaryError)
    }
  })
})
