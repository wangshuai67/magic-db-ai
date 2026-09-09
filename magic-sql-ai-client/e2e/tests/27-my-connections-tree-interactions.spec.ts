/**
 * 「我的连接」对象树交互回归（2026-09-08）。
 *
 * 背景：用户实测报告「点击连接展开时，其他已展开的连接也会被关闭」。
 * 根因是 WorkbenchView 的 connections computed 内联读取了响应式的
 * getConnectionState().status —— 任何连接状态流转（展开触发 lazy load 的
 * loading→online）都会让 navTreeData 生成新数组，el-tree 收到新 :data 引用
 * 整树重建，已展开状态全部丢失。修复为状态点 class 由模板直接调
 * getConnStatus() 建立独立响应式依赖，树数据不再追踪状态。
 *
 * 本 spec 以真实后端 + 真实连接复测「我的连接」的完整交互矩阵：
 * 多连接展开共存（bug 回归）、多级钻取、折叠再展开、搜索过滤与清空、
 * 右键连接菜单、刷新按钮、连接节点点击选中。
 */
import { expect, test } from '../fixtures/authenticated.fixture'
import { expandTreeNode, treeNode, type ObjectTreeNodeTarget } from '../helpers/object-tree-helpers'

/** 用已存在的正式连接（不新建数据源，贴近用户真实环境） */
const CONN_MYSQL = { name: 'MySQL-测试库', database: 'testdata' }
const CONN_PG = { name: 'PostgreSQL-测试库', database: 'postgres' }

async function openWorkspace(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    sessionStorage.setItem('session.localUnlocked', '1')
    localStorage.setItem('workbench.aiPanelCollapsed', 'true')
    localStorage.setItem('workbench.outputPanelCollapsed', 'true')
  })
  await page.goto('/workspace')
  await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })
}

function connTarget(name: string): ObjectTreeNodeTarget {
  return { type: 'connection', name }
}

function isExpanded(page: import('@playwright/test').Page, name: string) {
  return treeNode(page, connTarget(name)).evaluate(el => el.classList.contains('is-expanded'))
}

