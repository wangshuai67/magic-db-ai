/**
 * 连接管理 - 深度验证（2026-09-11 按新版连接中心 UI 重写）
 *
 * 连接中心已从卡片流改版为表格视图（1989ac9）：
 * - 工具栏：搜索（"搜索连接名称/主机"）、环境/状态筛选、批量测试/移动分组/批量删除、
 *   刷新、导入连接（下拉内含"导出连接 JSON（不含凭据）"）、新建连接。
 * - 表格行内操作带 data-testid：row-open-workbench / row-test / row-edit / row-duplicate / row-delete。
 * - 新建/编辑对话框：左栏数据库类型选择（MySQL 为默认类型），右栏表单按 label+placeholder 定位，
 *   凭据字段带 data-testid（generic-username-field / generic-password-field），底部 测试连接/取消/保存。
 * - 分组：勾选行 → 移动分组 → ElMessageBox.prompt 输入分组路径。
 */

import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiGetDataSourceList,
  apiTestConnection,
} from '../helpers/api-helpers'
import { getDatabaseByType } from '../config/databases'

const TEST_TAG = `[E2E-CONNECTION-${Date.now()}]`

async function connectionsReady(page: Page) {
  await page.goto('/connections')
  await expect(page.locator('[data-testid="connection-toolbar"]')).toBeVisible({ timeout: 15000 })
}

function connRow(page: Page, name: string) {
  return page.locator('tbody tr').filter({ hasText: name }).first()
}

function formInput(dialog: ReturnType<Page['locator']>, placeholder: string) {
  return dialog.locator(`input[placeholder*="${placeholder}"]`).first()
}

async function fillConnectionForm(
  page: Page,
  dialog: ReturnType<Page['locator']>,
  fields: { name: string; host: string; port: number; username: string; password: string },
) {
  await formInput(dialog, '生产主库').fill(fields.name)
  // 主机占位符为 "例如 192.0.2.10 或 db.example.com"
  await formInput(dialog, '192.0.2.10').fill(fields.host)
  // 端口占位符恰为默认端口文本（MySQL 为 3306）
  await dialog.locator(`input[placeholder="${fields.port}"]`).first().fill(String(fields.port))
  await dialog.locator('[data-testid="generic-username-field"] input').first().fill(fields.username)
  await dialog.locator('[data-testid="generic-password-field"] input').first().fill(fields.password)
}

