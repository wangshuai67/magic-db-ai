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
  apiGetDataSourceList,
} from '../helpers/api-helpers'
import { getDatabaseByType } from '../config/databases'

test.skip(!/^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || ''), '真实 DB 测试需显式开启')
test.use({ trace: 'off', screenshot: 'off', video: 'off' })

/**
 * 数据传输同库表映射（2026-09-10 起 MySQL 扩为 三引擎：MySQL/PostgreSQL/SQLServer）。
 *
 * 用 e2e/config/databases.ts 的常驻凭据（不经 test-server 清单），方言差异集中在
 * DIALECTS：执行库、标识符引用。链路：建源表+目标表 → 插件市场「数据传输」→
 * 目标数据源/库选择 → 表映射勾选 → 开始传输 → 摘要断言行数 → 全量清理。
 */
interface Dialect {
  execDb: string
  q: (n: string) => string
  /** 工具 UI 里库下拉显示的库名（多数与 execDb 相同） */
  uiDb?: string
  /** 目标 schema（PG 系引擎在传输工具里必选，DataTransferDialog.targetSchemaRequired） */
  schema?: string
}

const DIALECTS: Record<string, Dialect> = {
  MySQL: { execDb: 'testdata', q: n => `\`${n}\`` },
  PostgreSQL: { execDb: 'postgres', q: n => `"${n}"`, schema: 'public' },
  SQLServer: { execDb: 'testdb', q: n => `[dbo].[${n}]` },
  Oracle: { execDb: 'E2E_TEST', q: n => `"${n.toUpperCase()}"` },
}

async function apiExec(request: APIRequestContext, dsId: number, db: string, sql: string) {
  const res = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: db, sql })
  expect(res.success, `SQL 应成功: ${sql} -> ${res.message ?? ''}`).toBe(true)
}

/** 从插件市场启动数据传输（先建 tab 上下文，工具直接继承——30 号同款确定性流程） */
async function openTransferTool(page: Page, dsId: number, connName: string, execDb: string) {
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
  await openToolCard(page, '数据传输')
}

/** 下拉项点击带重试：慢引擎（PG 系）元数据加载会重渲染下拉，点在半途会丢元素 */
async function clickOptionWithRetry(page: Page, text: string | RegExp) {
  const re = typeof text === 'string' ? new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) : text
  for (let attempt = 0; attempt < 4; attempt++) {
    const item = page.locator('.el-select-dropdown__item:visible').filter({ hasText: re }).last()
    try {
      await item.click({ timeout: 8000 })
      return
    } catch {
      await page.waitForTimeout(800)
    }
  }
  await page.locator('.el-select-dropdown__item:visible').filter({ hasText: re }).last().click()
}

