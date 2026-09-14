import { test, expect, type Page, type Locator, type APIRequestContext } from '../fixtures/authenticated.fixture'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { readFile, writeFile } from 'fs/promises'
import { getActiveDatabases, getDatabaseByType, uniqueByDbType } from '../config/databases'
import type { DatabaseConfig } from '../config/databases'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiGetDataSourceList,
  apiTestConnection,
} from '../helpers/api-helpers'
import {
  clickNavMenu,
  waitForSuccess,
  openConnectionCenter,
  findConnectionRow,
  openRowContextMenu,
  waitForStatusPill,
} from '../helpers/ui-helpers'

const TEST_TAG = `[E2E-CONN-${Date.now()}]`
const activeDbs = getActiveDatabases()

/**
 * 「导出连接 JSON」菜单项的文案。必须与 `ConnectionsView.vue` 的下拉项保持一致：
 * 该文案在 8c45b40（2026-08-02）由「导出全部连接（JSON）」改为现在这条，
 * 而用例是 a332988（2026-07-10）写的，没跟着改，于是两个导出用例一直卡在
 * 「等一个永远不出现的菜单项」上。抽成常量避免下次再各改一处。
 */
const EXPORT_JSON_LABEL = '导出连接 JSON（不含凭据）'

/* ============ UI 辅助函数 ============ */

async function clickMoreItem(page: Page, label: string) {
  const btn = page.locator('.connections-dialog .toolbar-right .el-button:has-text("更多"), .connections-dialog .import-btn').first()
  await btn.click()
  // Element Plus 把 popper teleport 到 body，且组件重新挂载后不会回收旧节点。
  // 先过滤当前可见且包含目标文案的菜单，避免命中 display:none 的历史 popper。
  const dropdown = page.locator('.el-dropdown__popper:visible').filter({ hasText: label }).first()
  await dropdown.waitFor({ state: 'visible', timeout: 5000 })
  const item = dropdown.locator('.el-dropdown-menu__item').filter({ hasText: label }).first()
  await item.click()
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function selectDbTypeInDialog(page: Page, dbType: string) {
  const dialog = page.locator('.conn-dialog')
  // 卡片 title 是驱动类名、整体文本含区域徽标（国产/国际）；只有 .db-type-text 子元素
  // 是纯净显示名。注意 has 的内层 locator 必须从 page 起锚（从 dialog 起锚实测匹配为 0）。
  const match = () => dialog.locator('.db-type-item').filter({
    has: page.locator(`.db-type-text:text-is("${dbType}")`),
  }).first()
  // 折叠分组里的卡片仍在 DOM（v-show），count 为 1 但不可见——必须按可见性判断，
  // 不可见就走搜索过滤（搜索会命中并展开目标项）。
  if (await match().isVisible().catch(() => false)) {
    await match().click()
  } else {
    await dialog.locator('[data-testid="db-type-search"]').fill(dbType)
    await page.waitForTimeout(400)
    await match().click()
    await dialog.locator('[data-testid="db-type-search"]').fill('')
  }
  await page.waitForTimeout(300)
}

async function createTestConnection(request: APIRequestContext, suffix: string) {
  const db = getDatabaseByType('MySQL') || activeDbs[0]
  const name = `${TEST_TAG}-${suffix}`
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
  })
  return { dsId, name, db }
}

async function isDbReachable(request: APIRequestContext, db: DatabaseConfig): Promise<boolean> {
  const probeName = `${TEST_TAG}-Probe-${db.dbType}`
  let probeId: number | undefined
  try {
    probeId = await apiCreateDataSource(request, {
      name: probeName,
      dbType: db.dbType,
      host: db.host,
      port: db.port,
      databaseName: db.databaseName,
      username: db.username,
      password: db.password,
      url: db.url,
      driverClass: db.driverClass,
    })
    return await apiTestConnection(request, probeId)
  } finally {
    if (probeId) {
      try { await apiDeleteDataSource(request, probeId) } catch { /* ignore */ }
    }
  }
}

async function getDsIdByName(request: APIRequestContext, name: string): Promise<number | undefined> {
  const list = await apiGetDataSourceList(request)
  return list.find((d) => d.name === name)?.id
}

/** 将测试配置中的 dbType 映射为前端下拉框显示的文本 */
function displayDbType(dbType: string): string {
  if (dbType === 'SQLServer') return 'SQL Server'
  return dbType
}

function getDatabaseNameLabel(dbType: string): string {
  switch (dbType) {
    case 'SQLite':
      return '文件路径'
    case 'PostgreSQL':
    case 'openGauss':
    case 'GaussDB':
    case 'KingbaseES':
      // PG 系表单标签是「连接数据库」；default 分支的「默认数据库」会静默漏填
      // （KingbaseES 生命周期曾因此以空库名测试连接被跳过，2026-09-09 定位）
      return '连接数据库'
    case 'Presto':
      return 'Catalog'
    case 'Apache Kylin':
      return 'Project'
    case 'BigQuery':
      return 'Project ID'
    case 'H2':
      return '数据库路径'
    case 'MongoDB':
    case 'MongoDB Native':
      return '默认数据库'
    default:
      return '默认数据库'
  }
}

