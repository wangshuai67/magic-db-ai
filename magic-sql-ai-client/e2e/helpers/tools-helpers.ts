/**
 * 工具中心测试辅助函数
 */

import { Page, APIRequestContext, expect, type Route } from '@playwright/test'
import { apiCreateDataSource, apiDeleteDataSource } from './api-helpers'
import { ensureAuthenticated } from './ui-helpers'
import { getActiveDatabases } from '../config/databases'

function toolTestName(suffix: string) {
  const unique = `${Date.now().toString().slice(-6)}${Math.random().toString(36).slice(2, 5)}`
  return `E2E-${unique}-${suffix}`
}

export async function openToolsPage(page: Page) {
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  await ensureAuthenticated(page)

  // 兜底：若仍在解锁/登录页，直接输入密码解锁
  const passwordInput = page.locator('input[type="password"]').first()
  if (await passwordInput.isVisible().catch(() => false)) {
    const password = process.env.MAGIC_LOCAL_PASSWORD || ''
    if (!password) {
      throw new Error('页面需要本地账号密码，但环境变量 MAGIC_LOCAL_PASSWORD 未设置')
    }
    await passwordInput.fill(password)
    await page.locator('button:has-text("解锁")').first().click()
    await page.waitForURL(/\/workspace/, { timeout: 20000 })
  }

  const menuBtn = page.getByRole('button', { name: '插件市场', exact: true })
  await expect(menuBtn).toBeVisible({ timeout: 20000 })
  await menuBtn.click()
  await page.locator('.tool-launcher-dialog').waitFor({ state: 'visible', timeout: 15000 })
}

export async function openToolCard(page: Page, name: string) {
  const card = page
    .locator('.tool-launcher-dialog button.tool-card')
    .filter({ hasText: name })
    .first()
  await expect(card).toBeVisible({ timeout: 15000 })
  await card.click()
  await page.waitForTimeout(600)
}

/**
 * 为工具测试建一个临时数据源。
 * dbType 省略时沿用历史行为（优先 MySQL），传入时用于把同一套用例跑到其他方言上；
 * 指定的类型在 databases.ts 里被 skip 或缺配置时抛错，由调用方决定是 skip 还是 fail。
 */
export async function prepareToolDataSource(request: APIRequestContext, suffix: string, dbType?: string) {
  const dbs = getActiveDatabases()
  const db = dbType
    ? dbs.find((d) => d.dbType === dbType)
    : dbs.find((d) => d.dbType === 'MySQL') || dbs[0]
  if (!db) {
    throw new Error(
      dbType
        ? `数据库类型 ${dbType} 无可用配置（未配置或被 skip）`
        : 'No active database config available',
    )
  }

  const name = toolTestName(suffix)
  const dsId = await apiCreateDataSource(request, {
    name,
    dbType: db.dbType,
    host: db.host,
    port: db.port,
    databaseName: db.databaseName,
    username: db.username,
    password: db.password,
    url: db.url,
    driverClass: db.driverClass,
    properties: db.properties,
  })
  return { dsId, name, db }
}

export async function selectToolConnection(page: Page, connName: string, dbName: string) {
  const dialog = page.locator('.el-dialog').filter({ hasText: '选择数据源' }).last()
  await expect(dialog).toBeVisible({ timeout: 15000 })

  // 数据源
  await dialog.locator('.el-form-item').filter({ hasText: '数据源' }).first().locator('.el-select').click()
  const dsOption = page.locator('.el-select-dropdown__item').filter({ hasText: connName }).last()
  await expect(dsOption).toBeVisible({ timeout: 15000 })
  await dsOption.click()
  await expect(dialog.locator('.el-form-item').filter({ hasText: '数据源' }).first()).toContainText(connName, { timeout: 10000 })

  // 数据库
  await dialog.locator('.el-form-item').filter({ hasText: '数据库' }).first().locator('.el-select').click()
  const dbOption = page.locator('.el-select-dropdown__item').filter({ hasText: dbName }).last()
  await expect(dbOption).toBeVisible({ timeout: 15000 })
  await dbOption.click()
  await expect(dialog.locator('.el-form-item').filter({ hasText: '数据库' }).first()).toContainText(dbName, { timeout: 10000 })

  await dialog.locator('button:has-text("确定")').click()
  await dialog.waitFor({ state: 'hidden', timeout: 15000 })
}

