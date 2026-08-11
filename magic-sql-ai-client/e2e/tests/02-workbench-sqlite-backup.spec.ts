import { expect, test, type APIRequestContext, type Page } from '../fixtures/authenticated.fixture'

interface ApiResult<T> {
  code: number
  message: string
  data: T
}

interface DataSourceRecord {
  id: number
  name: string
  dbType: string
}

interface BackupRecord {
  id: number
  name: string
  dataSourceId: number
  databaseName: string
  fileSize?: number
  tableCount?: number
  rowCount?: number
  status: string
  errorMsg?: string | null
}

async function readApiResult<T>(response: Awaited<ReturnType<APIRequestContext['get']>>) {
  expect(response.ok(), await response.text()).toBeTruthy()
  const result = (await response.json()) as ApiResult<T>
  expect(result.code, result.message).toBe(200)
  return result.data
}

async function findBuiltInSqlite(request: APIRequestContext) {
  const dataSources = await readApiResult<DataSourceRecord[]>(
    await request.get('/api/datasource/list'),
  )
  const sqliteSources = dataSources.filter((item) => item.dbType.toUpperCase() === 'SQLITE')
  const builtIn = sqliteSources.find((item) =>
    item.name.includes('内置') || item.name.includes('SQLite 示例库'),
  ) ?? sqliteSources[0]

  expect(builtIn, '未找到可用于右键备份回归的 SQLite 示例数据源').toBeTruthy()
  return builtIn!
}

async function openBackupFromConnectionContextMenu(page: Page, dataSource: DataSourceRecord) {
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'true')
  })
  await page.goto(`/workspace?connectionId=${dataSource.id}`)
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 15_000 })

  const label = page.locator('.left-panel .tree-label').filter({ hasText: dataSource.name }).first()
  await expect(label).toBeVisible({ timeout: 15_000 })
  const treeRow = label.locator('xpath=ancestor::*[contains(@class,"tree-row")][1]')
  await treeRow.click({ button: 'right' })

  const contextMenu = page.locator('.wb-context-menu')
  await expect(contextMenu).toBeVisible()
  const databasesResponsePromise = page.waitForResponse((response) =>
    response.request().method() === 'GET'
      && response.url().includes('/api/metadata/databases')
      && response.url().includes(`dataSourceId=${dataSource.id}`),
    { timeout: 30_000 },
  )
  await contextMenu.locator('.ctx-item').filter({ hasText: '备份与恢复…' }).first().click()

  const backupPage = page.locator('.backup-page')
  await expect(backupPage).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('.el-dialog__title, .dialog-fs-title').filter({ hasText: '数据备份与恢复' }).first()).toBeVisible()
  const databasesResponse = await databasesResponsePromise
  expect(databasesResponse.ok(), await databasesResponse.text()).toBeTruthy()
  const databaseResult = (await databasesResponse.json()) as ApiResult<string[]>
  expect(databaseResult.code, databaseResult.message).toBe(200)
  expect(databaseResult.data).toContain('main')
  return backupPage
}

async function connectMainDatabase(page: Page, backupPage: ReturnType<Page['locator']>) {
  const databaseSelect = backupPage.locator('.backup-empty .el-select').nth(1)
  const mainOption = page.locator('.el-select-dropdown:visible .el-select-dropdown__item').filter({ hasText: /^main$/ }).last()
  await expect(databaseSelect).toBeVisible({ timeout: 15_000 })

  await expect.poll(async () => {
    try {
      await databaseSelect.click()
      const visible = await mainOption.isVisible()
      if (!visible) await page.keyboard.press('Escape')
      return visible
    } catch {
      if (await mainOption.isVisible()) await page.keyboard.press('Escape')
      return false
    }
  }, {
    timeout: 30_000,
    intervals: [250, 500, 1_000],
    message: '等待 SQLite 数据库列表加载并显示 main 选项',
  }).toBe(true)

  await mainOption.click()
  await backupPage.getByRole('button', { name: '连接', exact: true }).click()
  await expect(backupPage.getByRole('button', { name: '新建备份', exact: true })).toBeVisible()
}