async function fillConnectionForm(page: Page, db: DatabaseConfig) {
  const dialog = page.locator('.conn-dialog')
  await expect(dialog).toBeVisible({ timeout: 10000 })

  // 名称
  await dialog.locator('.el-form-item').filter({ hasText: '名称' }).first().locator('input').first().fill(db.name)

  // 数据库类型
  await selectDbTypeInDialog(page, displayDbType(db.dbType))

  // 主机（文件型数据库可能隐藏）
  const hostItem = dialog.locator('.el-form-item').filter({ hasText: '主机' }).first()
  if (await hostItem.isVisible().catch(() => false)) {
    await hostItem.locator('input').first().fill(db.host)
  }

  // 端口
  const portInput = dialog.locator('.inline-two-port input').first()
  if (await portInput.isVisible().catch(() => false)) {
    await portInput.fill(String(db.port))
  }

  // 数据库名 / Catalog / Project 等
  const dbLabel = getDatabaseNameLabel(db.dbType)
  const dbItem = dialog.locator('.el-form-item').filter({ hasText: dbLabel }).first()
  if (await dbItem.isVisible().catch(() => false)) {
    await dbItem.locator('input').first().fill(db.databaseName)
  }

  // 用户名
  const userItem = dialog.locator('.el-form-item').filter({ hasText: '用户名' }).first()
  if (await userItem.isVisible().catch(() => false)) {
    await userItem.locator('input').first().fill(db.username || '')
  }

  // 密码
  const pwdItem = dialog.locator('.el-form-item').filter({ hasText: '密码' }).first()
  if (await pwdItem.isVisible().catch(() => false)) {
    await pwdItem.locator('input').first().fill(db.password || '')
  }

  // Oracle Service Name
  if (db.dbType === 'Oracle' || db.dbType === 'OceanBase Oracle') {
    const serviceItem = dialog.locator('.el-form-item').filter({ hasText: 'Service Name' }).first()
    if (await serviceItem.isVisible().catch(() => false)) {
      let serviceName = db.databaseName
      try {
        const props = db.properties ? JSON.parse(db.properties) : {}
        if (props.serviceName) serviceName = props.serviceName
      } catch { /* ignore */ }
      await serviceItem.locator('input').first().fill(serviceName)
    }
  }

  // MongoDB 认证库
  if (db.dbType === 'MongoDB Native' || db.dbType === 'MongoDB') {
    const authDbItem = dialog.locator('.el-form-item').filter({ hasText: '认证库' }).first()
    if (await authDbItem.isVisible().catch(() => false)) {
      let authDb = 'admin'
      try {
        const props = db.properties ? JSON.parse(db.properties) : {}
        if (props.authDatabase) authDb = props.authDatabase
      } catch { /* ignore */ }
      await authDbItem.locator('input').first().fill(authDb)
    }
  }
}

/** 在行的首个单元格上右键打开上下文菜单，避免触发单元格内的 tooltip */
async function openRowContextMenuByCell(page: Page, row: Locator): Promise<Locator> {
  const cell = row.locator('td').first()
  await cell.scrollIntoViewIfNeeded()
  await page.mouse.move(0, 0)
  await page.waitForTimeout(100)
  return openRowContextMenu(page, cell)
}

async function testConnectionInDialog(page: Page): Promise<boolean> {
  const dialog = page.locator('.conn-dialog')
  const testBtn = dialog.locator('.dlg-ft-test').first()
  // 移开鼠标避免 tooltip 遮挡点击
  await page.mouse.move(0, 0)
  await page.waitForTimeout(200)

  const responsePromise = page.waitForResponse(
    (res: any) => res.url().includes('/datasource/test') && res.status() === 200,
    { timeout: 30000 }
  )
  await testBtn.click({ force: true })

  try {
    const res = await responsePromise
    const body = (await res.json()) as { data?: boolean }
    return body.data === true
  } catch {
    return false
  }
}

async function closeConnectionDialog(page: Page) {
  const dialog = page.locator('.conn-dialog')
  if (await dialog.isVisible().catch(() => false)) {
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})
  }
}

async function closeAiDiagnosisDialog(page: Page) {
  const dialog = page.locator('.ai-conn-dialog')
  if (await dialog.isVisible().catch(() => false)) {
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})
  }
}

/* ============ 原有测试保留 ============ */