export async function closeAllDialogs(page: Page) {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
}

export async function cleanupDataSource(request: APIRequestContext, dsId: number) {
  try {
    await apiDeleteDataSource(request, dsId)
  } catch {
    // ignore
  }
}

// 统一 mock 响应包装
export function ok(data: unknown) {
  return {
    code: 200,
    message: 'success',
    data,
    timestamp: Date.now(),
    success: true,
  }
}

export async function fulfill(route: Route, data: unknown) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(ok(data)),
  })
}

// 安装通用工具 mock：数据源列表、数据库、表、表详情、工具记录
export async function installCommonToolMocks(page: Page, overrides?: {
  dataSource?: Record<string, unknown>
  databases?: string[]
  tables?: string[]
  tableDetail?: Record<string, unknown>
}) {
  const mockDataSource = overrides?.dataSource ?? {
    id: 9001,
    name: 'E2E Mock MySQL',
    dbType: 'MySQL',
    host: '127.0.0.1',
    port: 3306,
    databaseName: 'test_db',
  }
  await page.route(/\/api\/datasource\/list(?:\?|$)/, (route) => fulfill(route, [mockDataSource]))
  await page.route(/\/api\/metadata\/databases(?:\?|$)/, (route) => fulfill(route, overrides?.databases ?? ['test_db']))
  await page.route(/\/api\/metadata\/tables(?:\?|$)/, (route) => fulfill(route, overrides?.tables ?? ['users']))
  await page.route(/\/api\/metadata\/table-detail(?:\?|$)/, (route) =>
    fulfill(route, overrides?.tableDetail ?? {
      tableName: 'users',
      tableComment: '用户表',
      columns: [
        { columnName: 'id', dataType: 'INT', nullable: false, primaryKey: true, columnComment: '主键' },
        { columnName: 'name', dataType: 'VARCHAR', nullable: false, columnComment: '姓名' },
      ],
      indices: [{ indexName: 'PRIMARY', unique: true, columnNames: ['id'] }],
      foreignKeys: [],
      checkConstraints: [],
    })
  )
  await page.route(/\/api\/tool-records(?:\?|$)/, (route) =>
    fulfill(route, { records: [], total: 0, page: 1, pageSize: 20 })
  )
}

// 在工具弹窗内按 label 选择 el-select 选项
export async function chooseToolSelectOption(
  page: Page,
  dialog: ReturnType<Page['locator']>,
  label: string,
  optionText: string
) {
  const formSelect = dialog.locator('.el-form-item').filter({ hasText: label }).first().locator('.el-select')
  const placeholderSelect = dialog.locator(`.el-select:has(input[placeholder="${label}"])`).first()
  const textSelect = dialog.locator('.el-select').filter({ hasText: label }).first()
  const candidates = [formSelect, placeholderSelect, textSelect]
  let select = candidates[candidates.length - 1]
  for (const candidate of candidates) {
    if ((await candidate.count()) && (await candidate.isVisible().catch(() => false))) {
      select = candidate
      break
    }
  }
  await expect(select, `select ${label}`).toBeVisible({ timeout: 10000 })
  await select.click()
  await page.locator('.el-select-dropdown__item').filter({ hasText: optionText }).last().click()
}

// 等待并断言 API 请求被发起
export async function expectApiCall(
  page: Page,
  matcher: (req: any) => boolean,
  action: () => Promise<void>
): Promise<any> {
  const [response] = await Promise.all([
    page.waitForResponse((res) => matcher(res.request())),
    action(),
  ])
  expect(response.ok()).toBe(true)
  return response
}

// 关闭所有可见弹窗
export async function closeToolDialogs(page: Page) {
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
}

// 创建临时测试表（真实 DB 测试用）
export async function createTempTable(
  request: APIRequestContext,
  dsId: number,
  dbName: string,
  sql: string
): Promise<string> {
  const tableName = `e2e_tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
  const fullSql = sql.replace(/__TABLE_NAME__/g, tableName)
  const { apiExecuteSql } = await import('./api-helpers')
  const result = await apiExecuteSql(request, { dataSourceId: dsId, databaseName: dbName, sql: fullSql })
  if (!result?.success) {
    throw new Error(`创建临时测试表失败（${dbName}.${tableName}）：${result?.message || '未知数据库错误'}`)
  }
  return tableName
}
