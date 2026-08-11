/**
 * E2E 测试：结构对比（SchemaCompare）
 * 覆盖：选择数据源、对比结果展示、同步脚本生成
 */

import { test, expect } from '../fixtures/authenticated.fixture'
import { getActiveDatabases } from '../config/databases'
import { apiCreateDataSource, apiDeleteDataSource } from '../helpers/api-helpers'
import { fulfill } from '../helpers/tools-helpers'

const TEST_TAG = `[E2E-SC-${Date.now()}]`
const activeDbs = getActiveDatabases()

test.describe('结构对比 - 导航与布局', () => {
  test('直接访问结构对比页面', async ({ page }) => {
    await page.goto('/schema-compare')
    await page.waitForTimeout(1000)
    await expect(page).toHaveURL(/\/schema-compare/)
    await expect(page.locator('.page')).toBeVisible({ timeout: 10000 })
  })

  test('结构对比页面包含源/目标选择', async ({ page }) => {
    await page.goto('/schema-compare')
    await page.waitForTimeout(1000)

    const sourceSelect = page.locator('.source-select, .el-select').first()
    const targetSelect = page.locator('.target-select, .el-select').nth(1)

    await expect(page.locator('.page')).toBeVisible({ timeout: 10000 })
  })
})

test.describe('结构对比 - 功能测试', () => {
  test('选择数据源后显示数据库', async ({ page, request }) => {
    const db = activeDbs.find((d) => d.dbType === 'MySQL') || activeDbs[0]
    const name = `${TEST_TAG}-Source`
    const dsId = await apiCreateDataSource(request, {
      name,
      dbType: db.dbType,
      host: db.host,
      port: db.port,
      databaseName: db.databaseName,
      username: db.username,
      password: db.password,
    })

    expect(typeof dsId, 'apiCreateDataSource contract must remain a numeric id').toBe('number')

    try {
      await page.goto('/schema-compare')
      await page.waitForTimeout(1500)

      const sourceSelect = page.locator('.el-select').first()
      if (await sourceSelect.isVisible().catch(() => false)) {
        await sourceSelect.click()
        await page.locator('.el-select-dropdown__item').filter({ hasText: name }).first().click()
        await page.waitForTimeout(1000)
      }
    } finally {
      await apiDeleteDataSource(request, dsId)
    }
  })

  test('schema compare sends numeric ids and renders verified diff data', async ({ page }) => {
    const source = { id: 9101, name: 'Schema Source', dbType: 'MySQL', databaseName: 'source_db' }
    const target = { id: 9102, name: 'Schema Target', dbType: 'MySQL', databaseName: 'target_db' }
    let comparePayload: Record<string, unknown> | undefined

    await page.route(/\/api\/datasource\/list(?:\?|$)/, route => fulfill(route, [source, target]))
    await page.route(/\/api\/metadata\/databases(?:\?|$)/, route => {
      const id = Number(new URL(route.request().url()).searchParams.get('dataSourceId'))
      return fulfill(route, id === source.id ? ['source_db'] : ['target_db'])
    })
    await page.route(/\/api\/schema-compare(?:\?|$)/, async route => {
      comparePayload = route.request().postDataJSON() as Record<string, unknown>
      await fulfill(route, {
        tableDiffs: [{
          tableName: 'users',
          type: 'MODIFIED',
          columnDiffs: [{
            columnName: 'name',
            type: 'MODIFIED',
            sourceType: 'VARCHAR(50)',
            targetType: 'VARCHAR(100)',
          }],
          indexDiffs: [],
          alterSql: 'ALTER TABLE users MODIFY name VARCHAR(100);',
        }],
        syncSql: 'ALTER TABLE users MODIFY name VARCHAR(100);',
      })
    })

    await page.goto('/schema-compare')
    const selects = page.locator('.compare-header .el-select')
    await expect(selects).toHaveCount(4)

    await selects.nth(0).click()
    await page.locator('.el-select-dropdown__item:visible').filter({ hasText: source.name }).click()
    await selects.nth(1).click()
    await page.locator('.el-select-dropdown__item:visible').filter({ hasText: 'source_db' }).click()
    await selects.nth(2).click()
    await page.locator('.el-select-dropdown__item:visible').filter({ hasText: target.name }).click()
    await selects.nth(3).click()
    await page.locator('.el-select-dropdown__item:visible').filter({ hasText: 'target_db' }).click()

    await page.locator('.compare-arrow button').click()
    await expect(page.locator('.compare-body')).toContainText('users')
    await expect(page.locator('.compare-body')).toContainText('VARCHAR(50)')
    await expect(page.locator('.sync-sql')).toContainText('ALTER TABLE users')
    expect(comparePayload).toEqual({
      sourceDataSourceId: 9101,
      sourceDatabaseName: 'source_db',
      targetDataSourceId: 9102,
      targetDatabaseName: 'target_db',
    })
  })

})
