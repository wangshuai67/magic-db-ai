/**
 * E2E 测试：NoSQL 数据库（Redis、MongoDB）
 * 覆盖：连接创建、数据库/集合/键浏览、命令执行、模板生成
 * 注意：测试结束后通过 afterAll 删除本测试创建的数据源，避免污染连接中心
 */

import { test, expect, type Page } from '../fixtures/authenticated.fixture'
import { getNoSqlDatabases, type DatabaseConfig } from '../config/databases'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiGetDataSourceList,
  apiExecuteSql,
  apiMongoTestConnection,
  apiMongoGetDatabases,
  apiMongoGetCollections,
  apiMongoExecute,
  apiRedisTestConnection,
  apiRedisGetDatabases,
  apiRedisScanKeys,
  apiRedisExecute,
} from '../helpers/api-helpers'
import { mongoDropCollectionScript, runCleanupActions, runCleanupAllowingMissingObject, runSuccessfulCleanup } from '../helpers/cleanup-helpers'

const TEST_TAG = `E2E_NOSQL_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`
const noSqlDbs = getNoSqlDatabases()
const createdDsIds = new Set<number>()
let redisReachable = false

function debugLog(...args: unknown[]) {
  if (process.env.E2E_DEBUG_LOGS === '1') console.log(...args)
}

function canReuseDataSource(existing: any, db: DatabaseConfig): boolean {
  if (existing.dbType !== db.dbType || existing.host !== db.host || existing.port !== db.port) return false
  if (db.dbType === 'MongoDB' || db.dbType === 'MongoDB Native') {
    const properties = String(existing.properties || '')
    return !!existing.username && /"allowWrite"\s*:\s*true/i.test(properties)
  }
  return true
}

async function getOrCreateDataSource(request: any, db: DatabaseConfig): Promise<number> {
  const existingDataSources = await apiGetDataSourceList(request)
  const existing = existingDataSources.find((ds: any) => canReuseDataSource(ds, db))
  if (existing) {
    debugLog(`[${db.dbType}] 复用已有数据源: ${existing.name} (id=${existing.id})`)
    return existing.id
  }

  const name = `${TEST_TAG}_${db.dbType}_CONN`
  const dsId = await apiCreateDataSource(request, {
    name,
    dbType: db.dbType,
    host: db.host,
    port: db.port,
    databaseName: db.databaseName,
    username: db.username,
    password: db.password,
    properties: db.dbType === 'Redis' ? '{"allowWrite": true}' : db.properties,
  })
  createdDsIds.add(dsId)
  debugLog(`[${db.dbType}] 新建数据源: ${name} (id=${dsId})`)
  return dsId
}

async function cleanupRedisTestKeys(request: any, dsId: number) {
  const scanRes = await apiRedisScanKeys(request, dsId, 0, `${TEST_TAG}*`, 0, 1000)
  const keys = scanRes?.keys || []
  await runCleanupActions(keys.map((keyInfo: { key: string }) => ({
    label: `delete Redis fixture key ${keyInfo.key}`,
    run: () => runSuccessfulCleanup(
      `delete Redis fixture key ${keyInfo.key}`,
      () => apiRedisExecute(request, dsId, 0, `DEL ${keyInfo.key}`),
    ),
  })), 'NoSQL Redis fixture keys')
}

// ============================================================
// Redis 测试
// ============================================================

const redisDb = noSqlDbs.find((d) => d.dbType === 'Redis')

