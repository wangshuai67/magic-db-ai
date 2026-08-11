import { test, expect } from '../fixtures/authenticated.fixture'
import * as fs from 'fs'
import * as fflate from 'fflate'
import {
  openToolsPage,
  openToolCard,
  prepareToolDataSource,
  cleanupDataSource,
  closeToolDialogs,
  createTempTable,
} from '../helpers/tools-helpers'
import { apiExecuteSql } from '../helpers/api-helpers'
import { getActiveDatabases } from '../config/databases'

test.skip(!process.env.ENABLE_REAL_DB_TESTS, '真实 DB 测试需显式设置 ENABLE_REAL_DB_TESTS=1 开启')

function readFirstZipEntry(path: string): string {
  const data = fs.readFileSync(path)
  const entries = fflate.unzipSync(data)
  const firstKey = Object.keys(entries)[0]
  return fflate.strFromU8(entries[firstKey])
}

test.describe('真实 DB - 大数据导出', () => {
  test('MySQL 按 SQL 创建导出任务并下载验证文件内容', async ({ page, request }) => {
    test.setTimeout(120000)
    const dbs = getActiveDatabases()
    test.skip(!dbs.length, '无可用真实数据库配置')

    let dsId: number | undefined
    let downloadPath: string | undefined
    try {
      const { dsId: createdId, name, db } = await prepareToolDataSource(request, 'big-data-export')
      dsId = createdId

      const tableName = await createTempTable(
        request,
        dsId,
        db.databaseName,
        `CREATE TABLE __TABLE_NAME__ (id INT PRIMARY KEY, val VARCHAR(50))`
      )
      const insertResult = await apiExecuteSql(request, {
        dataSourceId: dsId,
        databaseName: db.databaseName,
        sql: `INSERT INTO ${tableName} (id, val) VALUES (1, 'a'), (2, 'b')`,
      })
      expect(insertResult.success).toBe(true)

      await openToolsPage(page)
      await openToolCard(page, '大数据导出')

      const dialog = page.locator('.tool-host-dialog').filter({ hasText: '大数据导出' }).last()
      await expect(dialog).toBeVisible()

      // 选择数据源与数据库
      await dialog.locator('.el-form-item').filter({ hasText: '数据源' }).first().locator('.el-select').click()
      await page.locator('.el-select-dropdown__item').filter({ hasText: name }).last().click()
      await dialog.locator('.el-form-item').filter({ hasText: '数据库' }).first().locator('.el-select').click()
      await page.locator('.el-select-dropdown__item').filter({ hasText: db.databaseName }).last().click()

      // 使用 SQL 来源
      await dialog.locator('.el-radio-button').filter({ hasText: 'SQL' }).click()
      await dialog.locator('textarea').fill(`SELECT * FROM ${tableName}`)

      // 选择 CSV 格式并保持 zip 压缩，随后解压校验内部 CSV 内容
      await dialog.locator('.el-form-item').filter({ hasText: '格式' }).first().locator('.el-select').click()
      await page.locator('.el-select-dropdown__item').filter({ hasText: 'CSV' }).last().click()

      const [createResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/data-export/tasks') && res.request().method() === 'POST'),
        dialog.getByRole('button', { name: '异步导出' }).click(),
      ])
      expect(createResponse.ok()).toBe(true)

      // 任务列表应刷新并出现含该表名的任务，且状态变为已完成
      const taskRow = dialog.locator('.export-task-list .task-table .el-table__row').filter({ hasText: tableName }).first()
      await expect(taskRow).toBeVisible({ timeout: 30000 })
      await expect(taskRow).toContainText('已完成', { timeout: 60000 })

      // 触发下载并校验 zip 包内 CSV 文件内容
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 30000 }),
        taskRow.getByRole('button', { name: '下载' }).click(),
      ])
      downloadPath = await download.path()
      if (!downloadPath) {
        throw new Error('下载失败：未获取到文件路径')
      }
      const content = readFirstZipEntry(downloadPath)
      expect(content).toContain('1')
      expect(content).toContain('a')
      expect(content).toContain('2')
      expect(content).toContain('b')
    } finally {
      if (downloadPath) {
        try {
          fs.unlinkSync(downloadPath)
        } catch {
          // 忽略清理失败
        }
      }
      if (dsId !== undefined) await cleanupDataSource(request, dsId)
      await closeToolDialogs(page)
    }
  })
})
