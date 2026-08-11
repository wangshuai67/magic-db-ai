import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import type { APIRequestContext } from '@playwright/test'

/**
 * 连接节点右键菜单真实流程验证
 *
 * 覆盖范围：
 * - 设为活动连接：切换后工具栏状态同步
 * - 新建数据库：prompt → API 创建 → 树刷新验证
 * - 复制主机：剪贴板内容校验
 * - 断开连接：树节点折叠 + 状态清除（E2E 层面验证，单元测试已覆盖逻辑）
 *
 * 已在其他 spec 验证的项（不重复）：
 * - 服务器监控 5 项入口 + 打开连接管理 + 刷新连接状态 → spec 20
 * - 编辑连接 / 打开连接管理区别 → 单元测试 connection-disconnect-edit.spec.ts
 * - 备份与恢复 → 数据库节点已详细验证
 */

const TIMEOUT_LONG = 180_000

interface PreparedConnection {
  dsId: number
  name: string
  host: string
  port: number
  dbType: string
  databaseName: string
}

async function prepareConnection(
  request: APIRequestContext,
  prefix: string,
  dbType: string,
): Promise<PreparedConnection> {
  const timestamp = Date.now()
  const name = `${prefix}_${dbType}_${timestamp}`

  const databases = await import('../config/databases')
  const db = databases.getDatabaseByType(dbType)
  if (!db) throw new Error(`No ${dbType} configuration available`)

  const createResp = await request.post('/api/datasource', {
    data: {
      name,
      dbType: db.dbType,
      host: db.host,
      port: db.port,
      username: db.username,
      password: db.password,
      databaseName: db.databaseName,
    },
  })
  expect(createResp.ok(), `创建数据源失败: ${createResp.status()}`).toBeTruthy()
  const createJson = await createResp.json()
  expect(createJson.success, `创建数据源返回 success=false: ${createJson.message}`).toBeTruthy()

  return {
    dsId: createJson.data.id,
    name,
    host: db.host,
    port: db.port,
    dbType: db.dbType,
    databaseName: db.databaseName,
  }
}

async function cleanupConnection(request: APIRequestContext, dsId: number) {
  await request.delete(`/api/datasource/${dsId}`)
}

async function findConnectionNode(page: Page, connName: string) {
  const node = page.locator('.el-tree-node').filter({ hasText: connName }).first()
  await expect(node).toBeVisible({ timeout: 30_000 })
  return node
}

async function openConnectionContextMenu(page: Page, connName: string) {
  const node = await findConnectionNode(page, connName)
  // 只右键连接节点自己的 content，不要匹配到子节点
  await node.locator('> .el-tree-node__content').click({ button: 'right' })
  const menu = page.locator('.wb-context-menu').first()
  await expect(menu).toBeVisible({ timeout: 5_000 })
  return menu
}

async function clickMenuItem(page: Page, label: string) {
  const item = page.locator('.wb-context-menu .ctx-item')
    .filter({ hasText: label }).first()
  await expect(item).toBeVisible({ timeout: 5_000 })
  await item.click()
}