if (redisDb) {
  test.describe('Redis - 连接与数据操作', () => {
    test.beforeAll(async ({ request }) => {
      try {
        const dsId = await getOrCreateDataSource(request, redisDb)
        const connected = await apiRedisTestConnection(request, {
          name: `${TEST_TAG}_Redis_CONN`,
          dbType: 'Redis',
          host: redisDb.host,
          port: redisDb.port,
          databaseName: redisDb.databaseName,
          username: redisDb.username,
          password: redisDb.password,
          properties: '{"allowWrite": true}',
        })
        redisReachable = connected === true
        debugLog(`[Redis] 可达性探测结果: ${redisReachable}`)
      } catch (e) {
        redisReachable = false
        debugLog(`[Redis] 可达性探测异常: ${e}`)
      }
    })

    test('[Redis 连接可用] Redis 连接测试', async ({ request }) => {
      test.skip(!redisReachable, 'Redis 不可达，跳过')
      const dsId = await getOrCreateDataSource(request, redisDb)
      const connected = await apiRedisTestConnection(request, {
        name: `${TEST_TAG}_Redis_CONN`,
        dbType: 'Redis',
        host: redisDb.host,
        port: redisDb.port,
        databaseName: redisDb.databaseName,
        username: redisDb.username,
        password: redisDb.password,
        properties: '{"allowWrite": true}',
      })
      expect(connected).toBe(true)
    })

    test('[Redis 连接可用] Redis 获取数据库列表', async ({ request }) => {
      test.skip(!redisReachable, 'Redis 不可达，跳过')
      const dsId = await getOrCreateDataSource(request, redisDb)
      const dbs = await apiRedisGetDatabases(request, dsId)
      expect(dbs).toBeInstanceOf(Array)
      expect(dbs.length).toBeGreaterThan(0)
      debugLog(`[Redis] 数据库数量: ${dbs.length}`)
    })

    test('[Redis 连接可用] Redis 写入并读取 String 键值', async ({ request }) => {
      test.skip(!redisReachable, 'Redis 不可达，跳过')
      const dsId = await getOrCreateDataSource(request, redisDb)
      const key = `${TEST_TAG}_key_${Date.now()}`

      // SET
      const setRes = await apiRedisExecute(request, dsId, 0, `SET ${key} "hello-redis-test"`)
      expect(setRes.success).toBe(true)
      debugLog(`[Redis] SET结果: ${setRes.message}`)

      // GET
      const getRes = await apiRedisExecute(request, dsId, 0, `GET ${key}`)
      expect(getRes.success).toBe(true)
      debugLog(`[Redis] GET结果: ${JSON.stringify(getRes.data)}`)

      // 扫描键
      const scanRes = await apiRedisScanKeys(request, dsId, 0, `${TEST_TAG}*`, 0, 100)
      expect(scanRes.keys).toBeInstanceOf(Array)
      debugLog(`[Redis] 扫描到 ${scanRes.keys.length} 个键`)
    })

    test('[Redis 连接可用] Redis Hash 操作', async ({ request }) => {
      test.skip(!redisReachable, 'Redis 不可达，跳过')
      const dsId = await getOrCreateDataSource(request, redisDb)
      const hashKey = `${TEST_TAG}_hash_${Date.now()}`

      // HSET
      const hsetRes = await apiRedisExecute(request, dsId, 0, `HSET ${hashKey} name "Alice" age "30"`)
      debugLog(`[Redis] HSET结果: ${hsetRes.message}`)

      // HGETALL
      const hgetallRes = await apiRedisExecute(request, dsId, 0, `HGETALL ${hashKey}`)
      expect(hgetallRes.success).toBe(true)
      debugLog(`[Redis] HGETALL结果: ${JSON.stringify(hgetallRes.data)}`)
    })

    test('[Redis 连接可用] Redis List 操作', async ({ request }) => {
      test.skip(!redisReachable, 'Redis 不可达，跳过')
      const dsId = await getOrCreateDataSource(request, redisDb)
      const listKey = `${TEST_TAG}_list_${Date.now()}`

      // LPUSH
      const lpushRes = await apiRedisExecute(request, dsId, 0, `LPUSH ${listKey} "item1" "item2" "item3"`)
      debugLog(`[Redis] LPUSH结果: ${lpushRes.message}`)

      // LRANGE
      const lrangeRes = await apiRedisExecute(request, dsId, 0, `LRANGE ${listKey} 0 -1`)
      expect(lrangeRes.success).toBe(true)
      expect(lrangeRes.data.length).toBeGreaterThan(0)
      debugLog(`[Redis] LRANGE结果: ${JSON.stringify(lrangeRes.data)}`)
    })

    test('[Redis 连接可用] Redis Set 写入并读取成员 (NDB-003)', async ({ request }) => {
      test.skip(!redisReachable, 'Redis 不可达，跳过')
      const dsId = await getOrCreateDataSource(request, redisDb)
      const setKey = `${TEST_TAG}_set_${Date.now()}`

      // 注意：检查清单 NDB-003 要求“值详情渲染正确”。项目以 API 测试为主，
      // 因此此处通过 API 写入/读取 Set 成员来验证数据正确性；UI 层值详情渲染可在 Redis 可达后补充对象树点击验证。

      // SADD
      const saddRes = await apiRedisExecute(request, dsId, 0, `SADD ${setKey} "a" "b" "c"`)
      expect(saddRes.success).toBe(true)
      debugLog(`[Redis] SADD结果: ${saddRes.message}`)

      // SMEMBERS
      const smembersRes = await apiRedisExecute(request, dsId, 0, `SMEMBERS ${setKey}`)
      expect(smembersRes.success).toBe(true)
      expect(smembersRes.data.length).toBeGreaterThan(0)
      const valuesText = JSON.stringify(smembersRes.data)
      expect(valuesText).toContain('a')
      expect(valuesText).toContain('b')
      expect(valuesText).toContain('c')
      debugLog(`[Redis] SMEMBERS结果: ${valuesText}`)
    })

    test('[Redis 连接可用] Redis ZSet 写入并读取成员 (NDB-003)', async ({ request }) => {
      test.skip(!redisReachable, 'Redis 不可达，跳过')
      const dsId = await getOrCreateDataSource(request, redisDb)
      const zsetKey = `${TEST_TAG}_zset_${Date.now()}`

      // 注意：检查清单 NDB-003 要求“值详情渲染正确”。项目以 API 测试为主，
      // 因此此处通过 API 写入/读取 ZSet 成员来验证数据正确性；UI 层值详情渲染可在 Redis 可达后补充对象树点击验证。

      // ZADD
      const zaddRes = await apiRedisExecute(request, dsId, 0, `ZADD ${zsetKey} 1 "one" 2 "two" 3 "three"`)
      expect(zaddRes.success).toBe(true)
      debugLog(`[Redis] ZADD结果: ${zaddRes.message}`)

      // ZRANGE
      const zrangeRes = await apiRedisExecute(request, dsId, 0, `ZRANGE ${zsetKey} 0 -1`)
      expect(zrangeRes.success).toBe(true)
      expect(zrangeRes.data.length).toBeGreaterThan(0)
      const valuesText = JSON.stringify(zrangeRes.data)
      expect(valuesText).toContain('one')
      expect(valuesText).toContain('two')
      debugLog(`[Redis] ZRANGE结果: ${valuesText}`)
    })

    test('[Redis 连接可用] Redis 删除 Key 后扫描确认消失（API 方式验证删除行为）(NDB-004)', async ({ request }) => {
      test.skip(!redisReachable, 'Redis 不可达，跳过')
      const dsId = await getOrCreateDataSource(request, redisDb)
      const key = `${TEST_TAG}_del_${Date.now()}`

      // 注意：检查清单要求“右键 Key 删除确认”。当前环境 Redis 不可达，且项目以 API 测试为主，
      // 因此此处通过 API 执行 DEL 并扫描验证 Key 消失。若后续维护者希望在 UI 层覆盖右键删除流程，
      // 应在对象树中展开 Redis 连接 → 数据库 → 定位目标 Key → 右键 → 选择删除/确认 → 再扫描/刷新断言 Key 消失。

      // 创建 key
      const setRes = await apiRedisExecute(request, dsId, 0, `SET ${key} "to-be-deleted"`)
      expect(setRes.success).toBe(true)

      // 扫描确认存在
      const scanBefore = await apiRedisScanKeys(request, dsId, 0, key, 0, 100)
      expect(scanBefore.keys.some((k) => k.key === key)).toBe(true)
      debugLog(`[Redis] 删除前扫描到 key: ${key}`)

      // 删除 key（API 方式模拟删除行为）
      const delRes = await apiRedisExecute(request, dsId, 0, `DEL ${key}`)
      expect(delRes.success).toBe(true)
      debugLog(`[Redis] DEL结果: ${delRes.message}`)

      // 扫描确认消失
      const scanAfter = await apiRedisScanKeys(request, dsId, 0, key, 0, 100)
      expect(scanAfter.keys.some((k) => k.key === key)).toBe(false)
      debugLog(`[Redis] 删除后未扫描到 key: ${key}`)
    })

    test.afterAll(async ({ request }) => {
      if (!redisReachable) return
      const dsId = await getOrCreateDataSource(request, redisDb)
      await cleanupRedisTestKeys(request, dsId)
    })
  })
} else {
  debugLog('Redis 配置未启用，跳过 Redis 测试')
}

