import { test, expect, type Page } from '../fixtures/authenticated.fixture'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { getDatabaseByType } from '../config/databases'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiGetSqlSafety,
  apiTestConnection,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'
import { captureDownload, clickContextMenuPath, openTreeContextMenu } from '../helpers/object-tree-helpers'
import {
  closeImportWizard,
  executeImport,
  openImportWizard,
  tableTreeTarget,
  uploadAndReachOptions,
} from '../helpers/import-wizard-helpers'
import { RealDbTestContext, createRunId } from '../helpers/real-db-context'
import { writeRealE2eReport } from '../helpers/real-e2e-report'
import { ensureAuthenticated } from '../helpers/ui-helpers'

async function openWorkbench(page: Page, dataSourceId: number): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })
  await page.goto(`/workspace?connectionId=${dataSourceId}`)
  await ensureAuthenticated(page)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })
}

test.describe('T2 真实 SQLite 数据导入加固', () => {
  test.describe.configure({ mode: 'serial', retries: 0 })
  test('对象树导入真实写入、失败恢复和 overwrite 均可独立回查', async ({ page, request }, testInfo) => {
    test.setTimeout(180_000)
    const database = getDatabaseByType('SQLite')
    test.skip(!database, '未配置 SQLite 测试数据库')

    const runId = createRunId()
    const dataSourceName = `E2E-SQLite-Import-${runId}`
    const tableName = `e2e_import_${runId}`
    const roundtripTableName = `e2e_import_roundtrip_${runId}`
    const artifactDir = path.resolve('.audit', 'runtime-import', runId)
    const csvPath = path.join(artifactDir, `${tableName}.csv`)
    const overwriteCsvPath = path.join(artifactDir, `${tableName}-overwrite.csv`)
    const roundtripUploadPath = path.join(artifactDir, `${roundtripTableName}-from-export.csv`)
    await fs.mkdir(artifactDir, { recursive: true })
    await fs.writeFile(
      csvPath,
      [
        'id,name,note,amount,active',
        '1,张三,"包含,逗号",12.30,true',
        '2,O\'Reilly,"包含""双引号""",0.00,false',
        '3,空值测试,,99.90,true',
      ].join('\r\n'),
      'utf8',
    )
    await fs.writeFile(
      overwriteCsvPath,
      [
        'id,name,note,amount,active',
        '10,覆盖成功,"新,数据",88.80,false',
      ].join('\n'),
      'utf8',
    )

    let dataSourceId: number | undefined
    let context: RealDbTestContext | undefined
    let cleanupResult = '未开始'
    let failureScenario = '未执行'
    let reportPath = ''
    let roundtripCsvPath = ''
    const consoleErrors: string[] = []
    page.on('console', message => {
      if (message.type() === 'error') consoleErrors.push(message.text())
    })

    try {
      dataSourceId = await apiCreateDataSource(request, {
        ...database!,
        name: dataSourceName,
      })
      expect(await apiTestConnection(request, dataSourceId)).toBe(true)

      context = new RealDbTestContext(request, {
        dataSourceId,
        databaseName: 'main',
        dbType: 'SQLite',
      }, runId)
      context.registerDropTable(tableName, `"${tableName}"`)
      context.registerDropTable(roundtripTableName, `"${roundtripTableName}"`)

      const createResult = await context.execute(`
        CREATE TABLE "${tableName}" (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          note TEXT,
          amount DECIMAL(10, 2),
          active BOOLEAN
        )
      `)
      expect(createResult.success).toBe(true)
      const createRoundtripResult = await context.execute(`
        CREATE TABLE "${roundtripTableName}" (
          id INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          note TEXT,
          amount DECIMAL(10, 2),
          active BOOLEAN
        )
      `)
      expect(createRoundtripResult.success).toBe(true)
      await context.refreshMetadata()
      await context.waitFor(() => context!.tables(), tables => tables.includes(tableName) && tables.includes(roundtripTableName), {
        description: '对象树 metadata 出现导入测试表',
      })

      await openWorkbench(page, dataSourceId)
      let dialog = await openImportWizard(page, dataSourceName, 'main', tableName)
      await uploadAndReachOptions(dialog, csvPath, 3, 5)

      await executeImport(dialog)

      await expect(dialog.locator('.el-alert--success')).toBeVisible()
      await expect(dialog.locator('.iw-result-detail')).toContainText('实际写入: 3')
      await expect(dialog.locator('.iw-result-detail')).toContainText('数据库当前行数: 3')

      expect(Number(await context.scalar(`SELECT COUNT(*) AS total FROM "${tableName}"`))).toBe(3)
      const rows = (await context.query(
        `SELECT id, name, note, amount, active FROM "${tableName}" ORDER BY id`,
      )).data
      expect(rows).toHaveLength(3)
      expect(rows[0]).toMatchObject({ id: 1, name: '张三', note: '包含,逗号' })
      expect(Number(rows[0].amount)).toBeCloseTo(12.3)
      expect(Number(rows[0].active)).toBe(1)
      expect(rows[1]).toMatchObject({ id: 2, name: "O'Reilly", note: '包含"双引号"' })
      expect(Number(rows[1].amount)).toBe(0)
      expect(Number(rows[1].active)).toBe(0)
      expect(rows[2]).toMatchObject({ id: 3, name: '空值测试', note: '' })
      expect(Number(rows[2].amount)).toBeCloseTo(99.9)
      expect(Number(rows[2].active)).toBe(1)

      await context.execute(`
        INSERT INTO "${tableName}" (id, name, note, amount, active)
        VALUES (4, 'NULL \u5f80\u8fd4', NULL, 45.60, true)
      `)
      expect(Number(await context.scalar(`SELECT COUNT(*) AS total FROM "${tableName}"`))).toBe(4)

      await closeImportWizard(dialog)
      const roundtripDownload = await captureDownload(
        page,
        async () => {
          await openTreeContextMenu(page, tableTreeTarget(dataSourceName, 'main', tableName))
          await clickContextMenuPath(page, ['\u5bfc\u51fa\u6570\u636e', '\u5feb\u901f\u5bfc\u51fa CSV'])
        },
        path.join(artifactDir, 'roundtrip-download'),
      )
      roundtripCsvPath = roundtripDownload.filePath
      const exportedCsvBytes = await fs.readFile(roundtripCsvPath)
      const exportedCsv = exportedCsvBytes.toString('utf8')
      expect(exportedCsv).toContain('\\N')
      await fs.copyFile(roundtripCsvPath, roundtripUploadPath)
      expect(await fs.readFile(roundtripUploadPath)).toEqual(exportedCsvBytes)

      dialog = await openImportWizard(page, dataSourceName, 'main', roundtripTableName)
      await uploadAndReachOptions(dialog, roundtripUploadPath, 4, 5)
      await executeImport(dialog)
      await expect(dialog.locator('.el-alert--success')).toBeVisible()
      await expect(dialog.locator('.iw-result-detail')).toContainText('\u5b9e\u9645\u5199\u5165: 4')

      const roundtripRows = (await context.query(
        `SELECT id, name, note, amount, active FROM "${roundtripTableName}" ORDER BY id`,
      )).data
      expect(roundtripRows).toHaveLength(4)
      expect(roundtripRows[2]).toMatchObject({ id: 3, name: '\u7a7a\u503c\u6d4b\u8bd5', note: '' })
      expect(roundtripRows[3]).toMatchObject({ id: 4, name: 'NULL \u5f80\u8fd4', note: null })
      expect(Number(roundtripRows[3].amount)).toBeCloseTo(45.6)
      expect(Number(roundtripRows[3].active)).toBe(1)

      await closeImportWizard(dialog)
      await context.execute(`DELETE FROM "${tableName}" WHERE id = 4`)
      dialog = await openImportWizard(page, dataSourceName, 'main', tableName)
      await uploadAndReachOptions(dialog, csvPath, 3, 5)
      await executeImport(dialog)

      await expect(dialog.locator('.el-alert--warning')).toBeVisible()
      await expect(dialog.locator('.iw-errors')).toBeVisible()
      await expect(dialog.locator('.iw-result-detail')).toContainText('失败: 3')
      expect(Number(await context.scalar(`SELECT COUNT(*) AS total FROM "${tableName}"`))).toBe(3)

      const retryButton = dialog.getByRole('button', { name: '只重试失败批次' })
      await expect(retryButton).toBeVisible()
      await retryButton.click()
      await expect(dialog.locator('.iw-result')).toBeVisible({ timeout: 30_000 })
      await expect(retryButton).toBeEnabled({ timeout: 10_000 })
      await expect(dialog.locator('.el-alert--warning')).toBeVisible()
      failureScenario = '重复主键导致全部批次失败；UI 展示 warning/失败 SQL；重试后按钮恢复且数据库仍为 3 行'

      await closeImportWizard(dialog)
      dialog = await openImportWizard(page, dataSourceName, 'main', tableName)
      await uploadAndReachOptions(dialog, overwriteCsvPath, 1, 5)
      const modeSelect = dialog.locator('.iw-options-form .el-select').first()
      await modeSelect.click()
      await page.getByRole('option', { name: '覆盖（DELETE + INSERT）' }).click()
      await expect(dialog.locator('.iw-mode-warning')).toBeVisible()
      await executeImport(dialog)

      await expect(dialog.locator('.el-alert--success')).toBeVisible()
      expect(Number(await context.scalar(`SELECT COUNT(*) AS total FROM "${tableName}"`))).toBe(1)
      const overwriteRows = (await context.query(
        `SELECT id, name, note, amount, active FROM "${tableName}"`,
      )).data
      expect(overwriteRows).toHaveLength(1)
      expect(overwriteRows[0]).toMatchObject({ id: 10, name: '覆盖成功', note: '新,数据' })
      expect(Number(overwriteRows[0].amount)).toBeCloseTo(88.8)
      expect(Number(overwriteRows[0].active)).toBe(0)
      expect(consoleErrors.filter(error => !error.includes('favicon'))).toEqual([])

      reportPath = await writeRealE2eReport(artifactDir, runId, {
        entry: '工作台对象树 → SQLite main → 表 → 右键“导入数据…”',
        dataSource: `${dataSourceName} (#${dataSourceId})`,
        dbType: 'SQLite',
        databaseContext: 'main',
        testObject: tableName,
        realOperation: 'CSV 3 行 append；重复主键失败与失败批次重试；CSV 1 行 overwrite',
        apiResult: 'append 实际写入 3 行；重复主键 3 行失败；overwrite 实际写入 1 行',
        verification: '独立 SELECT COUNT(*) 与逐字段查询通过；中文、逗号、单引号、双引号、空字符串、decimal、boolean 均一致',
        failureScenario,
        cleanupResult: 'finally 中执行',
        artifacts: [csvPath, overwriteCsvPath, roundtripCsvPath, roundtripUploadPath],
      })
      testInfo.attachments.push({ name: 'real-e2e-report', path: reportPath, contentType: 'text/plain' })
    } finally {
      const failures: Array<{ label: string; error: string }> = []
      let originalSqlSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined
      let sqlSafetyChanged = false
      if (context) {
        try {
          originalSqlSafety = await apiGetSqlSafety(request)
          if (originalSqlSafety.guardEnabled) {
            await apiUpdateSqlSafety(request, { ...originalSqlSafety, guardEnabled: false })
            sqlSafetyChanged = true
          }
          failures.push(...await context.cleanup())
        } catch (error) {
          failures.push({ label: 'prepare/execute database cleanup', error: String(error) })
        } finally {
          if (sqlSafetyChanged && originalSqlSafety) {
            await apiUpdateSqlSafety(request, originalSqlSafety).catch(error => {
              failures.push({ label: 'restore SQL safety settings', error: String(error) })
            })
          }
        }
      }
      if (dataSourceId !== undefined) {
        await apiDeleteDataSource(request, dataSourceId).catch(error => {
          failures.push({ label: `DELETE data source ${dataSourceId}`, error: String(error) })
        })
      }
      cleanupResult = failures.length ? JSON.stringify(failures) : '临时表、metadata 缓存和测试数据源均已清理'
      if (reportPath) {
        const current = await fs.readFile(reportPath, 'utf8').catch(() => '')
        if (current) await fs.writeFile(reportPath, current.replace('清理结果：finally 中执行', `清理结果：${cleanupResult}`), 'utf8')
      }
      expect(failures, cleanupResult).toEqual([])
    }
  })
})

