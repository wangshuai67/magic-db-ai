import { randomUUID } from 'node:crypto'
import { test, expect, type Page, type APIRequestContext } from '../fixtures/authenticated.fixture'
import {
  openToolsPage,
  openToolCard,
  closeToolDialogs,
  runToolCleanupLifo,
  type ToolCleanupAction,
} from '../helpers/tools-helpers'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSql,
} from '../helpers/api-helpers'
import { getDatabaseByType } from '../config/databases'

test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', screenshot: 'off', video: 'off' })

/**
 * 数据同步（结构对比→差异勾选→生成脚本）× 三引擎（2026-09-10 MySQL 扩为
 * MySQL/PostgreSQL/SQLServer）。只生成脚本不执行，目标库不产生对象。
 *
 * 方言差异集中在 DIALECTS：源库/目标库选择与标识符引用。
 * PG 系目标 schema 必选（DataTransferDialog.targetSchemaRequired 同款守卫）。
 */
interface Dialect {
  sourceDb: string
  targetDb: string
  q: (n: string) => string
  /** PG 系目标 schema（必选）；SQLServer 同步弹窗同样必选（实测） */
  schema?: string
  /** 目标库需要测试期临时创建（PG 模板库不出现在目标库下拉） */
  createTargetDb?: boolean
  /** PG 的库列表只回当前连接库：目标必须走「指向目标库的第二个数据源」 */
  targetBySecondDataSource?: boolean
}

const DIALECTS: Record<string, Dialect> = {
  MySQL: { sourceDb: 'testdata', targetDb: 'performance_schema', q: n => `\`${n}\`` },
  // PG 目标库下拉不含 template1（模板库被过滤），用测试期临时建的 e2e_sync_tgt
  PostgreSQL: { sourceDb: 'postgres', targetDb: 'e2e_sync_tgt', q: n => `"${n}"`, schema: 'public', createTargetDb: true, targetBySecondDataSource: true },
  // SQLServer 同步弹窗的「目标 Schema」为必选（实测不选开始比较不可用）
  SQLServer: { sourceDb: 'testdb', targetDb: 'master', q: n => `[dbo].[${n}]`, schema: 'dbo' },
}