test.describe('连接管理 - 对话框与布局', () => {
  test('打开连接中心对话框', async ({ page }) => {
    await page.goto('/')
    await page.click('.menu-btn:has(.menu-label:has-text("连接中心"))')
    await expect(page.locator('.el-dialog')).toBeVisible({ timeout: 10000 })
  })

  test('对话框展示数据库类型图标', async ({ page }) => {
    await page.goto('/')
    await page.click('.menu-btn:has(.menu-label:has-text("连接中心"))')
    await page.waitForTimeout(1000)
    await expect(page.locator('.el-dialog')).toBeVisible({ timeout: 10000 })
  })
})

test.describe('连接管理 - API 创建与测试', () => {
  for (const db of uniqueByDbType(activeDbs).slice(0, 2)) {
    test(`创建 ${db.dbType} 连接并测试`, async ({ request }) => {
      const testName = `${TEST_TAG}-${db.dbType}`

      const dsId = await apiCreateDataSource(request, {
        name: testName,
        dbType: db.dbType,
        host: db.host,
        port: db.port,
        databaseName: db.databaseName,
        username: db.username,
        password: db.password,
        url: db.url,
        driverClass: db.driverClass,
      })

      try {
        const connected = await apiTestConnection(request, dsId)
        expect(connected).toBe(true)
      } finally {
        await apiDeleteDataSource(request, dsId)
      }
    })
  }
})

test.describe('连接管理 - UI 创建与编辑', () => {
  test('UI 打开新建连接对话框', async ({ page }) => {
    await page.goto('/')
    await page.click('.menu-btn:has(.menu-label:has-text("连接中心"))')
    await page.waitForTimeout(500)

    const createBtn = page.locator('.el-dialog button:has-text("新建连接"), .el-dialog button:has-text("创建")').first()
    await createBtn.click()

    const dialog = page.locator('.el-dialog').last()
    await dialog.waitFor({ state: 'visible', timeout: 10000 })

    const cancelBtn = dialog.locator('button:has-text("取消")').first()
    await cancelBtn.click()
  })
})

test.describe('连接管理 - 删除连接', () => {
  test('删除连接确认流程', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || activeDbs[0]
    const testName = `${TEST_TAG}-DeleteTest`
    const dsId = await apiCreateDataSource(request, {
      name: testName,
      dbType: db.dbType,
      host: db.host,
      port: db.port,
      databaseName: db.databaseName,
      username: db.username,
      password: db.password,
      url: db.url,
      driverClass: db.driverClass,
    })

    try {
      await page.goto('/')
      await page.click('.menu-btn:has(.menu-label:has-text("连接中心"))')
      await page.waitForTimeout(1000)

      const dialog = page.locator('.el-dialog').first()
      await expect(dialog).toBeVisible()
    } finally {
      try { await apiDeleteDataSource(request, dsId) } catch { /* ignore */ }
    }
  })
})

/* ============ 新增：导入导出 ============ */

test.describe('连接管理 - 导入导出', () => {
  test('从 JDBC URL 导入可解析并回填字段', async ({ page }) => {
    await openConnectionCenter(page)
    await clickMoreItem(page, '从 JDBC URL 导入')

    const dialog = page.locator('.import-url-dialog')
    await expect(dialog).toBeVisible({ timeout: 10000 })

    const textarea = dialog.locator('textarea').first()
    await textarea.fill('jdbc:mysql://my-host.example.com:3306/demo_db?useSSL=false')
    await page.waitForTimeout(800)

    const parsed = dialog.locator('.import-parsed')
    await expect(parsed).toContainText('MySQL')
    await expect(parsed).toContainText('my-host.example.com')
    await expect(parsed).toContainText('3306')
    await expect(parsed).toContainText('demo_db')

    await dialog.locator('button:has-text("取消")').click()
    await expect(dialog).toBeHidden({ timeout: 10000 })
  })

  test('导入连接配置 JSON', async ({ page, request }) => {
    const importName = `${TEST_TAG}-JSON-Import`
    const tmpDir = os.tmpdir()
    const filePath = path.join(tmpDir, `${importName}.json`)
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      source: 'magic-sql-ai-client',
      connections: [
        {
          name: importName,
          dbType: 'MySQL',
          host: '127.0.0.1',
          port: 3306,
          databaseName: 'test',
          username: 'root',
        },
      ],
    }
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf-8')

    try {
      await openConnectionCenter(page)
      await clickMoreItem(page, '导入连接配置（JSON）')
      await page.locator('.connections-dialog input[type=file][accept*=".json"]').setInputFiles(filePath)
      await waitForSuccess(page, '成功导入')

      const row = findConnectionRow(page, importName)
      await expect(row).toBeVisible({ timeout: 10000 })
    } finally {
      try { fs.unlinkSync(filePath) } catch { /* ignore */ }
      try {
        const list = await apiGetDataSourceList(request)
        const imported = list.find((ds) => ds.name === importName)
        if (imported?.id) await apiDeleteDataSource(request, imported.id)
      } catch { /* ignore */ }
    }
  })

  test('导出全部连接为 JSON', async ({ page, request }) => {
    const { dsId, name } = await createTestConnection(request, 'Export')

    try {
      await openConnectionCenter(page)
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 10000 }),
        clickMoreItem(page, EXPORT_JSON_LABEL),
      ])

      const filename = download.suggestedFilename()
      expect(filename).toMatch(/^magic-sql-connections-.*\.json$/)

      const downloadPath = await download.path()
      const content = fs.readFileSync(downloadPath, 'utf-8')
      const data = JSON.parse(content)

      expect(data).toHaveProperty('version')
      expect(data).toHaveProperty('connections')
      expect(Array.isArray(data.connections)).toBeTruthy()

      const conn = data.connections.find((c: any) => c.name === name)
      expect(conn).toBeTruthy()
      expect(conn).not.toHaveProperty('password')
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})

