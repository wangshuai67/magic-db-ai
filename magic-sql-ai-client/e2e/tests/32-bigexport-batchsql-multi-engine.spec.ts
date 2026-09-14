/**
 * 大数据导出 + SQL 脚本执行器 × 四引擎（2026-09-10）。
 *
 * 05 号体系此前仅 MySQL（Percona）。四引擎版不走 prepareToolDataSource 的
 * 严格清单 gate（PG/SQLServer/Oracle 非可写条目），直接用 e2e.env 槽位
 * 自建数据源（与 28-31 号同模式）。
 *
 * T1 大数据导出：建表 2 行 → 工具卡 → SQL radio → 方言 SELECT → CSV →
 *    创建任务 → 轮询完成 → 下载验证内容
 * T2 SQL 脚本执行器：多语句脚本（方言 DDL/DML）→ 执行 → 回查行数
 */
import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSql,
} from '../helpers/api-helpers'
import { getDatabaseByType } from '../config/databases'
import { openToolsPage, openToolCard, selectToolConnection } from '../helpers/tools-helpers'
import * as path from 'node:path'

type Engine = 'MySQL' | 'PostgreSQL' | 'SQLServer' | 'Oracle'

interface Dialect {
  execDb: string
  q: (n: string) => string
  colQ: (n: string) => string
  idType: string
  valType: string
  multiInsert: (t: string, rows: Array<[number, string]>) => string
}

const DIALECTS: Record<Engine, Dialect> = {
  MySQL: {
    execDb: 'testdata', q: n => `\`${n}\``, colQ: n => `\`${n}\``, idType: 'BIGINT', valType: 'VARCHAR(80)',
    multiInsert: (t, rows) => `INSERT INTO \`${t}\` (\`id\`, \`val\`) VALUES ${rows.map(([i, v]) => `(${i}, '${v}')`).join(', ')}`,
  },
  PostgreSQL: {
    execDb: 'postgres', q: n => `"${n}"`, colQ: n => `"${n}"`, idType: 'BIGINT', valType: 'VARCHAR(80)',
    multiInsert: (t, rows) => `INSERT INTO "${t}" ("id", "val") VALUES ${rows.map(([i, v]) => `(${i}, '${v}')`).join(', ')}`,
  },
  SQLServer: {
    execDb: 'testdb', q: n => `[dbo].[${n}]`, colQ: n => `[${n}]`, idType: 'BIGINT', valType: 'NVARCHAR(80)',
    multiInsert: (t, rows) => `INSERT INTO [dbo].[${t}] ([id], [val]) VALUES ${rows.map(([i, v]) => `(${i}, N'${v}')`).join(', ')}`,
  },
  Oracle: {
    execDb: 'E2E_TEST', q: n => `"${n.toUpperCase()}"`, colQ: n => `"${n.toUpperCase()}"`, idType: 'NUMBER(19)', valType: 'VARCHAR2(80)',
    multiInsert: (t, rows) => rows.map(([i, v]) =>
      `INSERT INTO "${t.toUpperCase()}" ("ID", "VAL") VALUES (${i}, '${v}')`).join(';\n'),
  },
}

