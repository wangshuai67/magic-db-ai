import { test, expect, type Page, type Route } from '../fixtures/authenticated.fixture'
import { ensureAuthenticated } from '../helpers/ui-helpers'
import {
  clickContextMenuPath,
  expandTreeNode,
  openTreeContextMenu,
  treeNode,
} from '../helpers/object-tree-helpers'
import { fulfill } from '../helpers/tools-helpers'

const DATA_SOURCE = {
  id: 9004,
  name: 'E2E Metadata MySQL',
  dbType: 'MySQL',
  host: '127.0.0.1',
  port: 3306,
  databaseName: 'meta_db_9004',
  username: 'e2e',
}

const TABLE_NAME = 'orders_meta_9004'
const VIEW_NAME = 'active_orders_meta_9004'
const REFRESHED_VIEW_NAME = 'archived_orders_meta_9004'

const TABLE_DETAIL = {
  tableName: TABLE_NAME,
  tableComment: 'E2E metadata orders',
  columns: [
    {
      columnName: 'order_id_9004',
      dataType: 'BIGINT',
      columnSize: 20,
      decimalDigits: 0,
      nullable: false,
      defaultValue: null,
      columnComment: 'E2E primary order id',
      primaryKey: true,
      autoIncrement: true,
    },
    {
      columnName: 'order_code_9004',
      dataType: 'VARCHAR',
      columnSize: 64,
      decimalDigits: null,
      nullable: false,
      defaultValue: null,
      columnComment: 'E2E unique order code',
      primaryKey: false,
      autoIncrement: false,
    },
  ],
  indices: [
    { indexName: 'PRIMARY', unique: true, columnNames: ['order_id_9004'] },
    { indexName: 'uk_order_code_9004', unique: true, columnNames: ['order_code_9004'] },
  ],
  foreignKeys: [],
  checkConstraints: [],
  triggers: [],
}

type MetadataMockState = {
  databaseRequests: URL[]
  tableRequests: URL[]
  viewRequests: URL[]
  detailRequests: URL[]
}

async function businessError(route: Route, message: string) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ code: 500, message, data: null, success: false, timestamp: Date.now() }),
  })
}

async function installMetadataMocks(page: Page): Promise<MetadataMockState> {
  const state: MetadataMockState = {
    databaseRequests: [],
    tableRequests: [],
    viewRequests: [],
    detailRequests: [],
  }

  await page.route(/\/api\/datasource\/list(?:\?|$)/, route => fulfill(route, [DATA_SOURCE]))
  await page.route(/\/api\/metadata\/strategy(?:\?|$)/, route => fulfill(route, 'CATALOG_ONLY'))
  await page.route(/\/api\/metadata\/databases(?:\?|$)/, async route => {
    state.databaseRequests.push(new URL(route.request().url()))
    await fulfill(route, [DATA_SOURCE.databaseName])
  })
  await page.route(/\/api\/metadata\/tables(?:\?|$)/, async route => {
    state.tableRequests.push(new URL(route.request().url()))
    await fulfill(route, [TABLE_NAME])
  })
  await page.route(/\/api\/metadata\/views(?:\?|$)/, async route => {
    state.viewRequests.push(new URL(route.request().url()))
    const views = state.viewRequests.length === 1
      ? [VIEW_NAME]
      : [VIEW_NAME, REFRESHED_VIEW_NAME]
    await fulfill(route, views)
  })
  await page.route(/\/api\/metadata\/table-detail(?:\?|$)/, async route => {
    state.detailRequests.push(new URL(route.request().url()))
    await fulfill(route, TABLE_DETAIL)
  })
  await page.route(/\/api\/metadata\/schema-hint(?:\?|$)/, route =>
    fulfill(route, { tables: [TABLE_NAME], columns: { [TABLE_NAME]: ['order_id_9004', 'order_code_9004'] } }))
  return state
}

async function openWorkbenchFromNavigation(page: Page) {
  await page.goto('/')
  await ensureAuthenticated(page)
  const entry = page.getByRole('link', { name: '工作台', exact: true })
  await expect(entry, '顶部“工作台”入口必须存在').toBeVisible({ timeout: 20_000 })
  await entry.click()
  await expect(page).toHaveURL(/\/workspace/)
  await expect(page.locator('.resource-tree'), '工作台对象树必须存在').toBeVisible({ timeout: 20_000 })
}

async function expandMetadataTable(page: Page) {
  await expandTreeNode(page, { type: 'connection', name: DATA_SOURCE.name })
  await expandTreeNode(page, {
    type: 'database',
    name: DATA_SOURCE.databaseName,
    parentNames: [DATA_SOURCE.name],
  })
  await expandTreeNode(page, {
    type: 'folder',
    name: /^表(?:\s*\(1\))?$/,
    parentNames: [DATA_SOURCE.name, DATA_SOURCE.databaseName],
  })
  const table = treeNode(page, {
    type: 'table',
    name: TABLE_NAME,
    parentNames: [DATA_SOURCE.name, DATA_SOURCE.databaseName, /^表(?:\s*\(1\))?$/],
  })
  await expect(table, 'mock 返回的表必须进入对象树').toBeVisible({ timeout: 15_000 })
  return table
}