async function cleanupBackup(request: APIRequestContext, dataSourceId: number, name: string, knownId?: number) {
  let ids = knownId ? [knownId] : []
  if (!ids.length) {
    const backups = await readApiResult<BackupRecord[]>(
      await request.get(`/api/backup/list?dataSourceId=${dataSourceId}`),
    )
    ids = backups.filter((item) => item.name === name).map((item) => item.id)
  }
  await Promise.all(ids.map((id) => request.delete(`/api/backup/${id}`)))
}

test.describe('工作台 - SQLite 右键备份真实流程', () => {
  test('从内置 SQLite 连接右键创建可下载的完整备份', async ({ page, request }) => {
    const dataSource = await findBuiltInSqlite(request)
    const backupName = `e2e-sqlite-context-backup-${Date.now()}`
    let backupId: number | undefined

    try {
      const backupPage = await openBackupFromConnectionContextMenu(page, dataSource)
      await connectMainDatabase(page, backupPage)

      await backupPage.getByRole('button', { name: '新建备份', exact: true }).click()
      const newBackupDialog = page.locator('.el-dialog').filter({ hasText: '新建备份' }).last()
      await expect(newBackupDialog).toBeVisible()
      await newBackupDialog.getByPlaceholder('备份名称（可选）').fill(backupName)
      await expect(newBackupDialog.getByText('全量备份', { exact: true })).toBeVisible()
      expect(await newBackupDialog.locator('.el-switch.is-checked').count()).toBeGreaterThanOrEqual(2)

      const createResponsePromise = page.waitForResponse((response) =>
        response.request().method() === 'POST' && response.url().includes('/api/backup/create'),
      )
      await newBackupDialog.getByRole('button', { name: '开始备份', exact: true }).click()
      const createResponse = await createResponsePromise
      expect(createResponse.ok(), await createResponse.text()).toBeTruthy()
      const createResult = (await createResponse.json()) as ApiResult<BackupRecord>
      expect(createResult.code, createResult.message).toBe(200)
      backupId = createResult.data.id
      expect(createResult.data.status).toBe('completed')
      expect(createResult.data.errorMsg).toBeFalsy()
      expect(createResult.data.fileSize).toBeGreaterThan(0)

      const row = backupPage.locator('.el-table__body-wrapper tbody tr').filter({ hasText: backupName }).first()
      await expect(row).toBeVisible({ timeout: 15_000 })
      const cells = row.locator('td')
      await expect(cells.nth(2)).not.toHaveText('—')
      await expect(cells.nth(3)).toHaveText('3')
      await expect(cells.nth(4)).toHaveText('11')
      await expect(cells.nth(6)).toContainText('完成')
      await expect(cells.nth(7)).toContainText('下载')

      const backups = await readApiResult<BackupRecord[]>(
        await request.get(`/api/backup/list?dataSourceId=${dataSource.id}`),
      )
      const persisted = backups.find((item) => item.id === backupId)
      expect(persisted).toMatchObject({
        name: backupName,
        dataSourceId: dataSource.id,
        databaseName: 'main',
        status: 'completed',
        tableCount: 3,
        rowCount: 11,
      })
      expect(persisted?.fileSize).toBeGreaterThan(0)
      expect(persisted?.errorMsg).toBeFalsy()

      const downloadResponse = await request.get(`/api/backup/download/${backupId}`)
      expect(downloadResponse.ok()).toBeTruthy()
      const sqlFile = await downloadResponse.body()
      expect(sqlFile.byteLength).toBeGreaterThan(0)
      expect(sqlFile.toString('utf8')).toContain('CREATE TABLE')
      expect(sqlFile.toString('utf8')).toContain('INSERT INTO')
    } finally {
      await cleanupBackup(request, dataSource.id, backupName, backupId)
    }
  })

  test('schema-only option disables data export and produces DDL-only backup', async ({ page, request }) => {
    const dataSource = await findBuiltInSqlite(request)
    const backupName = `e2e-sqlite-schema-only-${Date.now()}`
    let backupId: number | undefined

    try {
      const backupPage = await openBackupFromConnectionContextMenu(page, dataSource)
      await connectMainDatabase(page, backupPage)

      await backupPage.getByRole('button', { name: '\u65b0\u5efa\u5907\u4efd', exact: true }).click()
      const newBackupDialog = page.locator('.el-dialog').filter({ hasText: '\u65b0\u5efa\u5907\u4efd' }).last()
      await expect(newBackupDialog).toBeVisible()
      await newBackupDialog.getByPlaceholder('\u5907\u4efd\u540d\u79f0\uff08\u53ef\u9009\uff09').fill(backupName)
      await newBackupDialog.getByText('\u4ec5\u7ed3\u6784', { exact: true }).click()

      const includeDataSwitch = newBackupDialog.locator('.el-form-item').filter({ hasText: '\u5305\u542b\u6570\u636e' }).locator('.el-switch')
      const includeStructureSwitch = newBackupDialog.locator('.el-form-item').filter({ hasText: '\u5305\u542b\u7ed3\u6784' }).locator('.el-switch')
      await expect(includeDataSwitch).not.toHaveClass(/is-checked/)
      await expect(includeStructureSwitch).toHaveClass(/is-checked/)

      const createResponsePromise = page.waitForResponse((response) =>
        response.request().method() === 'POST' && response.url().includes('/api/backup/create'),
      )
      await newBackupDialog.getByRole('button', { name: '\u5f00\u59cb\u5907\u4efd', exact: true }).click()
      const createResponse = await createResponsePromise
      expect(createResponse.ok(), await createResponse.text()).toBeTruthy()

      const createUrl = new URL(createResponse.url())
      expect(createUrl.searchParams.get('backupType')).toBe('schema')
      expect(createUrl.searchParams.get('includeData')).toBe('false')
      expect(createUrl.searchParams.get('includeStructure')).toBe('true')

      const createResult = (await createResponse.json()) as ApiResult<BackupRecord>
      expect(createResult.code, createResult.message).toBe(200)
      backupId = createResult.data.id
      expect(createResult.data).toMatchObject({
        status: 'completed',
        tableCount: 3,
        rowCount: 0,
      })

      const downloadResponse = await request.get(`/api/backup/download/${backupId}`)
      expect(downloadResponse.ok()).toBeTruthy()
      const sql = (await downloadResponse.body()).toString('utf8')
      expect(sql).toContain('CREATE TABLE')
      expect(sql).not.toContain('INSERT INTO')
    } finally {
      await cleanupBackup(request, dataSource.id, backupName, backupId)
    }
  })

  test('HTTP 500 closes the dialog, reports failure, and refreshes the list', async ({ page, request }) => {
    const dataSource = await findBuiltInSqlite(request)
    const backupPage = await openBackupFromConnectionContextMenu(page, dataSource)
    await connectMainDatabase(page, backupPage)

    await backupPage.getByRole('button', { name: '\u65b0\u5efa\u5907\u4efd', exact: true }).click()
    const newBackupDialog = page.locator('.el-dialog').filter({ hasText: '\u65b0\u5efa\u5907\u4efd' }).last()
    await expect(newBackupDialog).toBeVisible()

    let listRequests = 0
    page.on('request', (outgoing) => {
      if (outgoing.method() === 'GET' && outgoing.url().includes('/api/backup/list')) {
        listRequests += 1
      }
    })
    const initialListRequests = listRequests

    await page.route('**/api/backup/create?**', async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 500,
          message: 'forced backup failure',
          data: null,
          success: false,
          traceId: 'e2e-backup-failure',
        }),
      })
    })

    await newBackupDialog.getByRole('button', { name: '\u5f00\u59cb\u5907\u4efd', exact: true }).click()

    await expect(newBackupDialog).toBeHidden()
    await expect(page.getByText('forced backup failure', { exact: false }).first()).toBeVisible()
    await expect(page.getByText('\u5907\u4efd\u5df2\u521b\u5efa', { exact: true })).toHaveCount(0)
    await expect.poll(() => listRequests).toBeGreaterThan(initialListRequests)
  })

})