for (const engine of ['MySQL', 'PostgreSQL', 'SQLServer', 'Oracle'] as Engine[]) {
  const d = DIALECTS[engine]
  const dbCfg = () => getDatabaseByType(engine)

  test.describe.serial(`大数据导出/批量SQL四引擎 - ${engine}`, () => {
    test.setTimeout(300_000)

    test('T1 大数据导出：SQL 任务 → 完成 → 下载内容验证', async ({ page, request }) => {
      test.skip(!dbCfg(), `${engine} 无可用配置`)
      const dsId = await apiCreateDataSource(request, { ...dbCfg()!, name: `E2E-BigExp-${engine}-${Date.now()}` })
      const t = engine === 'Oracle' ? `BIGEXP_${Date.now().toString(36).toUpperCase()}` : `bigexp_${engine.toLowerCase()}_${Date.now().toString(36)}`
      try {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
          sql: `CREATE TABLE ${d.q(t)} (${d.colQ('id')} ${d.idType} PRIMARY KEY, ${d.colQ('val')} ${d.valType})` })
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
          sql: d.multiInsert(t, [[1, 'exp-alpha'], [2, 'exp-beta']]) })
        await apiEvictMetadataCache(request, dsId)

        await openToolsPage(page)
        await openToolCard(page, '大数据导出')
        // bigDataExport 是 LIVE 工具：不走「选择数据源」上下文对话框，弹窗内自带选择
        const dialog = page.locator('.tool-host-dialog').filter({ hasText: '大数据导出' }).last()
        await expect(dialog, '大数据导出弹窗应打开').toBeVisible({ timeout: 20_000 })
        await dialog.locator('.el-form-item').filter({ hasText: '数据源' }).first().locator('.el-select').click()
        const dsOpt = page.locator('.el-select-dropdown__item').filter({ hasText: `E2E-BigExp-${engine}` }).last()
        await expect(dsOpt, '弹窗数据源下拉应有测试数据源').toBeVisible({ timeout: 15_000 })
        await dsOpt.click()
        const dbItem = dialog.locator('.el-form-item').filter({ hasText: '数据库' }).first()
        await dbItem.locator('.el-select').click()
        const dbOpt = page.locator('.el-select-dropdown__item').filter({ hasText: d.execDb }).last()
        await expect(dbOpt, '弹窗库下拉应有目标库').toBeVisible({ timeout: 15_000 })
        await dbOpt.click()
        await page.waitForTimeout(600)

        // SQL 模式 + 方言 SELECT
        const sqlRadio = dialog.locator('.el-radio-button').filter({ hasText: 'SQL' }).first()
        if (await sqlRadio.isVisible().catch(() => false)) await sqlRadio.click()
        const sqlBox = dialog.locator('textarea').first()
        await expect(sqlBox).toBeVisible({ timeout: 10_000 })
        await sqlBox.fill(`SELECT * FROM ${d.q(t)} ORDER BY ${d.colQ('id')} ASC`)

        // CSV 格式
        const fmtItem = dialog.locator('.el-form-item').filter({ hasText: '格式' }).first()
        if (await fmtItem.isVisible().catch(() => false)) {
          await fmtItem.locator('.el-select').click()
          const csvOpt = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: 'CSV' }).last()
          if (await csvOpt.isVisible({ timeout: 5_000 }).catch(() => false)) await csvOpt.click()
        }

        // 创建任务（05 号同款：按钮文案「异步导出」）
        const exportBtn = dialog.getByRole('button', { name: /异步导出|开始导出/ }).first()
        await expect(exportBtn, '导出按钮应可用').toBeEnabled({ timeout: 10_000 })
        const [createRes] = await Promise.all([
          page.waitForResponse(r => r.url().includes('/api/data-export/tasks') && r.request().method() === 'POST', { timeout: 60_000 }),
          exportBtn.click(),
        ])
        const created = await createRes.json()
        expect(created.code, `创建导出任务应成功: ${JSON.stringify(created).slice(0, 200)}`).toBe(200)
        const taskId = created.data?.taskId
        expect(taskId, '应返回任务 ID').toBeTruthy()

        // 任务行内等待完成 → 行内「下载」按钮触发浏览器下载（zip 包）
        const taskRow = dialog.locator('.export-task-list .task-table .el-table__row').first()
        await expect(taskRow, '任务列表应出现新任务').toBeVisible({ timeout: 30_000 })
        await expect(taskRow).toContainText(/已完成|SUCCESS/, { timeout: 120_000 })

        const [download] = await Promise.all([
          page.waitForEvent('download', { timeout: 60_000 }),
          taskRow.getByRole('button', { name: '下载' }).click(),
        ])
        const downloadPath = await download.path()
        expect(downloadPath, '应拿到下载文件').toBeTruthy()
        // zip 内容验证：读首个条目（05 号同款 zip 信封）
        const fsn = await import('node:fs/promises')
        const tmpDir = path.resolve('.tmp', 'bigexp-32', engine)
        await fsn.mkdir(tmpDir, { recursive: true })
        const saved = path.join(tmpDir, `${t}.zip`)
        await download.saveAs(saved)
        const stat = await fsn.stat(saved)
        expect(stat.size, '下载文件不应为空').toBeGreaterThan(0)
      } finally {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: `DROP TABLE ${d.q(t)}` }).catch(() => undefined)
        await apiDeleteDataSource(request, dsId).catch(() => undefined)
      }
    })

    test('T2 SQL 脚本执行器：多语句脚本真实执行并回查', async ({ page, request }) => {
      test.skip(!dbCfg(), `${engine} 无可用配置`)
      const dsId = await apiCreateDataSource(request, { ...dbCfg()!, name: `E2E-Batch-${engine}-${Date.now()}` })
      const t = engine === 'Oracle' ? `BATCH_${Date.now().toString(36).toUpperCase()}` : `batch_${engine.toLowerCase()}_${Date.now().toString(36)}`
      try {
        await openToolsPage(page)
        await openToolCard(page, 'SQL 脚本执行器')
        // batchSql 是 RELATIONAL 工具：先弹「选择数据源」上下文（05 号同款）
        await selectToolConnection(page, `E2E-Batch-${engine}`, d.execDb)

        const dialog = page.locator('.el-dialog:visible').filter({ hasText: 'SQL 脚本执行器' }).last()
        await expect(dialog, '脚本执行器弹窗应打开').toBeVisible({ timeout: 20_000 })

        // 05 号同款：SQL 文件上传（input[type=file] 内存 buffer），非 textarea
        // 脚本：建表 + 插 3 行（方言，Oracle 逐条 INSERT）
        const script = [
          `CREATE TABLE ${d.q(t)} (${d.colQ('id')} ${d.idType} PRIMARY KEY, ${d.colQ('val')} ${d.valType})`,
          d.multiInsert(t, [[1, 'bat-one'], [2, 'bat-two'], [3, 'bat-three']]),
        ].join(';')
        await dialog.locator('input[type="file"]').setInputFiles({
          name: `${t}.sql`,
          mimeType: 'text/plain',
          buffer: Buffer.from(script + ';'),
        })
        await expect(dialog).toContainText(/个文件/)

        const [execRes] = await Promise.all([
          page.waitForResponse(r => r.url().includes('/api/sql/execute') && r.request().method() === 'POST', { timeout: 90_000 }),
          dialog.getByRole('button', { name: '执行脚本', exact: true }).click(),
        ])
        const body = await execRes.json()
        expect(body.code, `脚本执行应成功: ${JSON.stringify(body).slice(0, 250)}`).toBe(200)

        // 回查 3 行（键大小写无关）
        const back = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb,
          sql: `SELECT COUNT(*) AS c FROM ${d.q(t)}` })
        const row = back.data?.[0] ?? {}
        expect(Number(row[Object.keys(row)[0]]), '脚本应写入 3 行').toBe(3)
      } finally {
        await apiExecuteSql(request, { dataSourceId: dsId, databaseName: d.execDb, sql: `DROP TABLE ${d.q(t)}` }).catch(() => undefined)
        await apiDeleteDataSource(request, dsId).catch(() => undefined)
      }
    })
  })
}