test.describe('连接管理 - 深度验证', () => {
  test.slow()

  test('连接创建完整流程 - 所有字段验证', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL')
    if (!db) return

    await connectionsReady(page)

    await page.getByRole('button', { name: '新建连接' }).click()
    const dialog = page.locator('.el-dialog:visible').first()
    await expect(dialog).toBeVisible({ timeout: 10000 })
    // 新建对话框默认选中 MySQL
    await expect(dialog).toContainText('当前类型：MySQL')

    await fillConnectionForm(page, dialog, {
      name: `${TEST_TAG}-Full`,
      host: db.host,
      port: db.port,
      username: db.username,
      password: db.password,
    })

    // 测试连接（对话框底部按钮）。成功反馈是 ElNotification（标题「连接测试通过」）。
    await dialog.getByRole('button', { name: '测试连接' }).click()
    await expect(page.locator('.el-notification').filter({ hasText: '连接测试通过' }).first(), '测试连接应成功').toBeVisible({ timeout: 30000 })

    // 保存连接
    await dialog.getByRole('button', { name: '保存' }).click()
    await expect(dialog).not.toBeVisible({ timeout: 10000 })

    // 验证连接出现在表格中
    await expect(connRow(page, `${TEST_TAG}-Full`)).toBeVisible({ timeout: 10000 })

    // 清理
    const createdConns = await apiGetDataSourceList(request)
    const testConn = createdConns.find((c) => c.name === `${TEST_TAG}-Full`)
    if (testConn?.id) {
      await apiDeleteDataSource(request, testConn.id)
    }
  })

  test('连接测试失败 - 错误提示验证', async ({ page }) => {
    await connectionsReady(page)

    await page.getByRole('button', { name: '新建连接' }).click()
    const dialog = page.locator('.el-dialog:visible').first()
    await expect(dialog).toBeVisible({ timeout: 10000 })

    await fillConnectionForm(page, dialog, {
      name: `${TEST_TAG}-Invalid`,
      host: 'invalid-host-xyz.local',
      port: 3306,
      username: 'invalid_user',
      password: 'invalid_password',
    })

    await dialog.getByRole('button', { name: '测试连接' }).click()

    // 失败反馈由请求拦截器以 ElNotification 弹出（带诊断详情），DNS 失败可能需要数十秒。
    const errorMessage = page.locator('.el-notification').filter({ hasText: /失败|错误|无法/i }).first()
    await expect(errorMessage).toBeVisible({ timeout: 45000 })
  })

  test('连接编辑 - 修改后保存验证', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL')
    if (!db) return

    const dsId = await apiCreateDataSource(request, {
      name: `${TEST_TAG}-Edit`,
      dbType: db.dbType,
      host: db.host,
      port: db.port,
      databaseName: db.databaseName,
      username: db.username,
      password: db.password,
    })

    try {
      await connectionsReady(page)

      const row = connRow(page, `${TEST_TAG}-Edit`)
      await expect(row).toBeVisible({ timeout: 10000 })
      await row.locator('[data-testid="row-edit"]').click()

      const dialog = page.locator('.el-dialog:visible').first()
      await expect(dialog).toBeVisible({ timeout: 10000 })

      // 修改连接名
      const nameInput = formInput(dialog, '生产主库')
      await nameInput.fill(`${TEST_TAG}-Edit-Modified`)

      await dialog.getByRole('button', { name: '保存' }).click()
      await expect(dialog).not.toBeVisible({ timeout: 10000 })

      // 验证修改后的名称显示
      await expect(connRow(page, `${TEST_TAG}-Edit-Modified`)).toBeVisible({ timeout: 10000 })
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('连接删除 - 确认对话框验证', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL')
    if (!db) return

    const dsId = await apiCreateDataSource(request, {
      name: `${TEST_TAG}-Delete`,
      dbType: db.dbType,
      host: db.host,
      port: db.port,
      databaseName: db.databaseName,
      username: db.username,
      password: db.password,
    })

    await connectionsReady(page)

    const row = connRow(page, `${TEST_TAG}-Delete`)
    await expect(row).toBeVisible({ timeout: 10000 })
    await row.locator('[data-testid="row-delete"]').click()

    // 验证确认对话框
    const confirmBox = page.locator('.el-message-box, .el-dialog').filter({ hasText: /确认|删除/ }).first()
    await expect(confirmBox).toBeVisible({ timeout: 5000 })

    // 确认删除
    await confirmBox.getByRole('button', { name: /确定|删除/ }).first().click()

    // 验证连接已从列表中移除
    await expect(connRow(page, `${TEST_TAG}-Delete`)).toHaveCount(0, { timeout: 10000 })
    await apiDeleteDataSource(request, dsId).catch(() => {})
  })

  test('连接搜索 - 实时过滤验证', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL')
    if (!db) return

    const ids: number[] = []
    for (let i = 1; i <= 3; i++) {
      const id = await apiCreateDataSource(request, {
        name: `${TEST_TAG}-Search-${i}`,
        dbType: db.dbType,
        host: db.host,
        port: db.port,
        databaseName: db.databaseName,
        username: db.username,
        password: db.password,
      })
      ids.push(id)
    }

    try {
      await connectionsReady(page)

      // 验证所有连接都显示
      for (let i = 1; i <= 3; i++) {
        await expect(connRow(page, `${TEST_TAG}-Search-${i}`)).toBeVisible({ timeout: 10000 })
      }

      // 搜索
      await page.getByPlaceholder('搜索连接名称/主机').fill(`${TEST_TAG}-Search-2`)
      await page.waitForTimeout(500)

      // 验证只显示匹配的连接（过滤后其余行从 DOM 移除）
      await expect(connRow(page, `${TEST_TAG}-Search-2`)).toBeVisible({ timeout: 10000 })
      await expect(connRow(page, `${TEST_TAG}-Search-1`)).toHaveCount(0)
      await expect(connRow(page, `${TEST_TAG}-Search-3`)).toHaveCount(0)
    } finally {
      for (const id of ids) {
        await apiDeleteDataSource(request, id).catch(() => {})
      }
    }
  })

  test('连接分组 - 创建和管理', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL')
    if (!db) return

    const dsId = await apiCreateDataSource(request, {
      name: `${TEST_TAG}-Group`,
      dbType: db.dbType,
      host: db.host,
      port: db.port,
      databaseName: db.databaseName,
      username: db.username,
      password: db.password,
    })

    try {
      await connectionsReady(page)

      const row = connRow(page, `${TEST_TAG}-Group`)
      await expect(row).toBeVisible({ timeout: 10000 })

      // 勾选行 → 移动分组（未勾选时按钮禁用）
      const moveBtn = page.getByRole('button', { name: '移动分组' })
      await expect(moveBtn).toBeDisabled()
      await row.locator('.el-checkbox').first().click()
      await expect(moveBtn).toBeEnabled()
      await moveBtn.click()

      // ElMessageBox.prompt 输入分组路径（产品限制分组名 ≤ 32 字符，TEST_TAG 全长会超限）
      const prompt = page.locator('.el-message-box').filter({ hasText: '批量移动分组' })
      await expect(prompt).toBeVisible({ timeout: 5000 })
      const groupName = `e2e-grp-${Date.now().toString(36)}`
      await prompt.locator('input').fill(groupName)
      await prompt.getByRole('button', { name: '移动' }).click()
      await expect(prompt).not.toBeVisible({ timeout: 10000 })

      // 验证行内分组单元格显示分组名
      await expect(row).toContainText(groupName, { timeout: 10000 })
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('连接导出 - JSON 格式验证', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL')
    if (!db) return

    const dsId = await apiCreateDataSource(request, {
      name: `${TEST_TAG}-Export`,
      dbType: db.dbType,
      host: db.host,
      port: db.port,
      databaseName: db.databaseName,
      username: db.username,
      password: db.password,
    })

    try {
      await connectionsReady(page)
      await expect(connRow(page, `${TEST_TAG}-Export`)).toBeVisible({ timeout: 10000 })

      // 导出在「导入连接」下拉菜单内
      await page.getByRole('button', { name: '导入连接' }).click()
      const exportItem = page.locator('.el-dropdown-menu__item').filter({ hasText: '导出连接 JSON' }).first()
      await expect(exportItem).toBeVisible({ timeout: 5000 })

      const downloadPromise = page.waitForEvent('download', { timeout: 15000 })
      await exportItem.click()

      const download = await downloadPromise
      const path = await download.path()

      const fs = await import('fs')
      const content = fs.readFileSync(path!, 'utf-8')
      const json = JSON.parse(content)

      // 导出格式为 { version, exportedAt, source, connections: [...] }
      expect(json.version).toBe(1)
      expect(Array.isArray(json.connections)).toBe(true)
      expect(json.connections.length).toBeGreaterThan(0)

      // 查找导出的连接
      const exportedConn = json.connections.find((c: { name?: string }) => c.name === `${TEST_TAG}-Export`)
      expect(exportedConn).toBeDefined()
      expect(exportedConn.dbType).toBe(db.dbType)
      // 导出声明「不含凭据」：密码字段不得出现明文
      expect(String(exportedConn.password ?? '')).not.toContain(db.password)
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('驱动中心 - 浏览和搜索', async ({ page }) => {
    await page.goto('/driver-center')
    await expect(page.locator('.driver-center-page').first()).toBeVisible({ timeout: 15000 })

    // 驱动卡片由 /api/drivers 异步渲染，先等第一张卡片出现再计数
    const driverCards = page.locator('.driver-card, .driver-item')
    await expect(driverCards.first(), '驱动中心必须渲染驱动卡片').toBeVisible({ timeout: 15000 })
    expect(await driverCards.count()).toBeGreaterThan(0)

    // 搜索驱动
    await page.getByPlaceholder(/搜索名称.*类名.*分类/).fill('MySQL')
    await page.waitForTimeout(500)

    // 验证过滤结果
    const filteredCards = page.locator('.driver-card:visible')
    const firstCard = filteredCards.first()
    const cardText = await firstCard.textContent()
    expect(cardText).toContain('MySQL')
  })

  test('连接测试并发 - 多个连接同时测试', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL')
    if (!db) return

    const ids: number[] = []
    for (let i = 1; i <= 3; i++) {
      const id = await apiCreateDataSource(request, {
        name: `${TEST_TAG}-Concurrent-${i}`,
        dbType: db.dbType,
        host: db.host,
        port: db.port,
        databaseName: db.databaseName,
        username: db.username,
        password: db.password,
      })
      ids.push(id)
    }

    try {
      // 同时测试所有连接
      const results = await Promise.all(
        ids.map(id => apiTestConnection(request, id)),
      )

      // 验证所有测试都成功
      results.forEach((result) => {
        expect(result).toBe(true)
      })
    } finally {
      for (const id of ids) {
        await apiDeleteDataSource(request, id).catch(() => {})
      }
    }
  })

  test('连接密码加密 - 查看不显示明文', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL')
    if (!db) return

    const dsId = await apiCreateDataSource(request, {
      name: `${TEST_TAG}-Password`,
      dbType: db.dbType,
      host: db.host,
      port: db.port,
      databaseName: db.databaseName,
      username: db.username,
      password: 'TestPassword123!',
    })

    try {
      await connectionsReady(page)

      const row = connRow(page, `${TEST_TAG}-Password`)
      await expect(row).toBeVisible({ timeout: 10000 })
      await row.locator('[data-testid="row-edit"]').click()

      const dialog = page.locator('.el-dialog:visible').first()
      await expect(dialog).toBeVisible({ timeout: 10000 })

      // 验证密码输入框类型是 password（不显示明文）
      const passwordInput = dialog.locator('input[type="password"]').first()
      await expect(passwordInput).toBeVisible({ timeout: 5000 })
      const inputType = await passwordInput.getAttribute('type')
      expect(inputType).toBe('password')
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})
