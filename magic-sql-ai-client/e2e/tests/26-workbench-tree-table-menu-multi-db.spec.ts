import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSql,
  apiGetSqlSafety,
  apiGetTables,
  apiUpdateSqlSafety,
} from '../helpers/api-helpers'
import { collectCleanupFailures } from '../helpers/cleanup-helpers'
import {
  clickContextMenuPath,
  expandTreeNode,
  openTreeContextMenu,
  treeNode,
  type ObjectTreeNodeTarget,
} from '../helpers/object-tree-helpers'
import { assertSuccessfulSqlResult, createRunId } from '../helpers/real-db-context'
import { getActiveDatabases } from '../config/databases'

/**
 * 对象树表节点右键菜单 —— Oracle / SQLServer 真实执行链路。
 * 覆盖：重命名表、删除表，含 UI 触发 + 真实 SQL 执行 + 树/库双验证。
 * 2026-08-01：从诊断临时测试中提炼的生产 spec，验证跨方言右键菜单完整链路。
 */

const activeDbs = getActiveDatabases()

/**
 * 本 spec 的目标库筛选。
 *
 * 用独立变量 E2E_TREE_MENU_DB_TYPES，不再复用 E2E_MULTI_DB_UI_TYPES：
 * 后者是 09-multi-db-objects 对象树 UI 段在用的开关，两个 spec 的默认值还相反
 * （这里默认 Oracle/SQLServer，那边默认空数组）。共用一个变量的后果是，
 * 为了打开那边的 UI 用例而设置它，会顺带把这里的目标库覆盖成不相干的集合。
 */
function resolveTargetDbTypes(): string[] {
  const raw = process.env.E2E_TREE_MENU_DB_TYPES
  if (!raw || !raw.trim()) return ['Oracle', 'SQLServer']
  const items = raw.split(',').map((s) => s.trim()).filter(Boolean)
  if (items.some((s) => s.toLowerCase() === 'all')) {
    return activeDbs.filter((db) => db.dbType === 'Oracle' || db.dbType === 'SQLServer').map((db) => db.dbType)
  }
  return items
}

const TARGET_DB_TYPES = resolveTargetDbTypes()
const testDbs = activeDbs.filter((db) => TARGET_DB_TYPES.includes(db.dbType) && db.name.includes('Clean'))

interface DbDialect {
  dbType: string
  config: typeof testDbs[number]
  getDatabaseName: () => string
  getSchemaName: () => string | undefined
  quoteId: (id: string) => string
  normalizeId: (id: string) => string
  dropTableSql: (tableName: string) => string
  createTableSql: (tableName: string, columns: string) => string
  insertSql: (tableName: string, cols: string, values: string) => string
}

function buildDialect(db: typeof testDbs[number]): DbDialect {
  if (db.dbType === 'Oracle') {
    return {
      dbType: 'Oracle',
      config: db,
      // Oracle 的树节点是 schema：用专用 E2E_TEST 而不是登录用户的 SYSTEM——
      // SYSTEM 自带几百张系统表，对象树分批渲染下夹具表排在后面批次，
      // 搜索只过滤已加载节点，会 20s 找不到表（2026-09-08 实测）。
      // E2E_TEST 表少一页装得下，建表/清理由 execute 的 databaseName 切上下文完成。
      getDatabaseName: () => 'E2E_TEST',
      getSchemaName: () => undefined,
      quoteId: (id) => `"${id}"`,
      normalizeId: (id) => id.toUpperCase(),
      dropTableSql: (t) => `BEGIN EXECUTE IMMEDIATE 'DROP TABLE "${t}" CASCADE CONSTRAINTS'; EXCEPTION WHEN OTHERS THEN NULL; END;`,
      createTableSql: (t, cols) => `CREATE TABLE "${t}" (${cols})`,
      insertSql: (t, cols, vals) => `INSERT INTO "${t}" (${cols}) VALUES (${vals})`,
    }
  } else if (db.dbType === 'SQLServer') {
    return {
      dbType: 'SQLServer',
      config: db,
      getDatabaseName: () => db.databaseName,
      getSchemaName: () => 'dbo',
      quoteId: (id) => `[${id}]`,
      normalizeId: (id) => id,
      dropTableSql: (t) => `IF OBJECT_ID('[${t}]','U') IS NOT NULL DROP TABLE [${t}]`,
      createTableSql: (t, cols) => `CREATE TABLE [${t}] (${cols})`,
      insertSql: (t, cols, vals) => `INSERT INTO [${t}] (${cols}) VALUES (${vals})`,
    }
  }
  throw new Error(`Unsupported dbType: ${db.dbType}`)
}