/** 从插件市场启动数据同步（先建 tab 上下文，工具直接继承——30 号同款确定性流程） */
async function openSyncTool(page: Page, dsId: number, connName: string, execDb: string) {
  await page.addInitScript(() => {
    sessionStorage.setItem('session.localUnlocked', '1')
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
  })
  await page.goto(`/workspace?connectionId=${dsId}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(1500)
  const newTab = page.locator('.wb-tab-bar .el-tabs__new-tab, [title="新标签"], .new-tab-btn').first()
  if (await newTab.isVisible().catch(() => false)) {
    await newTab.click()
    await page.waitForTimeout(1000)
  }
  const connSelect = page.locator('.sql-conn-select').first()
  if (await connSelect.isVisible().catch(() => false) && !(await connSelect.innerText()).includes(connName)) {
    await connSelect.click()
    await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: connName }).first().click()
    await page.waitForTimeout(800)
  }
  const dbSelect = page.locator('.sql-db-select').first()
  if (await dbSelect.isVisible().catch(() => false)) {
    await dbSelect.click()
    await page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: new RegExp(`^${execDb}$`, 'i') }).first().click()
    await page.waitForTimeout(800)
  }
  const menuBtn = page.getByRole('button', { name: '插件市场', exact: true })
  await expect(menuBtn).toBeVisible({ timeout: 20_000 })
  await menuBtn.click()
  await page.locator('.tool-launcher-dialog').waitFor({ state: 'visible', timeout: 15_000 })
  await openToolCard(page, '数据同步')
}

async function clickOptionWithRetry(page: Page, re: RegExp) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await page.locator('.el-select-dropdown__item:visible').filter({ hasText: re }).last().click({ timeout: 8000 })
      return
    } catch {
      await page.waitForTimeout(800)
    }
  }
  await page.locator('.el-select-dropdown__item:visible').filter({ hasText: re }).last().click()
}

for (const engine of ['MySQL', 'PostgreSQL', 'SQLServer'] as const) {
  const d = DIALECTS[engine]
  const dbCfg = () => getDatabaseByType(engine)

  test.describe.serial(`真实 DB - 数据同步 - ${engine}`, () => {
    test('跨库结构同步完成对比并生成脚本', async ({ page, request }) => {
      test.setTimeout(180000)
      test.skip(!dbCfg(), `${engine} 无可用配置`)
      const runId = randomUUID().replaceAll('-', '')
      const targetDb = d.createTargetDb ? `e2e_sync_${runId}` : d.targetDb
      const name = `E2E-Sync-${engine}-${runId}`
      const tableName = `sync_src_${runId}`
      const cleanupActions: ToolCleanupAction[] = []
      let primaryError: unknown

      const dsId = await apiCreateDataSource(request, { ...dbCfg()!, name })
      cleanupActions.push({
        label: `删除临时数据源 ${name}`,
        run: () => apiDeleteDataSource(request, dsId),
      })
      let targetDsName: string | undefined

      try {
        if (d.createTargetDb) {
          const cdb = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.sourceDb,
            sql: `CREATE DATABASE ${targetDb}` })
          expect(cdb.success, `目标库 ${targetDb} 应创建成功: ${cdb.message ?? ''}`).toBe(true)
          cleanupActions.push({
            label: `删除本轮目标库 ${targetDb}`,
            run: async () => {
              const dropped = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.sourceDb,
                sql: `DROP DATABASE ${targetDb}` })
              expect(dropped.success, dropped.message).toBe(true)
            },
          })
          if (d.targetBySecondDataSource) {
            targetDsName = `E2E-SyncTgt-${engine}-${runId}`
            const tgtDsId = await apiCreateDataSource(request, { ...dbCfg()!, name: targetDsName, databaseName: targetDb })
            cleanupActions.push({
              label: `删除目标侧数据源 ${targetDsName}`,
              run: () => apiDeleteDataSource(request, tgtDsId),
            })
          }
        }
        const created = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.sourceDb,
          sql: `CREATE TABLE ${d.q(tableName)} (id INT PRIMARY KEY, val VARCHAR(50))` })
        expect(created.success, `建表应成功: ${created.message ?? ''}`).toBe(true)
        cleanupActions.push({
          label: `删除同步源表 ${tableName}`,
          run: async () => {
            const dropped = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.sourceDb,
              sql: `DROP TABLE ${d.q(tableName)}` })
            expect(dropped.success, dropped.message).toBe(true)
          },
        })
        await apiEvictMetadataCache(request, dsId)

        await openSyncTool(page, dsId, name, d.sourceDb)

        const dialog = page.locator('.el-dialog:visible').filter({ hasText: '数据同步' }).last()
        await expect(dialog, '数据同步弹窗应打开').toBeVisible({ timeout: 20_000 })

        const targetSelect = dialog.locator('.el-form-item').filter({ hasText: '目标数据源' }).first().locator('.el-select')
        await targetSelect.click()
        await clickOptionWithRetry(page, new RegExp('^' + (targetDsName ?? name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
        const dbSelect = dialog.locator('.el-form-item').filter({ hasText: '目标数据库' }).first().locator('.el-select')
        await dbSelect.click()
        await clickOptionWithRetry(page, new RegExp(`^${targetDb}$`, 'i'))

        if (d.schema) {
          const schemaSelect = dialog.locator('[data-testid="data-transfer-target-schema"], .el-form-item:has-text("Schema") .el-select').first()
          if (await schemaSelect.isVisible().catch(() => false)) {
            await schemaSelect.click()
            await clickOptionWithRetry(page, new RegExp(`^${d.schema}$`, 'i'))
          }
        }

        const [compareResponse] = await Promise.all([
          page.waitForResponse((res) => res.url().includes('/api/sync/compare') && res.request().method() === 'POST', { timeout: 60_000 }),
          dialog.getByRole('button', { name: '开始比较' }).click(),
        ])
        expect(compareResponse.ok()).toBe(true)
        const compareEnvelope = await compareResponse.json() as { code?: number }
        expect(compareEnvelope.code).toBe(200)

        await expect(dialog.locator('.ds-summary')).toBeVisible({ timeout: 60_000 })
        await expect(dialog.locator('.ds-summary')).toContainText('新增')
        const diffRow = dialog.locator('.el-table__row').filter({ hasText: tableName }).first()
        await expect(diffRow, `差异列表应有源表 ${tableName}`).toBeVisible({ timeout: 15_000 })
        await diffRow.locator('.el-checkbox').click()

        const [scriptResponse] = await Promise.all([
          page.waitForResponse((res) => res.url().includes('/api/sync/scripts') && res.request().method() === 'POST', { timeout: 60_000 }),
          dialog.getByRole('button', { name: '生成脚本' }).click(),
        ])
        expect(scriptResponse.ok()).toBe(true)
        const scriptEnvelope = await scriptResponse.json() as { code?: number }
        expect(scriptEnvelope.code).toBe(200)

        await expect(dialog.locator('.ds-script-list')).toBeVisible({ timeout: 60_000 })
        await expect(dialog.locator('.ds-script-list')).toContainText(tableName)
      } catch (error) {
        primaryError = error
      } finally {
        cleanupActions.push({ label: '关闭数据同步弹窗', run: () => closeToolDialogs(page) })
        await runToolCleanupLifo(cleanupActions, primaryError)
      }
    })
  })
}