// ============================================================
// MongoDB 测试
// ============================================================

const mongoDb = noSqlDbs.find((d) => d.dbType === 'MongoDB' || d.dbType === 'MongoDB Native')
let mongoReachable = false

if (mongoDb) {
  test.describe('MongoDB - 连接与数据操作', () => {
    test.beforeAll(async ({ request }) => {
      try {
        const connected = await apiMongoTestConnection(request, {
          host: mongoDb.host,
          port: mongoDb.port,
          databaseName: mongoDb.databaseName,
          username: mongoDb.username,
          password: mongoDb.password,
        })
        mongoReachable = connected === true
        debugLog(`[MongoDB] 可达性探测结果: ${mongoReachable}`)
      } catch (e) {
        mongoReachable = false
        debugLog(`[MongoDB] 可达性探测异常: ${e}`)
      }
    })

    test('[Mongo 连接可用] MongoDB 连接测试', async ({ request }) => {
      test.skip(!mongoReachable, 'MongoDB 不可达，跳过')
      const connected = await apiMongoTestConnection(request, {
        host: mongoDb.host,
        port: mongoDb.port,
        databaseName: mongoDb.databaseName,
        username: mongoDb.username,
        password: mongoDb.password,
      })
      expect(connected).toBe(true)
    })

    test('[Mongo 连接可用] MongoDB 获取数据库列表', async ({ request }) => {
      test.skip(!mongoReachable, 'MongoDB 不可达，跳过')
      const dsId = await getOrCreateDataSource(request, mongoDb)
      const dbs = await apiMongoGetDatabases(request, dsId)
      expect(dbs).toBeInstanceOf(Array)
      debugLog(`[MongoDB] 数据库列表: ${dbs.join(', ')}`)
    })

    test('[Mongo 连接可用] MongoDB 创建集合并插入文档', async ({ request }) => {
      test.skip(!mongoReachable, 'MongoDB 不可达，跳过')
      const dsId = await getOrCreateDataSource(request, mongoDb)
      const collName = `${TEST_TAG}_collection_${Date.now()}`

      // insertOne
      const insertRes = await apiMongoExecute(request, dsId, mongoDb.databaseName, `
        db.${collName}.insertOne({
          name: "Alice",
          age: 30,
          tags: ["e2e", "test"],
          createdAt: new Date()
        })
      `)
      expect(insertRes.success).toBe(true)
      debugLog(`[MongoDB] insertOne结果: ${insertRes.message}`)

      // find
      const findRes = await apiMongoExecute(request, dsId, mongoDb.databaseName, `db.${collName}.find({}).toArray()`)
      expect(findRes.success).toBe(true)
      expect(findRes.data.length).toBeGreaterThan(0)
      debugLog(`[MongoDB] find结果: ${findRes.data.length} 条文档`)
    })

    test('[Mongo 连接可用] MongoDB 聚合查询', async ({ request }) => {
      test.skip(!mongoReachable, 'MongoDB 不可达，跳过')
      const dsId = await getOrCreateDataSource(request, mongoDb)
      const collName = `${TEST_TAG}_agg_${Date.now()}`

      // 插入多条
      await apiMongoExecute(request, dsId, mongoDb.databaseName, `
        db.${collName}.insertMany([
          { category: "A", amount: 100 },
          { category: "B", amount: 200 },
          { category: "A", amount: 150 }
        ])
      `)

      // aggregate
      const aggRes = await apiMongoExecute(request, dsId, mongoDb.databaseName, `
        db.${collName}.aggregate([
          { $group: { _id: "$category", total: { $sum: "$amount" } } }
        ]).toArray()
      `)
      expect(aggRes.success).toBe(true)
      debugLog(`[MongoDB] aggregate结果: ${JSON.stringify(aggRes.data)}`)
    })

    test('[Mongo 连接可用] MongoDB 获取集合列表', async ({ request }) => {
      test.skip(!mongoReachable, 'MongoDB 不可达，跳过')
      const dsId = await getOrCreateDataSource(request, mongoDb)
      const colls = await apiMongoGetCollections(request, dsId, mongoDb.databaseName)
      expect(colls).toBeInstanceOf(Array)
      debugLog(`[MongoDB] 集合数量: ${colls.length}`)
    })
  })
} else {
  debugLog('MongoDB 配置未启用，跳过 MongoDB API 测试')
}