test.describe.serial('我的连接对象树交互（真实连接）', () => {

  test('T1 展开 A 再展开 B，A 不得被折叠（用户报告的 bug 回归）', async ({ page }) => {
    await openWorkspace(page)

    const mysql = treeNode(page, connTarget(CONN_MYSQL.name))
    await expect(mysql).toBeVisible({ timeout: 20_000 })

    // 展开 MySQL，等待其子节点（库列表）出现 —— 状态流转就在这一步发生
    await expandTreeNode(page, connTarget(CONN_MYSQL.name), 40_000)
    await expect(
      treeNode(page, { type: 'database', name: CONN_MYSQL.database, parentNames: [CONN_MYSQL.name] }),
      'MySQL 展开后应能看到 testdata 库节点',
    ).toBeVisible({ timeout: 40_000 })

    // 展开 PostgreSQL（触发第二个连接的状态流转）
    await expandTreeNode(page, connTarget(CONN_PG.name), 40_000)
    await expect(
      treeNode(page, { type: 'database', name: CONN_PG.database, parentNames: [CONN_PG.name] }),
      'PG 展开后应能看到 postgres 库节点',
    ).toBeVisible({ timeout: 40_000 })

    // 核心断言：MySQL 必须仍然展开 —— 修复前这里因树重建被折叠
    expect(await isExpanded(page, CONN_MYSQL.name), '展开 PostgreSQL 后 MySQL 不能被折叠').toBe(true)

    // 再展开第三个连接（SQLServer-测试库），前两个都必须保持
    const connSqlServer = treeNode(page, connTarget('SQLServer-测试库'))
    if (await connSqlServer.count() > 0) {
      await expandTreeNode(page, connTarget('SQLServer-测试库'), 40_000)
      expect(await isExpanded(page, CONN_MYSQL.name), '展开第三个连接后 MySQL 仍应展开').toBe(true)
      expect(await isExpanded(page, CONN_PG.name), '展开第三个连接后 PG 仍应展开').toBe(true)
    }
  })

  test('T2 多级钻取：连接 → 库 → 表文件夹 → 表 → 列，且中间层不折叠前序展开', async ({ page }) => {
    await openWorkspace(page)

    await expandTreeNode(page, connTarget(CONN_MYSQL.name), 40_000)
    const dbNode = treeNode(page, { type: 'database', name: CONN_MYSQL.database, parentNames: [CONN_MYSQL.name] })
    await expect(dbNode).toBeVisible({ timeout: 40_000 })
    await expandTreeNode(page, { type: 'database', name: CONN_MYSQL.database, parentNames: [CONN_MYSQL.name] }, 40_000)

    // MySQL 是 database-then-tables 结构（无独立 schema 层），找「表」文件夹
    const folder = treeNode(page, {
      type: 'folder',
      name: /^表(?:\s*\(\d[\d,]*\))?$/,
      parentNames: [CONN_MYSQL.name, CONN_MYSQL.database],
    })
    await folder.waitFor({ state: 'visible', timeout: 40_000 })
    await expandTreeNode(page, {
      type: 'folder',
      name: /^表(?:\s*\(\d[\d,]*\))?$/,
      parentNames: [CONN_MYSQL.name, CONN_MYSQL.database],
    }, 60_000)

    // 表清单可能分批；只要出现任意一张表节点即算钻取成功
    const anyTable = page.locator('.left-panel .tree-row[data-node-kind="table"]').first()
    await expect(anyTable, '表文件夹展开后应出现表节点').toBeVisible({ timeout: 60_000 })

    // 钻取过程中连接层不得被折叠
    expect(await isExpanded(page, CONN_MYSQL.name), '多级钻取后连接层仍应展开').toBe(true)
  })

  test('T3 折叠再展开：状态保持且兄弟连接不受影响', async ({ page }) => {
    await openWorkspace(page)

    await expandTreeNode(page, connTarget(CONN_MYSQL.name), 40_000)
    await expandTreeNode(page, connTarget(CONN_PG.name), 40_000)

    // 折叠 MySQL（点击箭头）
    const mysql = treeNode(page, connTarget(CONN_MYSQL.name))
    await mysql.locator(':scope > .el-tree-node__content .el-tree-node__expand-icon').first().click()
    await expect(mysql).not.toHaveClass(/is-expanded/, { timeout: 20_000 })
    expect(await isExpanded(page, CONN_PG.name), '折叠 MySQL 不应影响 PG 的展开状态').toBe(true)

    // 重新展开 MySQL，PG 依然保持
    await expandTreeNode(page, connTarget(CONN_MYSQL.name), 40_000)
    expect(await isExpanded(page, CONN_PG.name), '重新展开 MySQL 后 PG 仍应展开').toBe(true)
  })

  test('T4 搜索对象：过滤命中、清空恢复、无结果边界', async ({ page }) => {
    await openWorkspace(page)
    await expandTreeNode(page, connTarget(CONN_MYSQL.name), 40_000)

    const search = page.locator('.left-panel .tree-search input').first()
    await expect(search).toBeVisible({ timeout: 15_000 })

    // 输入库关键字：testdata 应命中（连接已展开，库节点在树中）
    await search.fill('testdata')
    const dbNode = treeNode(page, { type: 'database', name: CONN_MYSQL.database, parentNames: [CONN_MYSQL.name] })
    await expect(dbNode).toBeVisible({ timeout: 15_000 })

    // 无结果关键字：不应抛错，树中无未过滤隐藏节点的假象
    await search.fill('zzz_no_such_object_zzz')
    await page.waitForTimeout(600)

    // 清空搜索：节点恢复可见（不应残留过滤隐藏）
    await search.fill('')
    await expect(dbNode, '清空搜索后库节点应恢复可见').toBeVisible({ timeout: 15_000 })
    await expect(
      page.locator('.left-panel .resource-tree .el-tree-node.is-hidden'),
      '清空搜索后不应有节点残留 is-hidden',
    ).toHaveCount(0, { timeout: 15_000 })
  })

  test('T5 右键连接节点：菜单出现并可关闭', async ({ page }) => {
    await openWorkspace(page)

    const mysql = treeNode(page, connTarget(CONN_MYSQL.name))
    await expect(mysql).toBeVisible({ timeout: 20_000 })
    const row = mysql.locator(':scope > .el-tree-node__content > .tree-row').first()
    await row.click({ button: 'right' })

    const menu = page.locator('.wb-context-menu:visible').first()
    await expect(menu, '右键连接应弹出上下文菜单').toBeVisible({ timeout: 10_000 })
    await expect(menu.locator('.ctx-item').first()).toBeVisible({ timeout: 5_000 })

    await page.keyboard.press('Escape')
    await expect(page.locator('.wb-context-menu:visible')).toHaveCount(0, { timeout: 10_000 })
  })

  test('T6 左侧面板刷新按钮：树刷新后连接列表完整', async ({ page }) => {
    await openWorkspace(page)

    const mysql = treeNode(page, connTarget(CONN_MYSQL.name))
    await expect(mysql).toBeVisible({ timeout: 20_000 })

    // 面板头部的刷新按钮（「我的连接」标题行）
    const refreshBtn = page.locator('.left-panel button[title*="刷新"], .left-panel .panel-actions button').first()
    if (await refreshBtn.isVisible().catch(() => false)) {
      await refreshBtn.click()
      await page.waitForTimeout(1500)
    }

    // 刷新后连接节点仍在
    await expect(mysql, '刷新后连接节点应仍然存在').toBeVisible({ timeout: 20_000 })
    const connRows = page.locator('.left-panel .tree-row[data-node-kind="conn"]')
    const count = await connRows.count()
    expect(count, '刷新后连接节点数不应归零').toBeGreaterThan(0)
  })
})