for (const engine of ['MySQL', 'PostgreSQL', 'SQLServer', 'Oracle'] as const) {
  const d = DIALECTS[engine]
  const dbCfg = () => getDatabaseByType(engine)

  test.describe.serial(`真实 DB - 数据传输 - ${engine}`, () => {
    test('同库表映射传输后展示行数', async ({ page, request }) => {
      test.setTimeout(180000)
      test.skip(!dbCfg(), `${engine} 无可用配置`)
      const runId = Date.now().toString(36)
      const name = `E2E-Transfer-${engine}-${Date.now()}`
      const sourceTable = engine === 'Oracle' ? `XFER_S_${runId}`.toUpperCase().slice(0, 30) : `xfer_src_${runId}`
      const targetTable = engine === 'Oracle' ? `XFER_T_${runId}`.toUpperCase().slice(0, 30) : `xfer_tgt_${runId}`
      const cleanupActions: ToolCleanupAction[] = [
        {
          label: `核验临时数据源零残留 ${name}`,
          run: async () => {
            if ((await apiGetDataSourceList(request)).some(item => item.name === name)) {
              throw new Error(`${engine} transfer datasource residue`)
            }
          },
        },
      ]
      let primaryError: unknown

      const dsId = await apiCreateDataSource(request, { ...dbCfg()!, name })
      cleanupActions.push({
        label: `删除临时数据源 ${name}`,
        run: async () => { await apiDeleteDataSource(request, dsId) },
      })

      try {
        const ddl = engine === 'Oracle'
          ? `CREATE TABLE ${d.q('__T__')} (id NUMBER(19) PRIMARY KEY, val VARCHAR2(50))`
          : `CREATE TABLE ${d.q('__T__')} (id INT PRIMARY KEY, val VARCHAR(50))`
        await apiExec(request, dsId, d.execDb, ddl.replace('__T__', sourceTable))
        cleanupActions.push({
          label: `核验传输表零残留 ${sourceTable}/${targetTable}`,
          run: async () => {
            const residueSql = engine === 'Oracle'
              ? `SELECT COUNT(*) AS total FROM user_tables WHERE table_name IN ('${sourceTable}', '${targetTable}')`
              : engine === 'SQLServer'
                ? `SELECT COUNT(*) AS total FROM sys.tables WHERE name IN ('${sourceTable}', '${targetTable}')`
                : `SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_name IN ('${sourceTable}', '${targetTable}')`
            const residue = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: residueSql })
            const count = Number(Object.values(residue.data?.[0] || {})[0])
            if (!residue.success || count !== 0) throw new Error(`${engine} transfer table residue=${count}`)
          },
        })
        cleanupActions.push({
          label: `删除源表 ${sourceTable}`,
          run: async () => {
            const result = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: engine === 'Oracle' ? `DROP TABLE ${d.q(sourceTable)} PURGE` : `DROP TABLE IF EXISTS ${d.q(sourceTable)}` })
            if (!result.success) throw new Error(result.message)
          },
        })
        await apiExec(request, dsId, d.execDb, ddl.replace('__T__', targetTable))
        cleanupActions.push({
          label: `删除目标表 ${targetTable}`,
          run: async () => {
            const result = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: engine === 'Oracle' ? `DROP TABLE ${d.q(targetTable)} PURGE` : `DROP TABLE IF EXISTS ${d.q(targetTable)}` })
            if (!result.success) throw new Error(result.message)
          },
        })
        if (engine === 'Oracle') {
          for (const [id, val] of [[1, 'a'], [2, 'b'], [3, 'c']] as const) {
            await apiExec(request, dsId, d.execDb, `INSERT INTO ${d.q(sourceTable)} (id, val) VALUES (${id}, '${val}')`)
          }
        } else {
          await apiExec(request, dsId, d.execDb,
            `INSERT INTO ${d.q(sourceTable)} (id, val) VALUES (1, 'a'), (2, 'b'), (3, 'c')`)
        }
        await apiEvictMetadataCache(request, dsId)

        await openTransferTool(page, dsId, name, d.execDb)

        const dialog = page.locator('.data-transfer-dialog:visible').filter({ hasText: '数据传输' }).last()
        await expect(dialog, '数据传输弹窗应打开').toBeVisible({ timeout: 20_000 })

        // 目标数据源/库（同实例同库）
        const targetDsSelect = dialog.locator('.el-form-item').filter({ hasText: '目标数据源' }).first().locator('.el-select')
        await targetDsSelect.click()
        await page.locator('.el-select-dropdown__item:visible').filter({ hasText: name }).last().click()
        const targetDbSelect = dialog.locator('.el-form-item').filter({ hasText: '目标数据库' }).first().locator('.el-select')
        await targetDbSelect.click()
        await clickOptionWithRetry(page, new RegExp(`^${d.uiDb ?? d.execDb}$`, 'i'))
        if (d.schema) {
          const schemaSelect = dialog.locator('[data-testid="data-transfer-target-schema"]').first()
          await expect(schemaSelect, `${engine} 应出现目标 schema 选择`).toBeVisible({ timeout: 10_000 })
          await schemaSelect.click()
          await clickOptionWithRetry(page, new RegExp(`^${d.schema}$`, 'i'))
        }

        await dialog.getByRole('button', { name: '下一步' }).click()
        const sourceRow = dialog.locator('.dt-map-table .el-table__row').filter({ hasText: sourceTable }).first()
        await expect(sourceRow, '源表应出现在映射列表').toBeVisible({ timeout: 30_000 })

        // 目标表名改为已建的临时表，并仅勾选该源表
        await sourceRow.locator('input[type="text"]').fill(targetTable)
        await sourceRow.locator('.el-checkbox__input').click()

        await dialog.getByRole('button', { name: '下一步' }).click()

        const [executeResponse] = await Promise.all([
          page.waitForResponse((res) => res.url().includes('/api/data-transfer/execute') && res.request().method() === 'POST', { timeout: 60_000 }),
          dialog.getByRole('button', { name: '开始传输' }).click(),
        ])
        expect(executeResponse.ok()).toBe(true)
        const executeEnvelope = await executeResponse.json() as { code?: number; data?: { taskId?: string } }
        expect(executeEnvelope.code).toBe(200)
        expect(executeEnvelope.data?.taskId).toBeTruthy()

        await expect(dialog.locator('.dt-summary')).toBeVisible({ timeout: 90_000 })
        await expect(dialog.locator('.dt-summary')).toContainText('成功')
        await expect(dialog.locator('.dt-summary')).toContainText('3')

        // API 回查目标表行数
        const back = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
          sql: `SELECT COUNT(*) AS c FROM ${d.q(targetTable)}` })
        const row = back.data?.[0] ?? {}
        expect(Number(row[Object.keys(row)[0]]), '目标表应有 3 行').toBe(3)
      } catch (error) {
        primaryError = error
      } finally {
        cleanupActions.push({ label: '关闭数据传输弹窗', run: () => closeToolDialogs(page) })
        await runToolCleanupLifo(cleanupActions, primaryError)
      }
    })
  })
}