// ============================================================
// MongoDB UI 模板生成（NDB-007）
// 当前 Mongo 在配置中 skip=true，因此用 test.skip 明确标记；
// 当 Mongo 可用时，解除 skip 即可运行完整 UI 验证。
// ============================================================

test.describe('MongoDB - UI 模板生成 (NDB-007)', () => {
  // Mongo 可用时的实际 UI 测试实现
  async function openMongoWorkbench(page: Page, dsId: number, name: string) {
    await page.addInitScript(() => {
      localStorage.setItem('workbench.aiPanelCollapsed', 'true')
      localStorage.setItem('workbench.outputPanelCollapsed', 'false')
    })
    await page.goto(`/workspace?connectionId=${dsId}`)
    await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 15000 })

    const connSelect = page.locator('.sql-conn-select')
    await expect(connSelect).toBeVisible({ timeout: 15000 })
    const connText = await connSelect.textContent().catch(() => '')
    if (!connText.includes(name)) {
      await connSelect.click()
      await page.locator('.el-select-dropdown__item').filter({ hasText: name }).first().click()
      await page.waitForTimeout(500)
    }
  }

  async function findTreeNode(page: Page, label: string | RegExp) {
    const labelEl = page.locator('.left-panel .tree-label:visible, .left-panel .el-tree-node__label:visible').filter({ hasText: label }).first()
    await expect(labelEl).toBeVisible({ timeout: 15000 })
    const node = labelEl.locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " el-tree-node ")][1]')
    await expect(node).toBeVisible({ timeout: 15000 })
    return node
  }

  async function expandNodeByLabel(page: Page, label: string | RegExp) {
    const node = await findTreeNode(page, label)
    const expandIcon = node.locator('.el-tree-node__expand-icon').first()
    if (await expandIcon.isVisible().catch((e) => { debugLog(`[Mongo UI] 检测展开图标失败: ${e}`); return false })) {
      const isExpanded = await node.evaluate((el) => el.classList.contains('is-expanded')).catch((e) => { debugLog(`[Mongo UI] 读取展开状态失败: ${e}`); return false })
      if (!isExpanded) {
        await expandIcon.click()
        await expect(node).toHaveClass(/is-expanded/, { timeout: 5000 }).catch(() => {
          // 某些树形控件在展开后不会立即附加 is-expanded，短暂等待兜底
        })
        // 等待子节点渲染完成
        await node.locator('.el-tree-node').first().waitFor({ state: 'visible', timeout: 5000 }).catch((e) => debugLog(`[Mongo UI] 等待子节点出现: ${e}`))
      }
    }
    return node
  }

  async function openCollectionContextMenu(page: Page, connName: string, dbName: string, collName: string) {
    const refreshButton = page.locator('.nav-head-actions button').first()
    await expect(refreshButton, 'MongoDB object tree refresh button should be visible').toBeVisible({ timeout: 10_000 })
    await expect(refreshButton).toBeEnabled()
    await refreshButton.click()
    await page.waitForTimeout(500)
    await expandNodeByLabel(page, connName)
    await expandNodeByLabel(page, dbName)
    const folderNode = await findTreeNode(page, /集合|Collections/)
    const folderExpand = folderNode.locator('.el-tree-node__expand-icon').first()
    if (await folderExpand.isVisible().catch((e) => { debugLog(`[Mongo UI] 检测集合文件夹展开图标失败: ${e}`); return false })) {
      const isExpanded = await folderNode.evaluate((el) => el.classList.contains('is-expanded')).catch((e) => { debugLog(`[Mongo UI] 读取集合文件夹展开状态失败: ${e}`); return false })
      if (!isExpanded) {
        await folderExpand.click()
        await expect(folderNode).toHaveClass(/is-expanded/, { timeout: 5000 }).catch(() => {
          // 兜底：树形控件展开动画可能不附加 is-expanded
        })
        // 等待子节点渲染完成
        await folderNode.locator('.el-tree-node').first().waitFor({ state: 'visible', timeout: 5000 }).catch((e) => debugLog(`[Mongo UI] 等待集合文件夹子节点出现: ${e}`))
      }
    }
    const collNode = await findTreeNode(page, collName)
    await expect(collNode).toBeVisible({ timeout: 15000 })
    await collNode.locator('.tree-row, .el-tree-node__content').first().click({ button: 'right' })
    const menu = page.locator('.wb-context-menu').first()
    await expect(menu).toBeVisible({ timeout: 10000 })
    return menu
  }

  async function expectMenuItem(page: Page, label: string | RegExp) {
    const item = page.locator('.wb-context-menu .ctx-item').filter({ hasText: label }).first()
    await expect(item).toBeVisible()
    return item
  }

  async function expectEditorToContain(page: Page, text: string) {
    await expect.poll(async () => {
      return page.evaluate(() => {
        const editor = (window as any).monaco?.editor?.getEditors?.()[0]
        return editor?.getValue?.() || document.querySelector('.sql-monaco-host .view-lines')?.textContent || ''
      })
    }, { timeout: 10000 }).toContain(text)
  }

  async function mockMongoWorkbenchApis(page: Page, conn: { id: number; name: string }, dbName: string, collName: string) {
    const ok = (data: unknown) => ({
      code: 200,
      success: true,
      message: 'success',
      data,
      timestamp: Date.now(),
    })
    await page.route(/\/api\/datasource\/list(?:\?|$)/, route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ok([{
        id: conn.id,
        name: conn.name,
        dbType: 'MONGODB_NATIVE',
        host: '127.0.0.1',
        port: 27017,
        databaseName: dbName,
        username: '',
        password: '',
      }])),
    }))
    await page.route(/\/api\/mongo\/databases(?:\?|$)/, route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ok([dbName])),
    }))
    await page.route(/\/api\/mongo\/collections(?:\?|$)/, route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ok([collName])),
    }))
    await page.route(/\/api\/mongo\/collection-info(?:\?|$)/, route => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ok({
        name: collName,
        documentCount: 1,
        indexes: [{ name: '_id_', keys: { _id: 1 }, unique: true }],
        sampleFields: [{ name: '_id', type: 'ObjectId', sampleValue: 'mock-id' }],
      })),
    }))
  }

  test('NDB-007 [mock] MongoDB 集合右键生成 find/count 模板', async ({ page }) => {
    const conn = { id: 990001, name: `${TEST_TAG}_Mongo_MOCK_CONN` }
    const dbName = 'test'
    const collName = `${TEST_TAG}_mock_collection`
    await mockMongoWorkbenchApis(page, conn, dbName, collName)
    await openMongoWorkbench(page, conn.id, conn.name)

    const menu = await openCollectionContextMenu(page, conn.name, dbName, collName)
    await expect(menu).toBeVisible()
    await expectMenuItem(page, /find\(\)/)
    const countItem = await expectMenuItem(page, /countDocuments\(\)/)

    await countItem.click()
    await page.locator('.sql-monaco-host .view-lines').first().waitFor({ timeout: 10000 })
    await expectEditorToContain(page, `db.${collName}.countDocuments({})`)

    const menu2 = await openCollectionContextMenu(page, conn.name, dbName, collName)
    await expect(menu2).toBeVisible()
    const findItem = await expectMenuItem(page, /find\(\)/)
    await findItem.click()
    await page.locator('.sql-monaco-host .view-lines').first().waitFor({ timeout: 10000 })
    await expectEditorToContain(page, `db.${collName}.find({}).limit(20)`)
  })

  test('[Mongo 连接可用] 右键集合生成 find/count 模板', async ({ page, request }) => {
    if (!mongoDb) {
      test.skip(true, 'MongoDB not configured')
      return
    }
    if (!mongoReachable) {
      const connected = await apiMongoTestConnection(request, {
        host: mongoDb.host,
        port: mongoDb.port,
        databaseName: mongoDb.databaseName,
        username: mongoDb.username,
        password: mongoDb.password,
      }).catch(() => false)
      mongoReachable = connected === true
    }
    test.skip(!mongoReachable, 'MongoDB 不可达，跳过')

    const dsId = await getOrCreateDataSource(request, mongoDb)
    const collName = `${TEST_TAG}_tpl_${Date.now()}`

    // 准备集合与文档
    await apiMongoExecute(request, dsId, mongoDb.databaseName, `
      db.${collName}.insertOne({ name: "Alice", age: 30 })
    `)

    try {
      await openMongoWorkbench(page, dsId, `${TEST_TAG}_${mongoDb.dbType}_CONN`)
      const menu = await openCollectionContextMenu(page, `${TEST_TAG}_${mongoDb.dbType}_CONN`, mongoDb.databaseName, collName)

      // 验证右键菜单包含 find / count 模板项
      await expectMenuItem(page, '生成 find')
      const countItem = await expectMenuItem(page, '生成 count')

      // 点击 count 模板，验证编辑器写入 db.coll.countDocuments()
      await countItem.click()
      await page.locator('.sql-monaco-host .view-lines').first().waitFor({ timeout: 10000 })
      await expectEditorToContain(page, `db.${collName}.countDocuments({})`)

      // 点击 find 模板，验证编辑器写入 db.coll.find({}).limit(20)
      const menu2 = await openCollectionContextMenu(page, `${TEST_TAG}_${mongoDb.dbType}_CONN`, mongoDb.databaseName, collName)
      const findItem = await expectMenuItem(page, '生成 find')
      await findItem.click()
      await page.locator('.sql-monaco-host .view-lines').first().waitFor({ timeout: 10000 })
      await expectEditorToContain(page, `db.${collName}.find({}).limit(20)`)
    } finally {
      await runCleanupAllowingMissingObject(`drop MongoDB fixture collection ${collName}`, () =>
        apiMongoExecute(request, dsId, mongoDb.databaseName, mongoDropCollectionScript(collName)),
      )
    }
  })
})

test.afterAll(async ({ request }) => {
  await runCleanupActions([...createdDsIds].map(id => ({
    label: `delete NoSQL datasource ${id}`,
    run: () => apiDeleteDataSource(request, id),
  })), 'NoSQL datasource fixtures')
})
