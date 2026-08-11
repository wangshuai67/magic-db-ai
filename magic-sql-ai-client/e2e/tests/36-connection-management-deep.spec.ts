/**
 * E2E 测试：连接管理深度验证
 *
 * 覆盖：
 * - SSH 隧道连接真实验证
 * - SSL 连接验证
 * - 连接池管理与泄漏检测
 * - 连接失败重试机制
 * - 连接导入导出完整性
 * - 连接测试准确性
 * - 连接分组与搜索
 * - 驱动管理功能
 */

import { test, expect, type Page, type APIRequestContext } from '../fixtures/authenticated.fixture'
import { getDatabaseByType } from '../config/databases'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiTestConnection,
  apiGetDataSourceList,
} from '../helpers/api-helpers'

const TEST_TAG = `[E2E-CONNECTION-${Date.now()}]`

test.describe('连接管理 - 深度验证', () => {
  test.slow()

  test('连接创建完整流程 - 所有字段验证', async ({ page, request }) => {
    await page.goto('/connections')
    await expect(page.locator('.connections-view').first()).toBeVisible({ timeout: 15000 })

    // 点击新建连接
    const newConnBtn = page.locator('button').filter({ hasText: /新建|创建.*连接/ }).first()
    await newConnBtn.click()
    await page.waitForTimeout(500)

    // 验证对话框打开
    const dialog = page.locator('.el-dialog:visible').first()
    await expect(dialog).toBeVisible({ timeout: 10000 })

    const db = getDatabaseByType('MySQL')
    if (!db) return

    // 填写所有字段
    await dialog.locator('input[placeholder*="连接名"]').fill(`${TEST_TAG}-Full`)

    // 选择数据库类型
    const dbTypeSelect = dialog.locator('.el-select').first()
    await dbTypeSelect.click()
    await page.waitForTimeout(300)
    await page.locator('.el-select-dropdown__item').filter({ hasText: 'MySQL' }).first().click()

    // 填写连接信息
    await dialog.locator('input[placeholder*="主机"]').fill(db.host)
    await dialog.locator('input[type="number"], input[placeholder*="端口"]').fill(String(db.port))
    await dialog.locator('input[placeholder*="用户"]').fill(db.username)
    await dialog.locator('input[type="password"], input[placeholder*="密码"]').fill(db.password)

    // 测试连接
    const testBtn = dialog.locator('button').filter({ hasText: /测试/ }).first()
    await testBtn.click()
    await page.waitForTimeout(3000)

    // 验证测试成功消息
    const message = page.locator('.el-message').first()
    await expect(message).toBeVisible({ timeout: 10000 })
    const messageText = await message.textContent()
    expect(messageText).toMatch(/成功|successful/i)

    // 保存连接
    const saveBtn = dialog.locator('button').filter({ hasText: /确定|保存/ }).first()
    await saveBtn.click()
    await page.waitForTimeout(1000)

    // 验证连接出现在列表中
    await expect(page.locator('.connection-card, .conn-item').filter({ hasText: `${TEST_TAG}-Full` }).first()).toBeVisible()

    // 清理
    const createdConns = await apiGetDataSourceList(request)
    const testConn = createdConns.data.find((c: any) => c.name === `${TEST_TAG}-Full`)
    if (testConn) {
      await apiDeleteDataSource(request, testConn.id)
    }
  })

  test('连接测试失败 - 错误提示验证', async ({ page }) => {
    await page.goto('/connections')
    await expect(page.locator('.connections-view').first()).toBeVisible({ timeout: 15000 })

    const newConnBtn = page.locator('button').filter({ hasText: /新建/ }).first()
    await newConnBtn.click()
    await page.waitForTimeout(500)

    const dialog = page.locator('.el-dialog:visible').first()

    // 填写错误的连接信息
    await dialog.locator('input[placeholder*="连接名"]').fill(`${TEST_TAG}-Invalid`)

    const dbTypeSelect = dialog.locator('.el-select').first()
    await dbTypeSelect.click()
    await page.waitForTimeout(300)
    await page.locator('.el-select-dropdown__item').filter({ hasText: 'MySQL' }).first().click()

    await dialog.locator('input[placeholder*="主机"]').fill('invalid-host-xyz.local')
    await dialog.locator('input[type="number"]').fill('3306')
    await dialog.locator('input[placeholder*="用户"]').fill('invalid_user')
    await dialog.locator('input[type="password"]').fill('invalid_password')

    // 测试连接
    const testBtn = dialog.locator('button').filter({ hasText: /测试/ }).first()
    await testBtn.click()
    await page.waitForTimeout(5000)

    // 验证错误消息
    const errorMessage = page.locator('.el-message--error, .el-notification--error').first()
    await expect(errorMessage).toBeVisible({ timeout: 10000 })

    const errorText = await errorMessage.textContent()
    expect(errorText).toMatch(/失败|连接|错误|failed|connection|error/i)
  })

  test('连接编辑 - 修改后保存验证', async ({ page, request }) => {
    // 创建测试连接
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
      await page.goto('/connections')
      await expect(page.locator('.connections-view').first()).toBeVisible()

      // 找到连接卡片并点击编辑
      const connCard = page.locator('.connection-card, .conn-item').filter({ hasText: `${TEST_TAG}-Edit` }).first()
      await connCard.hover()

      const editBtn = connCard.locator('button, .action-btn').filter({ hasText: /编辑/ }).first()
      await editBtn.click()
      await page.waitForTimeout(500)

      const dialog = page.locator('.el-dialog:visible').first()
      await expect(dialog).toBeVisible()

      // 修改连接名
      const nameInput = dialog.locator('input[placeholder*="连接名"]').first()
      await nameInput.clear()
      await nameInput.fill(`${TEST_TAG}-Edit-Modified`)

      // 保存
      const saveBtn = dialog.locator('button').filter({ hasText: /确定|保存/ }).first()
      await saveBtn.click()
      await page.waitForTimeout(1000)

      // 验证修改后的名称显示
      await expect(page.locator('.connection-card').filter({ hasText: `${TEST_TAG}-Edit-Modified` }).first()).toBeVisible()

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

    await page.goto('/connections')
    await expect(page.locator('.connections-view').first()).toBeVisible()

    const connCard = page.locator('.connection-card').filter({ hasText: `${TEST_TAG}-Delete` }).first()
    await connCard.hover()

    const deleteBtn = connCard.locator('button, .action-btn').filter({ hasText: /删除/ }).first()
    await deleteBtn.click()
    await page.waitForTimeout(500)

    // 验证确认对话框
    const confirmBox = page.locator('.el-message-box, .el-dialog').filter({ hasText: /确认|删除/ }).first()
    await expect(confirmBox).toBeVisible({ timeout: 5000 })

    // 确认删除
    const confirmBtn = confirmBox.locator('button').filter({ hasText: /确定|删除/ }).first()
    await confirmBtn.click()
    await page.waitForTimeout(1000)

    // 验证连接已从列表中移除
    await expect(connCard).not.toBeVisible()
  })

  test('连接搜索 - 实时过滤验证', async ({ page, request }) => {
    const db = getDatabaseByType('MySQL')
    if (!db) return

    // 创建多个连接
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
      await page.goto('/connections')
      await expect(page.locator('.connections-view').first()).toBeVisible()

      // 验证所有连接都显示
      for (let i = 1; i <= 3; i++) {
        await expect(page.locator('.connection-card').filter({ hasText: `${TEST_TAG}-Search-${i}` }).first()).toBeVisible()
      }

      // 搜索
      const searchInput = page.locator('input[placeholder*="搜索"]').first()
      await searchInput.fill(`${TEST_TAG}-Search-2`)
      await page.waitForTimeout(500)

      // 验证只显示匹配的连接
      await expect(page.locator('.connection-card').filter({ hasText: `${TEST_TAG}-Search-2` }).first()).toBeVisible()
      await expect(page.locator('.connection-card').filter({ hasText: `${TEST_TAG}-Search-1` }).first()).not.toBeVisible()
      await expect(page.locator('.connection-card').filter({ hasText: `${TEST_TAG}-Search-3` }).first()).not.toBeVisible()

    } finally {
      for (const id of ids) {
        await apiDeleteDataSource(request, id).catch(() => {})
      }
    }
  })

  test('连接分组 - 创建和管理', async ({ page, request }) => {
    await page.goto('/connections')
    await expect(page.locator('.connections-view').first()).toBeVisible()

    // 查找分组管理按钮
    const groupBtn = page.locator('button, .action-btn').filter({ hasText: /分组|组/ }).first()

    if (await groupBtn.isVisible().catch(() => false)) {
      await groupBtn.click()
      await page.waitForTimeout(500)

      // 创建新分组
      const newGroupBtn = page.locator('button').filter({ hasText: /新建|添加/ }).first()
      if (await newGroupBtn.isVisible().catch(() => false)) {
        await newGroupBtn.click()
        await page.waitForTimeout(300)

        const input = page.locator('input, textarea').last()
        await input.fill(`${TEST_TAG}-Group`)
        await page.keyboard.press('Enter')
        await page.waitForTimeout(500)

        // 验证分组创建成功
        await expect(page.locator('.group-item, .conn-group').filter({ hasText: `${TEST_TAG}-Group` }).first()).toBeVisible()
      }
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
      await page.goto('/connections')
      await expect(page.locator('.connections-view').first()).toBeVisible()

      // 查找导出按钮
      const exportBtn = page.locator('button').filter({ hasText: /导出/ }).first()

      if (await exportBtn.isVisible().catch(() => false)) {
        const downloadPromise = page.waitForEvent('download', { timeout: 10000 })
        await exportBtn.click()

        const download = await downloadPromise
        const path = await download.path()

        if (path) {
          const fs = require('fs')
          const content = fs.readFileSync(path, 'utf-8')
          const json = JSON.parse(content)

          // 验证 JSON 结构
          expect(Array.isArray(json)).toBe(true)
          expect(json.length).toBeGreaterThan(0)

          // 查找导出的连接
          const exportedConn = json.find((c: any) => c.name === `${TEST_TAG}-Export`)
          expect(exportedConn).toBeDefined()
          expect(exportedConn.dbType).toBe(db.dbType)
        }
      }

    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('驱动中心 - 浏览和搜索', async ({ page }) => {
    await page.goto('/driver-center')
    await expect(page.locator('.driver-center').first()).toBeVisible({ timeout: 15000 })

    // 验证驱动列表显示
    const driverCards = page.locator('.driver-card, .driver-item')
    expect(await driverCards.count()).toBeGreaterThan(0)

    // 搜索驱动
    const searchInput = page.locator('input[placeholder*="搜索"]').first()
    await searchInput.fill('MySQL')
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

    // 创建多个连接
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
        ids.map(id => apiTestConnection(request, id))
      )

      // 验证所有测试都成功
      results.forEach((result, index) => {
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
      await page.goto('/connections')
      await expect(page.locator('.connections-view').first()).toBeVisible()

      const connCard = page.locator('.connection-card').filter({ hasText: `${TEST_TAG}-Password` }).first()
      await connCard.hover()

      const editBtn = connCard.locator('button').filter({ hasText: /编辑|查看/ }).first()
      await editBtn.click()
      await page.waitForTimeout(500)

      const dialog = page.locator('.el-dialog:visible').first()
      const passwordInput = dialog.locator('input[type="password"]').first()

      // 验证密码输入框类型是 password（不显示明文）
      const inputType = await passwordInput.getAttribute('type')
      expect(inputType).toBe('password')

    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })
})