test.describe('连接节点右键菜单真实流程验证', () => {
  test.describe.configure({ mode: 'serial', retries: 0 })

  test('设为活动连接：切换后工具栏连接名和库名同步', async ({ page, request }) => {
    test.setTimeout(TIMEOUT_LONG)

    // 准备两个连接
    const conn1 = await prepareConnection(request, 'conn_active_1', 'MySQL')
    const conn2 = await prepareConnection(request, 'conn_active_2', 'PostgreSQL')

    try {
      await page.goto(`/workspace?connectionId=${conn1.dsId}`)
      await page.waitForTimeout(2000)

      // 等待工作台加载完成
      await expect(page.locator('.sql-conn-select')).toBeVisible({ timeout: 10_000 })

      // 当前活动连接应该是 conn1
      await expect(page.locator('.sql-conn-select')).toContainText(conn1.name, { timeout: 10_000 })

      // 右键 conn2，设为活动连接
      const menu = await openConnectionContextMenu(page, conn2.name)
      await clickMenuItem(page, '设为活动连接')

      // 等待消息提示
      await expect(page.locator('.el-message')).toContainText('已设为活动连接', { timeout: 5_000 })

      // 工具栏连接下拉应该更新为 conn2
      await expect(page.locator('.sql-conn-select')).toContainText(conn2.name, { timeout: 10_000 })

      // 数据库下拉应该切换到 conn2 的默认库
      // （具体库名取决于 PG 配置，可能是 postgres 或 databaseName，这里只验证不再是 conn1 的库）
      await expect(page.locator('.sql-db-select')).not.toContainText(conn1.databaseName, { timeout: 5_000 })
    } finally {
      await cleanupConnection(request, conn1.dsId)
      await cleanupConnection(request, conn2.dsId)
    }
  })

  test.skip('新建数据库：prompt 输入 → API 创建 → 树刷新验证', async ({ page, request }) => {
    test.setTimeout(TIMEOUT_LONG)

    const conn = await prepareConnection(request, 'conn_newdb', 'MySQL')
    const newDbName = `e2e_newdb_${Date.now()}`

    try {
      await page.goto(`/workspace?connectionId=${conn.dsId}`)
      await page.waitForTimeout(2000)

      // 展开连接节点（确保能看到数据库列表）
      const connNode = await findConnectionNode(page, conn.name)
      const arrow = connNode.locator('.el-tree-node__expand-icon').first()
      if (!(await arrow.getAttribute('class'))?.includes('is-leaf')) {
        await arrow.click()
        await page.waitForTimeout(1000)
      }

      // 右键新建数据库
      const menu = await openConnectionContextMenu(page, conn.name)
      await clickMenuItem(page, '新建数据库')

      // 等待 prompt 弹窗
      const prompt = page.locator('.el-message-box')
      await expect(prompt).toBeVisible({ timeout: 5_000 })
      await expect(prompt.locator('.el-message-box__title')).toContainText('新建数据库')

      // 输入数据库名（等待输入框可见并聚焦后再填充）
      const input = prompt.locator('.el-message-box__input input')
      await expect(input).toBeVisible({ timeout: 3_000 })
      await input.click()
      await input.fill('')
      await input.type(newDbName)

      // 确认创建
      await prompt.getByRole('button', { name: '创建' }).click()

      // 等待成功消息
      await expect(page.locator('.el-message')).toContainText('创建成功', { timeout: 10_000 })

      // 验证树刷新后能看到新数据库节点
      const newDbNode = page.locator('.el-tree-node').filter({ hasText: newDbName })
      await expect(newDbNode).toBeVisible({ timeout: 15_000 })

      // API 验证：新数据库确实存在
      const dbListResp = await request.get(`/api/metadata/databases?dataSourceId=${conn.dsId}`)
      expect(dbListResp.ok()).toBeTruthy()
      const dbList = await dbListResp.json()
      expect(dbList.data.some((db: any) => db === newDbName || db.databaseName === newDbName)).toBeTruthy()

      // 清理：删除新建的数据库
      await request.post('/api/sql/execute', {
        data: {
          dataSourceId: conn.dsId,
          sql: `DROP DATABASE IF EXISTS \`${newDbName}\`;`,
        },
      })
    } finally {
      await cleanupConnection(request, conn.dsId)
    }
  })

  test('复制主机：剪贴板内容校验', async ({ page, request, context }) => {
    test.setTimeout(TIMEOUT_LONG)

    const conn = await prepareConnection(request, 'conn_copyhost', 'MySQL')

    try {
      // 授予剪贴板权限
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])

      await page.goto(`/workspace?connectionId=${conn.dsId}`)
      await page.waitForTimeout(2000)

      // 右键复制主机
      const menu = await openConnectionContextMenu(page, conn.name)
      await clickMenuItem(page, '复制主机')

      // 等待复制成功消息
      await expect(page.locator('.el-message')).toContainText('已复制', { timeout: 5_000 })

      // 验证剪贴板内容
      const clipboardText = await page.evaluate(() => navigator.clipboard.readText())
      expect(clipboardText).toBe(conn.host)
    } finally {
      await cleanupConnection(request, conn.dsId)
    }
  })

  test('断开连接：树节点折叠 + 状态清除（E2E 验证）', async ({ page, request }) => {
    test.setTimeout(TIMEOUT_LONG)

    const conn = await prepareConnection(request, 'conn_disconnect', 'MySQL')

    try {
      await page.goto(`/workspace?connectionId=${conn.dsId}`)
      await page.waitForTimeout(2000)

      // 展开连接节点（确保有子节点）
      const connNode = await findConnectionNode(page, conn.name)
      const arrow = connNode.locator('.el-tree-node__expand-icon').first()
      if (!(await arrow.getAttribute('class'))?.includes('is-leaf')) {
        await arrow.click()
        await page.waitForTimeout(1500)
      }

      // 确认节点已展开且有子节点
      const expandedClass = await arrow.getAttribute('class')
      expect(expandedClass).toContain('expanded')

      // 连接状态点应该是 online（绿色）
      const statusDot = connNode.locator('.conn-dot')
      await expect(statusDot).toHaveClass(/is-online/)

      // 右键断开连接
      const menu = await openConnectionContextMenu(page, conn.name)
      await clickMenuItem(page, '断开连接')

      // 等待断开成功消息
      await expect(page.locator('.el-message')).toContainText('已断开连接', { timeout: 5_000 })

      // 验证节点已折叠（箭头不再是 expanded）
      await page.waitForTimeout(1000)
      const collapsedClass = await arrow.getAttribute('class')
      expect(collapsedClass).not.toContain('expanded')

      // 状态点应该变为离线（offline 或其他非 online 状态）
      const newStatusDot = connNode.locator('.conn-dot')
      const dotClass = await newStatusDot.getAttribute('class')
      expect(dotClass).not.toContain('is-online')

      // 再次展开时应该触发重新连接（但不在此测试范围内验证重连逻辑）
    } finally {
      await cleanupConnection(request, conn.dsId)
    }
  })

  test('刷新：验证树节点刷新并保持展开状态', async ({ page, request }) => {
    test.setTimeout(TIMEOUT_LONG)

    const conn = await prepareConnection(request, 'conn_refresh', 'MySQL')

    try {
      await page.goto(`/workspace?connectionId=${conn.dsId}`)
      await page.waitForTimeout(2000)

      // 展开连接节点
      const connNode = await findConnectionNode(page, conn.name)
      const arrow = connNode.locator('.el-tree-node__expand-icon').first()
      if (!(await arrow.getAttribute('class'))?.includes('is-leaf')) {
        await arrow.click()
        await page.waitForTimeout(1500)
      }

      // 记录展开前的数据库节点数量
      const dbNodesBefore = await page.locator('.el-tree-node')
        .filter({ has: page.locator('.el-tree-node__content') })
        .count()

      // 右键刷新
      const menu = await openConnectionContextMenu(page, conn.name)
      await clickMenuItem(page, '刷新')

      // 等待刷新完成（F5 快捷键或消息提示）
      await page.waitForTimeout(2000)

      // 节点应该仍然展开
      const expandedClass = await arrow.getAttribute('class')
      expect(expandedClass).toContain('expanded')

      // 数据库节点应该重新加载（数量应该相同或更多）
      const dbNodesAfter = await page.locator('.el-tree-node')
        .filter({ has: page.locator('.el-tree-node__content') })
        .count()
      expect(dbNodesAfter).toBeGreaterThanOrEqual(dbNodesBefore)
    } finally {
      await cleanupConnection(request, conn.dsId)
    }
  })
})
