import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  type DataSource,
} from '../helpers/api-helpers'

type TestServerEntry = DataSource & {
  driverKey?: string
  environment?: string
}

type CreatedConnection = TestServerEntry & { id: number; auditName: string }

const TYPE_SELECTOR: Record<string, string> = {
  CockroachDB: 'COCKROACHDB',
  Hive: 'HIVE',
  KingbaseES: 'KINGBASE_ES',
  openGauss: 'OPENGAUSS',
  TiDB: 'TIDB',
  DM: 'DM',
  OceanBase: 'OCEANBASE',
  StarRocks: 'STARROCKS',
  TDengine: 'TDENGINE',
}

const DEFAULT_PORT: Record<string, number> = {
  CockroachDB: 26257,
  Hive: 10000,
  KingbaseES: 54321,
  openGauss: 5432,
  TiDB: 4000,
  DM: 5236,
  OceanBase: 2881,
  StarRocks: 9030,
  TDengine: 6041,
}

const PROBE_SQL: Record<string, string> = {
  DM: 'SELECT 42 AS connection_probe FROM DUAL',
}

let created: CreatedConnection[] = []

async function loadTestServerEntries(): Promise<TestServerEntry[]> {
  const configPath = resolve(process.cwd(), '../config/datasources.test-server.json')
  const document = JSON.parse(await readFile(configPath, 'utf8')) as { databases?: TestServerEntry[] }
  if (!Array.isArray(document.databases) || document.databases.length === 0) {
    throw new Error('测试服务器数据源配置缺少 databases 数组')
  }
  return document.databases
}

async function setEditorSql(page: Page, sql: string): Promise<void> {
  const host = page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()
  await expect(host).toBeVisible({ timeout: 20_000 })

  const updated = await page
    .waitForFunction(() => Boolean((window as any).monaco?.editor?.getEditors?.()[0]), undefined, {
      timeout: 5_000,
    })
    .then(async () => page.evaluate((value) => {
      const editors = (window as any).monaco.editor.getEditors()
      const editor = editors.find((item: any) => item.getDomNode()?.offsetParent !== null) || editors[0]
      editor.setValue(value)
      editor.focus()
      return editor.getValue() === value
    }, sql))
    .catch(() => false)

  if (updated) return

  const input = host.locator('textarea.inputarea').first()
  await input.waitFor({ state: 'attached', timeout: 10_000 })
  await input.evaluate(element => (element as HTMLElement).focus())
  await expect.poll(
    () => input.evaluate(element => document.activeElement === element),
    { timeout: 5_000 },
  ).toBe(true)
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText(sql)
}

async function chooseDatabase(page: Page, databaseName: string): Promise<void> {
  const selector = page.locator('.sql-db-select').first()
  await expect(selector).toBeVisible({ timeout: 20_000 })
  if ((await selector.textContent())?.includes(databaseName)) return
  await selector.click()
  const option = page.locator('.el-select__popper:visible .el-select-dropdown__item').filter({ hasText: databaseName }).first()
  await expect(option).toBeVisible({ timeout: 20_000 })
  await option.click()
  await expect(selector).toContainText(databaseName)
}

test.beforeAll(async ({ request }) => {
  const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
  const entries = await loadTestServerEntries()
  expect(entries.map(item => item.dbType)).toEqual(Object.keys(TYPE_SELECTOR))

  for (const entry of entries) {
    const auditName = `UI真实多库-${entry.dbType}-${runId}`
    const id = await apiCreateDataSource(request, {
      ...entry,
      name: auditName,
      environment: 'TEST',
    } as TestServerEntry)
    created.push({ ...entry, id, auditName })
  }
})

test.afterAll(async ({ request }) => {
  const failures: string[] = []
  for (const connection of [...created].reverse()) {
    try {
      await apiDeleteDataSource(request, connection.id)
    } catch (error) {
      failures.push(`${connection.dbType}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  created = []
  expect(failures, '真实多库 UI 测试数据应全部清理').toEqual([])
})

test('连接对话框可搜索并正确呈现测试服务器的 9 种数据库类型和端口', async ({ page }) => {
  await page.goto('/connections')
  await page.getByRole('button', { name: '新建连接', exact: true }).first().click()
  const dialog = page.locator('.conn-dialog')
  await expect(dialog).toBeVisible()

  for (const connection of created) {
    const search = dialog.getByTestId('db-type-search')
    await search.fill(connection.dbType)
    const selector = dialog.locator(`[data-db-type-name="${TYPE_SELECTOR[connection.dbType]}"]`)
    await expect(selector, `${connection.dbType} 类型选择器`).toBeVisible()
    await selector.click()
    await expect(dialog.locator('.dlg-hd-sub')).toContainText(connection.dbType)
    await expect(dialog.locator('.inline-two-port input')).toHaveValue(String(DEFAULT_PORT[connection.dbType]))
  }
})

test('连接中心逐一测试 9 个真实连接并显示在线状态', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/connections')

  for (const connection of created) {
    const row = page.locator('.el-table__row').filter({ hasText: connection.auditName }).first()
    await expect(row, `${connection.dbType} 连接行`).toBeVisible({ timeout: 20_000 })
    const responsePromise = page.waitForResponse(
      response => response.request().method() === 'POST'
        && response.url().includes(`/api/datasource/${connection.id}/test`),
      { timeout: 180_000 },
    )
    await row.getByTestId('row-test').click()
    const response = await responsePromise
    expect(response.status(), `${connection.dbType} 测试连接 HTTP 状态`).toBe(200)
    const body = await response.json()
    expect(body.code, `${connection.dbType} 测试连接业务状态`).toBe(200)
    expect(body.data, `${connection.dbType} 测试连接结果`).toBe(true)
    await expect(row.locator('.status-pill')).toHaveAttribute('data-status', 'online')
  }
})

test('工作台对 9 个真实连接执行查询并渲染结果', async ({ page, errorMonitor }) => {
  test.setTimeout(360_000)
  errorMonitor.allowRequestFailure(/\/api\/ai\/inline-complete(?:\?|$)/, /ERR_ABORTED|aborted/i)
  await page.addInitScript(() => {
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'false')
  })

  for (const connection of created) {
    await page.goto(`/workspace?connectionId=${connection.id}`)
    await expect(page.locator('.sql-conn-select')).toContainText(connection.auditName, { timeout: 30_000 })
    await chooseDatabase(page, connection.databaseName)
    const sql = PROBE_SQL[connection.dbType] || 'SELECT 42 AS connection_probe'
    await setEditorSql(page, sql)

    const responsePromise = page.waitForResponse(
      response => response.request().method() === 'POST'
        && response.url().includes('/api/sql/execute'),
      { timeout: 180_000 },
    )
    await page.locator('.sql-action-btn.sql-ico-run').first().click()
    const response = await responsePromise
    expect(response.status(), `${connection.dbType} SQL HTTP 状态`).toBe(200)
    const body = await response.json()
    expect(body.code, `${connection.dbType} SQL 业务状态`).toBe(200)
    expect(body.data?.success, `${connection.dbType} SQL 成功标记`).toBe(true)
    expect(body.data?.data?.[0], `${connection.dbType} SQL 返回首行`).toBeTruthy()
    expect(Object.values(body.data.data[0]).map(String)).toContain('42')
    await expect(page.locator('.workbench-table').first()).toContainText('42', { timeout: 20_000 })
  }
})