test.describe('元数据 - hermetic 对象树用户旅程', () => {
  test('展开连接与数据库会发送精确查询并展示响应表名', async ({ page }) => {
    const state = await installMetadataMocks(page)
    await openWorkbenchFromNavigation(page)
    await expandMetadataTable(page)

    expect(state.databaseRequests).toHaveLength(1)
    expect(state.databaseRequests[0].searchParams.get('dataSourceId')).toBe('9004')
    expect(state.tableRequests).toHaveLength(1)
    expect(state.tableRequests[0].searchParams.get('dataSourceId')).toBe('9004')
    expect(state.tableRequests[0].searchParams.get('databaseName')).toBe(DATA_SOURCE.databaseName)
    await expect(page.locator('.resource-tree')).toContainText(TABLE_NAME)
    await expect(page.locator('.resource-tree')).toContainText('表 (1)')
  })

  test('从表右键生成 INSERT，table-detail payload 与列数据进入编辑器', async ({ page }) => {
    const state = await installMetadataMocks(page)
    await openWorkbenchFromNavigation(page)
    await expandMetadataTable(page)

    const menu = await openTreeContextMenu(page, {
      type: 'table',
      name: TABLE_NAME,
      parentNames: [DATA_SOURCE.name, DATA_SOURCE.databaseName, /^表(?:\s*\(1\))?$/],
    })
    await expect(menu.getByText('生成 INSERT', { exact: true }), '生成 INSERT 核心菜单项必须存在').toBeVisible()
    const detailRequest = page.waitForRequest(request => request.url().includes('/api/metadata/table-detail'))
    await clickContextMenuPath(page, ['生成 INSERT'])
    const request = await detailRequest

    const query = new URL(request.url()).searchParams
    expect(query.get('dataSourceId')).toBe('9004')
    expect(query.get('databaseName')).toBe(DATA_SOURCE.databaseName)
    expect(query.get('tableName')).toBe(TABLE_NAME)
    expect(state.detailRequests).toHaveLength(1)

    const editor = page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first()
    await expect(editor, '生成 SQL 后 Monaco 编辑器必须可见').toBeVisible({ timeout: 15_000 })
    await expect(editor).toContainText('INSERT INTO')
    await expect(editor).toContainText(TABLE_NAME)
    await expect(editor).toContainText('order_id_9004')
    await expect(editor).toContainText('order_code_9004')
  })

  test('视图文件夹刷新会重新请求并展示新增响应项', async ({ page }) => {
    const state = await installMetadataMocks(page)
    await openWorkbenchFromNavigation(page)
    await expandTreeNode(page, { type: 'connection', name: DATA_SOURCE.name })
    await expandTreeNode(page, {
      type: 'database',
      name: DATA_SOURCE.databaseName,
      parentNames: [DATA_SOURCE.name],
    })
    await expandTreeNode(page, {
      type: 'folder',
      name: '视图',
      parentNames: [DATA_SOURCE.name, DATA_SOURCE.databaseName],
    })

    const firstQuery = state.viewRequests[0].searchParams
    expect(firstQuery.get('dataSourceId')).toBe('9004')
    expect(firstQuery.get('databaseName')).toBe(DATA_SOURCE.databaseName)
    await expect(page.locator('.resource-tree')).toContainText(VIEW_NAME)
    await expect(page.locator('.resource-tree')).not.toContainText(REFRESHED_VIEW_NAME)

    const menu = await openTreeContextMenu(page, {
      type: 'folder',
      name: '视图',
      parentNames: [DATA_SOURCE.name, DATA_SOURCE.databaseName],
    })
    await expect(menu.getByText('刷新', { exact: true }), '视图文件夹刷新入口必须存在').toBeVisible()
    await clickContextMenuPath(page, ['刷新'])

    await expect.poll(() => state.viewRequests.length).toBe(2)
    await expect(page.locator('.resource-tree')).toContainText(REFRESHED_VIEW_NAME)
    const refreshQuery = state.viewRequests[1].searchParams
    expect(refreshQuery.get('dataSourceId')).toBe('9004')
    expect(refreshQuery.get('databaseName')).toBe(DATA_SOURCE.databaseName)
  })

  test('表元数据业务失败会显示具体错误且不伪造空表成功', async ({ page }) => {
    await page.route(/\/api\/datasource\/list(?:\?|$)/, route => fulfill(route, [DATA_SOURCE]))
    await page.route(/\/api\/metadata\/strategy(?:\?|$)/, route => fulfill(route, 'CATALOG_ONLY'))
    await page.route(/\/api\/metadata\/databases(?:\?|$)/, route => fulfill(route, [DATA_SOURCE.databaseName]))
    await page.route(/\/api\/metadata\/tables(?:\?|$)/, route =>
      businessError(route, '元数据读取失败：E2E-META-9004'))

    await openWorkbenchFromNavigation(page)
    await expandTreeNode(page, { type: 'connection', name: DATA_SOURCE.name })
    const database = treeNode(page, {
      type: 'database',
      name: DATA_SOURCE.databaseName,
      parentNames: [DATA_SOURCE.name],
    })
    await expect(database, '数据库节点必须由 databases response 渲染').toBeVisible()
    const tablesRequest = page.waitForRequest(request => request.url().includes('/api/metadata/tables'))
    await database.locator(':scope > .el-tree-node__content .el-tree-node__expand-icon').click()
    const request = await tablesRequest

    const query = new URL(request.url()).searchParams
    expect(query.get('dataSourceId')).toBe('9004')
    expect(query.get('databaseName')).toBe(DATA_SOURCE.databaseName)
    await expect(page.locator('.el-message__content').filter({ hasText: '元数据读取失败：E2E-META-9004' }).first()).toBeVisible()
    await expect(page.locator('.resource-tree')).not.toContainText(TABLE_NAME)
  })

  test.skip('真实函数/存储过程/触发器终态需要可写外部数据库，当前 hermetic API 不提供对象创建能力', async () => {
    // 能力缺口：应在隔离数据库中创建对象后，从对象树入口展开并回查真实 metadata 终态。
  })
})