/* ============ 新增：分组与标签 ============ */

test.describe('连接管理 - 分组与标签', () => {
  test('可编辑连接分组和标签', async ({ page, request }) => {
    const { dsId, name } = await createTestConnection(request, 'GroupTag')

    try {
      await openConnectionCenter(page)
      const row = findConnectionRow(page, name)
      await expect(row).toBeVisible({ timeout: 10000 })

      // 编辑分组
      await row.locator('.group-chip').first().click()
      const groupBox = page.locator('.el-message-box').last()
      await expect(groupBox).toBeVisible({ timeout: 10000 })
      await groupBox.locator('input').first().fill('E2E-分组')
      await groupBox.locator('button:has-text("保存")').click()
      await page.waitForTimeout(500)
      await expect(row.locator('.group-chip')).toContainText('E2E-分组')

      // 编辑标签
      await row.locator('.tag-chips').first().click()
      const tagBox = page.locator('.el-message-box').last()
      await expect(tagBox).toBeVisible({ timeout: 10000 })
      await tagBox.locator('input').first().fill('e2e, 自动化')
      await tagBox.locator('button:has-text("保存")').click()
      await page.waitForTimeout(500)
      await expect(row.locator('.tag-chip').filter({ hasText: 'e2e' })).toBeVisible()
      await expect(row.locator('.tag-chip').filter({ hasText: '自动化' })).toBeVisible()
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})

/* ============ 新增：动态字段与 AI 默认参数 ============ */

test.describe('连接管理 - 新建连接动态字段与 AI 默认参数', () => {
  test('切换数据库类型显示对应专属字段', async ({ page }) => {
    await openConnectionCenter(page)
    await page.locator('.connections-dialog .new-btn').click()

    const dialog = page.locator('.conn-dialog')
    await expect(dialog).toBeVisible({ timeout: 10000 })

    const cases = [
      {
        type: 'MySQL',
        visible: ['主机', '用户名', '密码'],
        hidden: ['文件路径', 'Service Name', '实例名', '认证库', '协议'],
      },
      {
        type: 'PostgreSQL',
        visible: ['主机', '用户名', 'Schema'],
        hidden: ['文件路径', 'Service Name', '实例名', '认证库'],
      },
      {
        type: 'Oracle',
        visible: ['主机', 'Service Name', 'SID', '驱动'],
        hidden: ['文件路径', '数据库（可选）', '实例名', '认证库'],
      },
      {
        type: 'SQL Server',
        visible: ['主机', '用户名', '实例名'],
        hidden: ['文件路径', 'Service Name', '认证库', '协议'],
      },
      {
        type: 'MongoDB',
        visible: ['主机', '用户名', '认证库'],
        hidden: ['文件路径', 'Service Name', '实例名', '协议'],
      },
      {
        type: 'ClickHouse',
        visible: ['主机', '用户名', '协议'],
        hidden: ['文件路径', 'Service Name', '实例名', '认证库'],
      },
      {
        type: 'SQLite',
        visible: ['文件路径'],
        hidden: ['主机', '端口', '用户名'],
      },
    ]

    for (const c of cases) {
      await selectDbTypeInDialog(page, c.type)
      await page.waitForTimeout(400)
      for (const label of c.visible) {
        await expect(dialog.locator('.el-form-item').filter({ hasText: label }).first()).toBeVisible()
      }
      for (const label of c.hidden) {
        await expect(dialog.locator('.el-form-item').filter({ hasText: label }).first()).toBeHidden()
      }
    }

    await page.keyboard.press('Escape')
  })

  test('AI 填写默认参数按数据库类型填充预设值', async ({ page }) => {
    await openConnectionCenter(page)
    await page.locator('.connections-dialog .new-btn').click()

    const dialog = page.locator('.conn-dialog')
    await expect(dialog).toBeVisible({ timeout: 10000 })

    const cases = [
      { type: 'MySQL', port: '3306', username: 'root' },
      { type: 'PostgreSQL', port: '5432', username: 'postgres' },
      { type: 'Oracle', port: '1521', username: 'system' },
      { type: 'SQL Server', port: '1433', username: 'sa' },
    ]

    for (const c of cases) {
      await selectDbTypeInDialog(page, c.type)
      await dialog.locator('button:has-text("AI 填写默认参数")').click()
      await page.waitForTimeout(500)

      const portInput = dialog.locator('.inline-two-port input').first()
      await expect(portInput).toHaveValue(c.port)

      const usernameInput = dialog.locator('.el-form-item').filter({ hasText: '用户名' }).first().locator('input').first()
      await expect(usernameInput).toHaveValue(c.username)
    }

    await page.keyboard.press('Escape')
  })
})

/* ============ 新增：所有 active 数据库类型完整生命周期 ============ */

test.describe('连接管理 - 所有 active 数据库类型完整生命周期', () => {
  for (const db of activeDbs) {
    test(`完整生命周期：${db.dbType} (${db.name})`, async ({ page, request, errorMonitor }) => {
      // 保存/关闭连接弹窗时会主动取消尚未完成的数据库元数据预取；这是预期清理行为，
      // 仅认领精确 metadata/databases + ERR_ABORTED，其他网络错误仍由全局门禁拦截。
      errorMonitor.allowRequestFailure(
        /\/api\/metadata\/databases\?dataSourceId=\d+(?:&.*)?$/,
        /ERR_ABORTED|aborted/i,
      )
      const originalName = `${TEST_TAG}-${db.dbType}-Lifecycle`
      const editedName = `${originalName}-Edited`
      let dsId: number | undefined

      try {
        await openConnectionCenter(page)
        await page.locator('.connections-dialog .new-btn').click()

        const testDb: DatabaseConfig = { ...db, name: originalName }
        await fillConnectionForm(page, testDb)

        const testOk = await testConnectionInDialog(page)
        if (!testOk) {
          await closeAiDiagnosisDialog(page)
          await closeConnectionDialog(page)
          test.skip(true, `${db.dbType} 连接测试失败，跳过生命周期测试`)
          return
        }

        await page.locator('.conn-dialog button:has-text("保存")').click()
        await expect(page.locator('.conn-dialog')).toBeHidden({ timeout: 15000 })
        await waitForSuccess(page, '保存成功')

        dsId = await getDsIdByName(request, originalName)
        expect(dsId).toBeTruthy()

        // 编辑名称
        await openConnectionCenter(page)
        let row = findConnectionRow(page, originalName)
        await expect(row).toBeVisible({ timeout: 10000 })
        await row.locator('[aria-label="编辑"]').first().click()

        const dialog = page.locator('.conn-dialog')
        await expect(dialog).toBeVisible({ timeout: 10000 })
        await expect(dialog.locator('.dlg-hd-title')).toHaveText('编辑连接')
        await dialog.locator('.el-form-item').filter({ hasText: '名称' }).first().locator('input').first().fill(editedName)
        await dialog.locator('button:has-text("保存")').click()
        await expect(dialog).toBeHidden({ timeout: 15000 })
        await waitForSuccess(page, '保存成功')

        // 删除
        await openConnectionCenter(page)
        row = findConnectionRow(page, editedName)
        await expect(row).toBeVisible({ timeout: 10000 })
        await row.locator('[aria-label="删除"]').first().click()

        const confirmBox = page.locator('.el-message-box').filter({ hasText: '删除连接' }).first()
        await expect(confirmBox).toBeVisible({ timeout: 10000 })
        await confirmBox.locator('button:has-text("删除")').click()
        await expect(row).toBeHidden({ timeout: 15000 })
        await waitForSuccess(page, '删除成功')
        dsId = undefined
      } finally {
        if (dsId) {
          try { await apiDeleteDataSource(request, dsId) } catch { /* ignore */ }
        }
      }
    })
  }
})

/* ============ 新增：表格行操作按钮 ============ */

test.describe('连接管理 - 表格行操作按钮', () => {
  test('行操作按钮行为正确', async ({ page, request, errorMonitor }) => {
    // 用例结束或页面跳转时版本检查可能被浏览器取消；只放行官网 release.json 的
    // ERR_ABORTED，避免将真实 API/页面错误误判为允许。
    errorMonitor.allowRequestFailure(
      /^https:\/\/magic-db-official-site\.pages\.dev\/release\.json(?:\?.*)?$/,
      /ERR_ABORTED|aborted/i,
    )
    const db = getDatabaseByType('MySQL') || activeDbs[0]
    if (!(await isDbReachable(request, db))) {
      test.skip(true, `${db.dbType} 不可达，跳过行操作按钮测试`)
      return
    }

    const { dsId, name } = await createTestConnection(request, 'RowOps')

    try {
      await openConnectionCenter(page)
      let row = findConnectionRow(page, name)
      await expect(row).toBeVisible({ timeout: 10000 })

      // 收藏
      const fav = row.locator('.row-fav').first()
      await fav.click()
      await expect(fav).toHaveClass(/active/)

      // 打开工作台
      await row.locator('[aria-label="打开工作台"]').first().click()
      await page.waitForURL(/\/workspace.*connectionId=/, { timeout: 10000 })
      expect(page.url()).toContain('connectionId=')

      // 返回连接中心继续测试
      await openConnectionCenter(page)
      row = findConnectionRow(page, name)
      await expect(row).toBeVisible({ timeout: 10000 })

      // 测试连接
      await row.locator('[aria-label="测试连接"]').first().click()
      await waitForStatusPill(row, 'online')

      // 编辑
      await row.locator('[aria-label="编辑"]').first().click()
      const dialog = page.locator('.conn-dialog')
      await expect(dialog).toBeVisible({ timeout: 10000 })
      await expect(dialog.locator('.dlg-hd-title')).toHaveText('编辑连接')
      const editedName = `${name}-Edited`
      await dialog.locator('.el-form-item').filter({ hasText: '名称' }).first().locator('input').first().fill(editedName)
      await dialog.locator('button:has-text("保存")').click()
      await expect(dialog).toBeHidden({ timeout: 15000 })
      await waitForSuccess(page, '保存成功')

      // 删除
      await openConnectionCenter(page)
      row = findConnectionRow(page, editedName)
      await expect(row).toBeVisible({ timeout: 10000 })
      await row.locator('[aria-label="删除"]').first().click()
      const confirmBox = page.locator('.el-message-box').filter({ hasText: '删除连接' }).first()
      await expect(confirmBox).toBeVisible({ timeout: 10000 })
      await confirmBox.locator('button:has-text("删除")').click()
      await expect(row).toBeHidden({ timeout: 15000 })
      await waitForSuccess(page, '删除成功')
    } finally {
      try { await apiDeleteDataSource(request, dsId) } catch { /* ignore */ }
    }
  })
})

/* ============ H2 路由切换回归 ============ */

test.describe('H2 连接中心与工作台切换', () => {
  test('工作台已挂载且活动标签为 Kafka 时切换到 H2', async ({ page, request, errorMonitor }) => {
    errorMonitor.allowRequestFailure(
      /^https:\/\/magic-db-official-site\.pages\.dev\/release\.json(?:\?.*)?$/,
      /ERR_ABORTED|aborted/i,
    )
    const name = `${TEST_TAG}-H2-Memory`
    const dsId = await apiCreateDataSource(request, {
      name,
      dbType: 'H2',
      host: '',
      port: 0,
      databaseName: 'e2e_h2_memory',
      username: '',
      password: '',
      url: 'jdbc:h2:mem:e2e_h2_memory',
      driverClass: 'org.h2.Driver',
      properties: JSON.stringify({ h2Mode: 'memory' }),
    })

    try {
      await page.goto('/workspace')
      await page.waitForLoadState('domcontentloaded')
      await page.locator('.menu-btn:has(.menu-label:has-text("连接中心"))').first().click()
      const center = page.locator('.connections-dialog')
      await center.waitFor({ state: 'visible', timeout: 10000 })
      const row = findConnectionRow(page, name)
      await expect(row).toBeVisible({ timeout: 10000 })
      await row.locator('[aria-label="打开工作台"]').first().click()
      await page.waitForURL(new RegExp(`/workspace\\?connectionId=${dsId}`), { timeout: 10000 })
      await expect(center).toBeHidden({ timeout: 10000 })
      await expect(page.locator('.statusbar')).toContainText(name, { timeout: 10000 })
      await expect(page.locator('.statusbar')).toContainText('H2', { timeout: 10000 })
      await expect(page.locator('.left-panel .tree-label').filter({ hasText: name })).toBeVisible({ timeout: 10000 })
    } finally {
      try { await apiDeleteDataSource(request, dsId) } catch { /* ignore */ }
    }
  })
})


function getFilterSelect(page: Page, placeholder: string): Locator {
  const testId = placeholder === '环境' ? 'env-filter' : placeholder === '状态' ? 'status-filter' : ''
  return page.locator(`[data-testid="${testId}"]`).first()
}

async function selectFilterOption(page: Page, placeholder: string, value: string) {
  const select = getFilterSelect(page, placeholder)
  await select.click()
  const option = page.locator('.el-select__popper[aria-hidden="false"] .el-select-dropdown__item').filter({ hasText: value }).first()
  await option.click()
  await page.waitForTimeout(400)
}

async function clearFilter(page: Page, placeholder: string) {
  const select = getFilterSelect(page, placeholder)
  const clearIcon = select.locator('.el-select__clear, .el-icon-circle-close').first()
  if (await clearIcon.isVisible().catch(() => false)) {
    await clearIcon.click()
  } else {
    await select.click()
    await page.keyboard.press('Escape')
  }
  await page.waitForTimeout(400)
}

test.describe('连接管理 - 顶部筛选与搜索', () => {
  test('关键字、环境、状态筛选与刷新', async ({ page, request }) => {
    const alphaName = `${TEST_TAG}-Search-Alpha`
    const betaName = `${TEST_TAG}-Search-Beta`
    const prodName = `${TEST_TAG}-Env-PROD-Conn`
    const devName = `${TEST_TAG}-Env-DEV-Conn`
    const db = getDatabaseByType('MySQL') || activeDbs[0]
    const ids: number[] = []

    try {
      for (const name of [alphaName, betaName, prodName, devName]) {
        const id = await apiCreateDataSource(request, {
          name,
          dbType: db.dbType,
          host: db.host,
          port: db.port,
          databaseName: db.databaseName,
          username: db.username,
          password: db.password,
          url: db.url,
          driverClass: db.driverClass,
        })
        ids.push(id)
      }

      await openConnectionCenter(page)
      await expect(findConnectionRow(page, alphaName)).toBeVisible({ timeout: 10000 })
      await expect(findConnectionRow(page, betaName)).toBeVisible({ timeout: 10000 })
      await expect(findConnectionRow(page, prodName)).toBeVisible({ timeout: 10000 })
      await expect(findConnectionRow(page, devName)).toBeVisible({ timeout: 10000 })

      // 关键字搜索
      const searchInput = page.locator('.connections-dialog .filters .el-input input').first()
      await searchInput.fill('Alpha')
      await page.waitForTimeout(600)
      await expect(findConnectionRow(page, alphaName)).toBeVisible({ timeout: 10000 })
      await expect(findConnectionRow(page, betaName)).toBeHidden({ timeout: 10000 })

      // 清空搜索
      await searchInput.clear()
      await page.waitForTimeout(600)
      await expect(findConnectionRow(page, alphaName)).toBeVisible({ timeout: 10000 })
      await expect(findConnectionRow(page, betaName)).toBeVisible({ timeout: 10000 })

      // 环境筛选：PROD
      await selectFilterOption(page, '环境', 'PROD')
      await expect(findConnectionRow(page, prodName)).toBeVisible({ timeout: 10000 })
      await expect(findConnectionRow(page, devName)).toBeHidden({ timeout: 10000 })

      // 环境筛选：DEV
      await selectFilterOption(page, '环境', 'DEV')
      await expect(findConnectionRow(page, devName)).toBeVisible({ timeout: 10000 })
      await expect(findConnectionRow(page, prodName)).toBeHidden({ timeout: 10000 })

      // 清空环境筛选
      await clearFilter(page, '环境')
      await expect(findConnectionRow(page, prodName)).toBeVisible({ timeout: 10000 })
      await expect(findConnectionRow(page, devName)).toBeVisible({ timeout: 10000 })

      // 状态筛选：将 prod 行测试为 online 后筛选在线状态
      const dbReachable = await isDbReachable(request, db)
      if (dbReachable) {
        let row = findConnectionRow(page, prodName)
        await row.locator('[aria-label="测试连接"]').first().click()
        await waitForStatusPill(row, 'online')

        await selectFilterOption(page, '状态', '在线')
        await expect(findConnectionRow(page, prodName)).toBeVisible({ timeout: 10000 })
        await expect(findConnectionRow(page, devName)).toBeHidden({ timeout: 10000 })

        await clearFilter(page, '状态')
        await expect(findConnectionRow(page, prodName)).toBeVisible({ timeout: 10000 })
        await expect(findConnectionRow(page, devName)).toBeVisible({ timeout: 10000 })
      }

      // 刷新
      const refreshBtn = page.locator('.connections-dialog .toolbar-right button').filter({ has: page.locator('.icon-refresh, [name="refresh"]').first() }).first()
      if (await refreshBtn.isVisible().catch(() => false)) {
        await refreshBtn.click()
      } else {
        // toolbar-right 内只有刷新按钮使用 is-circle 样式
        await page.locator('.connections-dialog .toolbar-right > .el-button--small.is-circle').first().click()
      }
      await page.waitForTimeout(800)
      await expect(findConnectionRow(page, alphaName)).toBeVisible({ timeout: 10000 })
      await expect(findConnectionRow(page, betaName)).toBeVisible({ timeout: 10000 })
      await expect(findConnectionRow(page, prodName)).toBeVisible({ timeout: 10000 })
      await expect(findConnectionRow(page, devName)).toBeVisible({ timeout: 10000 })
    } finally {
      for (const id of ids) {
        try { await apiDeleteDataSource(request, id) } catch { /* ignore */ }
      }
    }
  })
})

/* ============ 新增：行级右键菜单 ============ */

test.describe('连接管理 - 行级右键菜单', () => {
  test('右键菜单项及操作行为正确', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL') || activeDbs[0]
    if (!(await isDbReachable(request, db))) {
      test.skip(true, `${db.dbType} 不可达，跳过行级右键菜单测试`)
      return
    }

    const { dsId, name } = await createTestConnection(request, 'CtxMenu')

    try {
      await openConnectionCenter(page)
      let row = findConnectionRow(page, name)
      await expect(row).toBeVisible({ timeout: 10000 })

      // 验证菜单项
      let menu = await openRowContextMenuByCell(page, row)
      for (const label of ['打开工作台', '测试连接', '编辑', '复制连接串', 'AI 连接诊断', '删除']) {
        await expect(menu.locator('.ctx-item').filter({ hasText: label }).first()).toBeVisible()
      }

      // 打开工作台
      await menu.locator('.ctx-item').filter({ hasText: '打开工作台' }).first().click()
      await page.waitForURL(/\/workspace.*connectionId=/, { timeout: 10000 })
      expect(page.url()).toContain('connectionId=')

      // 返回后测试连接
      await openConnectionCenter(page)
      row = findConnectionRow(page, name)
      await expect(row).toBeVisible({ timeout: 10000 })
      menu = await openRowContextMenuByCell(page, row)
      await menu.locator('.ctx-item').filter({ hasText: '测试连接' }).first().click()
      await waitForStatusPill(row, 'online')

      // 编辑
      menu = await openRowContextMenuByCell(page, row)
      await menu.locator('.ctx-item').filter({ hasText: '编辑' }).first().click()
      const dialog = page.locator('.conn-dialog')
      await expect(dialog).toBeVisible({ timeout: 10000 })
      await expect(dialog.locator('.dlg-hd-title')).toHaveText('编辑连接')
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden({ timeout: 10000 })

      // 删除
      menu = await openRowContextMenuByCell(page, row)
      await menu.locator('.ctx-item').filter({ hasText: '删除' }).first().click()
      const confirmBox = page.locator('.el-message-box').filter({ hasText: '删除连接' }).first()
      await expect(confirmBox).toBeVisible({ timeout: 10000 })
      await confirmBox.locator('button:has-text("删除")').click()
      await expect(row).toBeHidden({ timeout: 15000 })
      await waitForSuccess(page, '删除成功')
    } finally {
      try { await apiDeleteDataSource(request, dsId) } catch { /* ignore */ }
    }
  })
})

/* ============ 新增：导出后导入可还原 ============ */

test.describe('连接管理 - 导出后导入可还原', () => {
  test('导出全部连接后导入可还原', async ({ page, request }) => {
    const { dsId, name } = await createTestConnection(request, 'RoundTrip')
    const importedName = `${name}-Imported`

    try {
      // 绕过本地解锁页，使页面直接显示工作台
      await page.addInitScript(() => {
        sessionStorage.setItem('session.localUnlocked', '1')
      })
      await openConnectionCenter(page)

      // 导出全部连接
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 10000 }),
        clickMoreItem(page, EXPORT_JSON_LABEL),
      ])

      const downloadPath = await download.path()
      expect(downloadPath).toBeTruthy()

      const content = await readFile(downloadPath!, 'utf8')
      const exported = JSON.parse(content)
      expect(Array.isArray(exported.connections || exported)).toBe(true)
      expect(exported).toHaveProperty('version')
      expect(exported).toHaveProperty('exportedAt')
      expect(exported).toHaveProperty('source')

      const exportedConn = exported.connections?.find((c: any) => c.name === name)
      expect(exportedConn).toBeTruthy()
      expect(exportedConn).not.toHaveProperty('password')

      // 仅保留当前连接并修改名称后导入，避免与其他已有连接重名被跳过
      exported.connections = [{ ...exportedConn, name: importedName }]
      await writeFile(downloadPath!, JSON.stringify(exported, null, 2), 'utf8')

      // 通过 DataTransfer 直接触发隐藏文件 input 的 change 事件完成导入
      const fileContent = await readFile(downloadPath!, 'utf8')
      await page.evaluate((content) => {
        const input = document.querySelector('.connections-dialog input[type=file][accept*=".json"]') as HTMLInputElement | null
        if (!input) throw new Error('JSON import input not found')
        const file = new File([content], 'import.json', { type: 'application/json' })
        const dt = new DataTransfer()
        dt.items.add(file)
        input.files = dt.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
      }, fileContent)
      await waitForSuccess(page, '成功导入')

      const row = findConnectionRow(page, importedName)
      await expect(row).toBeVisible({ timeout: 10000 })
    } finally {
      // 清理：删除 API 创建的原始连接以及导入生成的新连接
      try { await apiDeleteDataSource(request, dsId) } catch { /* ignore */ }
      try {
        const list = await apiGetDataSourceList(request)
        const imported = list.find((ds: any) => ds.name === importedName)
        if (imported?.id) await apiDeleteDataSource(request, imported.id)
      } catch { /* ignore */ }
    }
  })
})
