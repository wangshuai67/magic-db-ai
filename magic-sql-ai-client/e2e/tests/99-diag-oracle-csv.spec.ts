/** 一次性诊断：Oracle 表右键快速导出 CSV 为何无下载 */
import { expect, test } from '../fixtures/authenticated.fixture'
import { clickContextMenuPath, expandTreeNode, openTreeContextMenu, treeNode } from '../helpers/object-tree-helpers'
import { apiCreateDataSource, apiDeleteDataSource, apiExecuteSql, apiEvictMetadataCache } from '../helpers/api-helpers'
import { getDatabaseByType } from '../config/databases'

const TABLE_FOLDER = /^表(?:\s*\(\d[\d,]*\))?$/

for (const ENGINE of ['Oracle', 'PostgreSQL'] as const) {
test(`诊断 ${ENGINE} 快速导出 CSV`, async ({ page, request }) => {
  const config = getDatabaseByType(ENGINE)!
  const isOracle = ENGINE === 'Oracle'
  const isPg = ENGINE === 'PostgreSQL'
  const execDb = isOracle ? 'E2E_TEST' : isPg ? 'postgres' : 'testdata'
  const connName = `E2E-Diag-${ENGINE}-${Date.now()}`
  const dsId = await apiCreateDataSource(request, { ...config, name: connName })
  const t = isOracle ? `DIAG_${Date.now().toString(36).toUpperCase()}` : `diag_${Date.now().toString(36)}`
  const qt = (n: string) => isOracle ? `"${n.toUpperCase()}"` : isPg ? `"${n}"` : `\`${n}\``
  try {
    await apiExecuteSql(request, { dataSourceId: dsId, databaseName: execDb,
      sql: `CREATE TABLE ${qt(t)} (${isOracle ? '"ID" NUMBER(19) PRIMARY KEY, "NAME" VARCHAR2(80)' : isPg ? '"id" BIGINT PRIMARY KEY, "name" VARCHAR(80)' : '`id` BIGINT PRIMARY KEY, `name` VARCHAR(80)'})` })
    await apiExecuteSql(request, { dataSourceId: dsId, databaseName: execDb,
      sql: isOracle ? `INSERT INTO ${qt(t)} VALUES (1, 'diag-alpha'), (2, 'diag-beta')` : `INSERT INTO ${qt(t)} VALUES (1, 'diag-alpha'), (2, 'diag-beta')` })
    await apiEvictMetadataCache(request, dsId)

    await page.addInitScript(() => {
      sessionStorage.setItem('session.localUnlocked', '1')
      localStorage.setItem('workbench.aiPanelCollapsed', 'true')
      localStorage.setItem('workbench.outputPanelCollapsed', 'true')
    })
    await page.goto('/workspace')
    await expect(page.locator('.workbench-main, .editor').first()).toBeVisible({ timeout: 20_000 })
    await expandTreeNode(page, { type: 'connection', name: connName }, 40_000)
    await expandTreeNode(page, { type: 'database', name: execDb, parentNames: [connName] }, 40_000)
    if (isPg) await expandTreeNode(page, { type: 'schema', name: 'public', parentNames: [connName, execDb] }, 40_000)
    const folderParents = isPg ? [connName, execDb, 'public'] : [connName, execDb]
    await expandTreeNode(page, { type: 'folder', name: TABLE_FOLDER, parentNames: folderParents }, 60_000)

    const tableNode = treeNode(page, { type: 'table', name: new RegExp(`^${t}$`, 'i'), parentNames: [...folderParents, TABLE_FOLDER] })
    for (let i = 0; i < 10 && (await tableNode.count()) === 0; i++) {
      const more = page.locator('.left-panel .tree-row.is-load-more:visible').first()
      if (!(await more.isVisible().catch(() => false))) break
      await more.click(); await page.waitForTimeout(600)
    }
    await expect(tableNode).toBeVisible({ timeout: 60_000 })

    // 先执行与 28 号相同的 DDL 步骤（还原真实前置：DDL tab 激活）
    const m1 = await openTreeContextMenu(page, { type: 'table', name: new RegExp(`^${t}$`, 'i'), parentNames: isPg ? [connName, execDb, 'public', TABLE_FOLDER] : [connName, execDb, TABLE_FOLDER] })
    await m1.locator('.ctx-item').filter({ hasText: '查看 DDL' }).first().click()
    await expect(page.locator('.el-tabs__item, .tab-item, [role="tab"]').filter({ hasText: new RegExp(t, 'i') }).first()).toBeVisible({ timeout: 20_000 })

    // 导出：抓 download、message 提示、新弹窗
    const messages: string[] = []
    page.on('console', msg => { if (msg.text().includes('[hasExportableRows]') || msg.type() === 'warning' || msg.type() === 'error') messages.push(msg.text().slice(0, 200)) })
    let downloadFired = false
    page.on('download', () => { downloadFired = true })
    const apiCalls: string[] = []
    page.on('response', async res => {
      if (res.url().includes('/api/sql/execute')) {
        let bodyInfo = ''
        try {
          const j = await res.json()
          bodyInfo = `rows=${j?.data?.data?.length ?? '?'} truncated=${j?.data?.truncated} sqlType=${j?.data?.sqlType} totalRows=${j?.data?.totalRows}`
        } catch { bodyInfo = 'body?' }
        apiCalls.push(`${res.status()} ${bodyInfo} :: ${(res.request().postDataJSON() as any)?.sql?.slice(0, 60)}`)
      }
    })
    // ElMessage 抓取：轮询前 6 秒（ElMessage 3s 自动消失）
    const seenToasts = new Set<string>()
    const toastPoll = page.locator('.el-message').allInnerTexts().then(async texts => {
      for (const x of texts) seenToasts.add(x)
    }).catch(() => undefined)
    void toastPoll
    const toastTimer = setInterval(async () => {
      const texts = await page.locator('.el-message').allInnerTexts().catch(() => [] as string[])
      for (const x of texts) seenToasts.add(x)
    }, 300)

    await openTreeContextMenu(page, { type: 'table', name: new RegExp(`^${t}$`, 'i'), parentNames: isPg ? [connName, execDb, 'public', TABLE_FOLDER] : [connName, execDb, TABLE_FOLDER] })
    await clickContextMenuPath(page, ['导出数据', '快速导出 CSV'], 20_000)
    await page.waitForTimeout(6000)
    clearInterval(toastTimer)

    console.log('[DIAG] downloadFired =', downloadFired)
    console.log('[DIAG] execute calls =', JSON.stringify(apiCalls, null, 1))
    console.log('[DIAG] toasts =', JSON.stringify([...seenToasts]))
    console.log('[DIAG] console warn/err =', JSON.stringify(messages))
    // 高级导出弹窗是否被打开（truncated 分流的特征）
    const advDialog = await page.locator('.el-dialog:visible, .el-drawer:visible').allInnerTexts().catch(() => [])
    console.log('[DIAG] dialogs =', JSON.stringify(advDialog.map(s => s.slice(0, 60))))
    await page.screenshot({ path: '.tmp/diag-oracle-csv.png', fullPage: false })
    console.log('[DIAG] screenshot saved')
  } finally {
    await apiExecuteSql(request, { dataSourceId: dsId, databaseName: execDb, sql: `DROP TABLE ${qt(t)}` }).catch(() => undefined)
    await apiDeleteDataSource(request, dsId).catch(() => undefined)
  }
})
}