for (const db of testDbs) {
  test.describe(`对象树表节点右键菜单 - ${db.dbType}`, () => {
    test.describe.configure({ mode: 'serial', retries: 0 })

    const dialect = buildDialect(db)
    const runId = createRunId()
    const suffix = runId.replace(/[^a-zA-Z0-9_]/g, '_').slice(-10)
    const connectionName = `E2E-${db.dbType}-TableMenu-${runId}`
    const databaseName = dialect.getDatabaseName()
    const schemaName = dialect.getSchemaName()

    let dataSourceId: number | undefined
    let originalSqlSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined

    function tableTarget(tableName: string): ObjectTreeNodeTarget {
      const parents = schemaName
        ? [connectionName, databaseName, schemaName, /^表(?:\s*\(\d[\d,]*\))?$/]
        : [connectionName, databaseName, /^表(?:\s*\(\d[\d,]*\))?$/]
      return { type: 'table', name: dialect.normalizeId(tableName), parentNames: parents }
    }

    async function openWorkbench(page: Page): Promise<void> {
      await page.addInitScript(() => {
        sessionStorage.setItem('session.localUnlocked', '1')
        localStorage.setItem('workbench.aiPanelCollapsed', 'true')
        localStorage.setItem('workbench.outputPanelCollapsed', 'false')
      })
      await page.goto(`/workspace?connectionId=${dataSourceId}`)
      await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })
    }

    async function expandTreeAndSearch(page: Page, tableName: string): Promise<void> {
      await expandTreeNode(page, { type: 'connection', name: connectionName })
      await expandTreeNode(page, { type: 'database', name: databaseName, parentNames: [connectionName] })
      if (schemaName) {
        await expandTreeNode(page, {
          type: 'schema',
          name: schemaName,
          parentNames: [connectionName, databaseName],
        })
      }
      const folderParent = schemaName ? [connectionName, databaseName, schemaName] : [connectionName, databaseName]
      await expandTreeNode(page, {
        type: 'folder',
        name: /^表(?:\s*\(\d[\d,]*\))?$/,
        parentNames: folderParent,
      })
      const search = page.locator('.left-panel input').first()
      await expect(search).toBeVisible()
      await search.fill(dialect.normalizeId(tableName))
      await expect(treeNode(page, tableTarget(tableName))).toBeVisible({ timeout: 20_000 })
    }

    async function expectSuccessMessage(page: Page, text: string | RegExp, timeout = 15_000): Promise<void> {
      await expect(page.locator('.el-message--success').filter({ hasText: text }).last()).toBeVisible({ timeout })
    }

    async function dropTableForce(request: any, tableName: string): Promise<void> {
      if (!dataSourceId) return
      await apiExecuteSql(request, {
        dataSourceId,
        databaseName,
        sql: dialect.dropTableSql(dialect.normalizeId(tableName)),
      }).catch(() => undefined)
      await apiEvictMetadataCache(request, dataSourceId).catch(() => undefined)
    }

    test.beforeAll(async ({ request }) => {
      originalSqlSafety = await apiGetSqlSafety(request)
      await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
      dataSourceId = await apiCreateDataSource(request, {
        name: connectionName,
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
    })

    test.afterAll(async ({ request }) => {
      const failures = await collectCleanupFailures([
        {
          label: 'restore SQL safety settings',
          run: async () => {
            if (originalSqlSafety) await apiUpdateSqlSafety(request, originalSqlSafety)
          },
        },
        {
          label: 'delete data source',
          run: async () => {
            if (dataSourceId) await apiDeleteDataSource(request, dataSourceId)
          },
        },
      ])
      expect(failures, `afterAll cleanup failed: ${JSON.stringify(failures)}`).toEqual([])
    })

    test('重命名：树右键 → prompt 输入新名 → 树刷新 + 数据保留', async ({ page, request }) => {
      test.setTimeout(180_000)
      const oldName = `tm_rename_old_${suffix}`
      const newName = `tm_rename_new_${suffix}`
      const marker = `rename-keeper-${suffix}`
      try {
        assertSuccessfulSqlResult(
          await apiExecuteSql(request, {
            dataSourceId: dataSourceId!,
            databaseName,
            sql: dialect.createTableSql(dialect.normalizeId(oldName), 'id INT PRIMARY KEY, note VARCHAR(100)'),
          }),
          'create rename fixture',
        )
        assertSuccessfulSqlResult(
          await apiExecuteSql(request, {
            dataSourceId: dataSourceId!,
            databaseName,
            sql: dialect.insertSql(dialect.normalizeId(oldName), 'id, note', `1, '${marker}'`),
          }),
          'seed rename fixture',
        )
        await apiEvictMetadataCache(request, dataSourceId!)

        await openWorkbench(page)
        await expandTreeAndSearch(page, oldName)

        await openTreeContextMenu(page, tableTarget(oldName))
        await clickContextMenuPath(page, ['重命名'])
        const promptBox = page.locator('.el-message-box').last()
        await expect(promptBox).toBeVisible({ timeout: 10_000 })
        await expect(promptBox).toContainText(`将 表 "${dialect.normalizeId(oldName)}" 重命名为`)
        const input = promptBox.locator('input').first()
        await expect(input).toHaveValue(dialect.normalizeId(oldName))
        await input.fill(dialect.normalizeId(newName))
        const [renameResponse] = await Promise.all([
          page.waitForResponse(
            (res) => res.url().includes('/api/metadata/rename') && res.request().method() === 'POST',
            { timeout: 30_000 },
          ),
          promptBox.locator('button').filter({ hasText: '确认' }).last().click(),
        ])
        expect(renameResponse.status()).toBe(200)
        const renameBody = await renameResponse.json()
        expect(renameBody.code, `rename 业务码应为 200: ${JSON.stringify(renameBody).slice(0, 500)}`).toBe(200)
        await expectSuccessMessage(page, `已重命名为：${dialect.normalizeId(newName)}`)

        // 树刷新：新名出现、旧名消失
        const search = page.locator('.left-panel input').first()
        await search.fill(dialect.normalizeId(newName))
        await expect(treeNode(page, tableTarget(newName))).toBeVisible({ timeout: 20_000 })
        await search.fill(dialect.normalizeId(oldName))
        await expect(treeNode(page, tableTarget(oldName))).toHaveCount(0, { timeout: 10_000 })

        // API 回查：新表存在、旧表不存在、数据保留
        await apiEvictMetadataCache(request, dataSourceId!)
        const tables = await apiGetTables(request, dataSourceId!, databaseName)
        expect(tables.map(String)).toContain(dialect.normalizeId(newName))
        expect(tables.map(String)).not.toContain(dialect.normalizeId(oldName))

        const dataCheck = await apiExecuteSql(request, {
          dataSourceId: dataSourceId!,
          databaseName,
          sql: `SELECT note FROM ${dialect.quoteId(dialect.normalizeId(newName))} WHERE id = 1`,
        })
        assertSuccessfulSqlResult(dataCheck, 'rename data preserved')
        expect(JSON.stringify(dataCheck)).toContain(marker)

        // 清理
        await dropTableForce(request, newName)
      } finally {
        await dropTableForce(request, oldName)
        await dropTableForce(request, newName)
      }
    })

    test('删除表：树右键 → 确认弹窗 → DROP 真实执行 → 树与库双验证', async ({ page, request }) => {
      test.setTimeout(180_000)
      const tableName = `tm_drop_${suffix}`
      try {
        assertSuccessfulSqlResult(
          await apiExecuteSql(request, {
            dataSourceId: dataSourceId!,
            databaseName,
            sql: dialect.createTableSql(dialect.normalizeId(tableName), 'id INT PRIMARY KEY, note VARCHAR(100)'),
          }),
          'create drop fixture',
        )
        await apiEvictMetadataCache(request, dataSourceId!)

        await openWorkbench(page)
        await expandTreeAndSearch(page, tableName)

        await openTreeContextMenu(page, tableTarget(tableName))
        await clickContextMenuPath(page, ['删除表'])
        const confirmBox = page.locator('.el-message-box').last()
        await expect(confirmBox).toBeVisible({ timeout: 10_000 })
        // 确认弹窗文案按方言分叉：MySQL 风格是「确定要删除表 "xxx"」；
        // SQLServer / Oracle 的 DROP 带方言守卫（IF OBJECT_ID / PL/SQL 包装），
        // 弹窗显示「确定要执行以下删除语句吗」+ 完整方言化语句。两种都算正确确认。
        const confirmText = db.dbType === 'SQLServer' || db.dbType === 'Oracle'
          ? /确定要执行以下删除语句[\s\S]*(DROP TABLE|EXECUTE IMMEDIATE)/
          : `确定要删除表 "${dialect.normalizeId(tableName)}"`
        await expect(confirmBox).toContainText(confirmText)
        const [dropResponse] = await Promise.all([
          page.waitForResponse(
            (res) =>
              res.url().includes('/api/sql/execute') &&
              !res.url().includes('/select') &&
              res.request().method() === 'POST',
            { timeout: 30_000 },
          ),
          confirmBox.locator('button').filter({ hasText: '删除' }).last().click(),
        ])
        expect(dropResponse.status()).toBe(200)
        const dropBody = await dropResponse.json()
        expect(
          dropBody.data?.success ?? dropBody.success,
          `DROP 应真实执行成功: ${JSON.stringify(dropBody).slice(0, 800)}`,
        ).toBe(true)
        await expectSuccessMessage(page, `表 ${dialect.normalizeId(tableName)} 已删除`)

        // 树中表消失 — 先确保「表」文件夹展开，再断言表节点不存在
        const folderParent = schemaName ? [connectionName, databaseName, schemaName] : [connectionName, databaseName]
        await expandTreeNode(page, {
          type: 'folder',
          name: /^表(?:\s*\(\d[\d,]*\))?$/,
          parentNames: folderParent,
        })
        await expect(treeNode(page, tableTarget(tableName))).toHaveCount(0, { timeout: 20_000 })

        // API 确认表不存在
        await apiEvictMetadataCache(request, dataSourceId!)
        const tables = await apiGetTables(request, dataSourceId!, databaseName)
        expect(tables.map(String)).not.toContain(dialect.normalizeId(tableName))
        const probe = await apiExecuteSql(request, {
          dataSourceId: dataSourceId!,
          databaseName,
          sql: `SELECT * FROM ${dialect.quoteId(dialect.normalizeId(tableName))}`,
        }).catch(() => null)
        expect(probe === null || probe.success === false, '删除后 SELECT 应失败').toBeTruthy()
      } finally {
        await dropTableForce(request, tableName)
      }
    })
  })
}

// 声明不在测试范围内的方言。按 dbType 去重：单方言运行时（如只启用 Oracle），
// 另一方言的 Test 与 Test-Clean 两个槽位都不在 testDbs 里，不去重会生成
// 两个同名 describe，Playwright 直接报 duplicate test title 拒绝收集。
const skippedDialects = [...new Set(
  activeDbs
    .filter((d) => !testDbs.includes(d) && (d.dbType === 'Oracle' || d.dbType === 'SQLServer'))
    .map((d) => d.dbType),
)]
for (const dbType of skippedDialects) {
  test.describe(`对象树表节点右键菜单 - ${dbType} [SKIPPED]`, () => {
    test.skip('环境变量 E2E_TREE_MENU_DB_TYPES 未包含此方言或无 -Clean 配置', () => {})
  })
}
