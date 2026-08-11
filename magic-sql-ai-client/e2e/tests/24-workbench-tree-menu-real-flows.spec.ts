import { expect, test, type Page } from '../fixtures/authenticated.fixture'
import * as path from 'node:path'
import * as fs from 'node:fs/promises'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSelect,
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

/**
 * 对象树表节点右键菜单 —— SQLite 真实库全流程 E2E。
 * 不止验证菜单可点：每条链路都走到真实执行结果并回查库中数据。
 * 覆盖：重命名 UI 链路、删除表成功路径、生成 INSERT/UPDATE/SELECT 真实执行、
 * 复制为 CSV/JSON/INSERT SQL 真实内容、ER 图树入口真实渲染。
 */

const runId = createRunId()
const suffix = runId.replace(/[^a-zA-Z0-9_]/g, '_').slice(-10)
const connectionName = `E2E-SQLite-TreeMenu-${runId}`
const dataDir = path.resolve(process.cwd(), '..', '.data', `tree-menu-e2e-${suffix}`)
const sqliteFile = path.join(dataDir, 'tree-menu.db')

let dataSourceId: number | undefined
let originalSqlSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | undefined

function tableTarget(tableName: string): ObjectTreeNodeTarget {
  return {
    type: 'table',
    name: tableName,
    parentNames: [connectionName, 'main', /^表(?:\s*\(\d[\d,]*\))?$/],
  }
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
  await expandTreeNode(page, { type: 'database', name: 'main', parentNames: [connectionName] })
  await expandTreeNode(page, {
    type: 'folder',
    name: /^表(?:\s*\(\d[\d,]*\))?$/,
    parentNames: [connectionName, 'main'],
  })
  const search = page.locator('.left-panel input').first()
  await expect(search).toBeVisible()
  await search.fill(tableName)
  await expect(treeNode(page, tableTarget(tableName))).toBeVisible({ timeout: 20_000 })
}

// 本应用通过 ESM 方式加载 monaco，不暴露 window.monaco 全局，
// 因此编辑器交互走 DOM：读 .view-lines 文本，写用 keyboard.insertText
// （insertText 不触发 monaco 自动补全闭合括号/引号，keyboard.type 会）。
async function waitForMonacoEditor(page: Page): Promise<void> {
  await expect(page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first()).toBeVisible({ timeout: 15_000 })
}

async function getEditorValue(page: Page): Promise<string> {
  await waitForMonacoEditor(page)
  // monaco .view-lines 渲染时使用 &nbsp;（U+00A0 等），断言前统一成普通空格
  const text = (await page.locator('.sql-monaco-host .view-lines, .monaco-editor .view-lines').first().textContent()) || ''
  return text.replace(/[   -   　]/g, ' ')
}

async function setEditorValue(page: Page, sql: string): Promise<void> {
  await waitForMonacoEditor(page)
  const host = page.locator('.sql-monaco-host, .monaco-editor').first()
  await host.click()
  await page.keyboard.press('Control+a')
  if (sql) await page.keyboard.insertText(sql)
  else await page.keyboard.press('Delete')
}

async function runEditorSql(page: Page, kind: 'select' | 'dml') {
  // 工作台对 SELECT 会先尝试 /execute/select（服务端分页），但 canUseServerPagedQuery
  // 判不上的语句会直接走通用 /execute；因此 select 两种端点都接受，靠 sqlType/data 断言。
  const match = (url: string) =>
    kind === 'select'
      ? url.includes('/api/sql/execute')
      : url.includes('/api/sql/execute') && !url.includes('/api/sql/execute/select')
  // 「运行」默认跑光标处的当前语句；光标落在语句末尾空行时会空跑。
  // 先全选让执行走 selection 模式，与光标位置无关。
  const host = page.locator('.sql-monaco-host, .monaco-editor').first()
  await host.click()
  await page.keyboard.press('Control+a')
  const [response] = await Promise.all([
    page.waitForResponse((res) => match(res.url()) && res.request().method() === 'POST', { timeout: 30_000 }),
    page.locator('.sql-action-btn.sql-ico-run').first().click(),
  ])
  expect(response.status(), `${kind} HTTP status`).toBe(200)
  const json = await response.json()
  expect(json.code, `${kind} business code: ${JSON.stringify(json).slice(0, 800)}`).toBe(200)
  expect(json.data?.success, `${kind} SQL success: ${JSON.stringify(json).slice(0, 800)}`).toBe(true)
  if (kind === 'select') {
    const sqlType = String(json.data?.sqlType || json.data?.batchItems?.[0]?.sqlType || '').toUpperCase()
    const rows = json.data?.data ?? json.data?.batchItems?.[0]?.data
    expect(
      sqlType === 'QUERY' || Array.isArray(rows),
      `SELECT 应返回查询结果: ${JSON.stringify(json).slice(0, 800)}`,
    ).toBeTruthy()
  }
  return json.data
}

async function expectSuccessMessage(page: Page, text: string | RegExp, timeout = 15_000): Promise<void> {
  await expect(page.locator('.el-message--success').filter({ hasText: text }).last()).toBeVisible({ timeout })
}

async function dropTableForce(request: any, tableName: string): Promise<void> {
  if (!dataSourceId) return
  await apiExecuteSql(request, {
    dataSourceId,
    databaseName: 'main',
    sql: `DROP TABLE IF EXISTS "${tableName}"`,
  }).catch(() => undefined)
  await apiEvictMetadataCache(request, dataSourceId).catch(() => undefined)
}

test.describe('对象树表节点右键菜单 — SQLite 真实执行链路', () => {
  test.describe.configure({ mode: 'serial', retries: 0 })

  test.beforeAll(async ({ request }) => {
    await fs.mkdir(dataDir, { recursive: true })
    // 删除表 / 重命名会被 SQL 安全守卫拦截（既有用例只测了拦截路径），
    // 本 spec 走成功路径，先关闭守卫并在 afterAll 恢复。
    originalSqlSafety = await apiGetSqlSafety(request)
    await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
    dataSourceId = await apiCreateDataSource(request, {
      name: connectionName,
      dbType: 'SQLite',
      host: '',
      port: 0,
      databaseName: sqliteFile,
      username: '',
      password: '',
      driverClass: 'org.sqlite.JDBC',
      url: `jdbc:sqlite:${sqliteFile.replace(/\\/g, '/')}`,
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
      { label: 'remove sqlite data dir', run: () => fs.rm(dataDir, { recursive: true, force: true }) },
    ])
    expect(failures, `afterAll cleanup failed: ${JSON.stringify(failures)}`).toEqual([])
  })

  test('重命名：树右键 → prompt 输入新名 → 树刷新 + 数据保留', async ({ page, request }) => {
    // 2026-08-01 复核：此前记录的 NoClassDefFoundError: jakarta.validation.constraints.Pattern$Flag
    // 不是产品 bug —— 当时 :18080 的进程运行期间 boot jar 被重新打包覆盖，
    // @Pattern 这类懒加载嵌套类到首次校验时才去读已失效的 jar 偏移量而报错。
    // 用同一个 jar 起干净进程后 /api/metadata/rename 全链路通过（校验 400 / 重命名 200 / 数据保留），
    // 故移除 fixme。若再次出现该报错，先确认后端进程是否早于 jar 时间戳。
    test.setTimeout(180_000)
    const oldName = `tm_rename_old_${suffix}`
    const newName = `tm_rename_new_${suffix}`
    const marker = `rename-keeper-${suffix}`
    try {
      assertSuccessfulSqlResult(await apiExecuteSql(request, {
        dataSourceId: dataSourceId!,
        databaseName: 'main',
        sql: `CREATE TABLE "${oldName}" (id INTEGER PRIMARY KEY, note TEXT NOT NULL)`,
      }), 'create rename fixture')
      assertSuccessfulSqlResult(await apiExecuteSql(request, {
        dataSourceId: dataSourceId!,
        databaseName: 'main',
        sql: `INSERT INTO "${oldName}" (id, note) VALUES (1, '${marker}')`,
      }), 'seed rename fixture')
      await apiEvictMetadataCache(request, dataSourceId!)

      await openWorkbench(page)
      await expandTreeAndSearch(page, oldName)

      await openTreeContextMenu(page, tableTarget(oldName))
      await clickContextMenuPath(page, ['重命名'])
      const promptBox = page.locator('.el-message-box').last()
      await expect(promptBox).toBeVisible({ timeout: 10_000 })
      await expect(promptBox).toContainText(`将 表 "${oldName}" 重命名为`)
      const input = promptBox.locator('input').first()
      await expect(input).toHaveValue(oldName)
      await input.fill(newName)
      const [renameResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/metadata/rename') && res.request().method() === 'POST', { timeout: 30_000 }),
        promptBox.locator('button').filter({ hasText: '确认' }).last().click(),
      ])
      expect(renameResponse.status()).toBe(200)
      const renameBody = await renameResponse.json()
      expect(
        renameBody.code,
        `rename 业务码应为 200（当前后端 bug 会返回 500 + NoClassDefFoundError）: ${JSON.stringify(renameBody).slice(0, 500)}`,
      ).toBe(200)
      await expectSuccessMessage(page, `已重命名为：${newName}`)

      // 树刷新：新名出现、旧名消失
      const search = page.locator('.left-panel input').first()
      await search.fill(newName)
      await expect(treeNode(page, tableTarget(newName))).toBeVisible({ timeout: 20_000 })
      await search.fill(oldName)
      await expect(treeNode(page, tableTarget(oldName))).toHaveCount(0, { timeout: 10_000 })

      // API 回查：新表存在、旧表不存在、数据保留
      await apiEvictMetadataCache(request, dataSourceId!)
      const tables = await apiGetTables(request, dataSourceId!, 'main')
      expect(tables.map(String)).toContain(newName)
      expect(tables.map(String)).not.toContain(oldName)
      const rows = await apiExecuteSelect(request, {
        dataSourceId: dataSourceId!,
        databaseName: 'main',
        sql: `SELECT * FROM "${newName}" ORDER BY id`,
      })
      expect(rows.data).toHaveLength(1)
      expect(rows.data[0].note).toBe(marker)
    } finally {
      await dropTableForce(request, oldName)
      await dropTableForce(request, newName)
    }
  })

  test('删除表：树右键 → 确认弹窗 → DROP 真实执行 → 树与库双验证', async ({ page, request }) => {
    test.setTimeout(180_000)
    const tableName = `tm_drop_${suffix}`
    try {
      assertSuccessfulSqlResult(await apiExecuteSql(request, {
        dataSourceId: dataSourceId!,
        databaseName: 'main',
        sql: `CREATE TABLE "${tableName}" (id INTEGER PRIMARY KEY, note TEXT)`,
      }), 'create drop fixture')
      await apiEvictMetadataCache(request, dataSourceId!)

      await openWorkbench(page)
      await expandTreeAndSearch(page, tableName)

      await openTreeContextMenu(page, tableTarget(tableName))
      await clickContextMenuPath(page, ['删除表'])
      const confirmBox = page.locator('.el-message-box').last()
      await expect(confirmBox).toBeVisible({ timeout: 10_000 })
      await expect(confirmBox).toContainText(`确定要删除表 "${tableName}"`)
      const [dropResponse] = await Promise.all([
        page.waitForResponse((res) => res.url().includes('/api/sql/execute') && !res.url().includes('/select') && res.request().method() === 'POST', { timeout: 30_000 }),
        confirmBox.locator('button').filter({ hasText: '删除' }).last().click(),
      ])
      expect(dropResponse.status()).toBe(200)
      const dropBody = await dropResponse.json()
      expect(
        dropBody.data?.success ?? dropBody.success,
        `DROP 应真实执行成功（守卫已在本 spec 关闭）: ${JSON.stringify(dropBody).slice(0, 800)}`,
      ).toBe(true)
      await expectSuccessMessage(page, `表 ${tableName} 已删除`)

      // 树中表消失 — 先确保「表」文件夹展开（避免折叠时的假通过），再断言表节点不存在
      await expandTreeNode(page, { type: 'folder', name: /^表(?:\s*\(\d[\d,]*\))?$/, parentNames: [connectionName, 'main'] })
      await expect(treeNode(page, tableTarget(tableName))).toHaveCount(0, { timeout: 20_000 })

      // API 确认表不存在
      await apiEvictMetadataCache(request, dataSourceId!)
      const tables = await apiGetTables(request, dataSourceId!, 'main')
      expect(tables.map(String)).not.toContain(tableName)
      const probe = await apiExecuteSql(request, {
        dataSourceId: dataSourceId!,
        databaseName: 'main',
        sql: `SELECT * FROM "${tableName}"`,
      }).catch(() => null)
      expect(probe === null || probe.success === false, '删除后 SELECT 应失败').toBeTruthy()
    } finally {
      await dropTableForce(request, tableName)
    }
  })

  test('生成 INSERT/UPDATE/SELECT：SQL 进编辑器 → 占位符改合法值真实执行 → API 回查数据变化', async ({ page, request }) => {
    test.setTimeout(240_000)
    const tableName = `tm_gen_${suffix}`
    const marker = `gen-marker-${suffix}`
    const inserted = `gen-inserted-${suffix}`
    const updated = `gen-updated-${suffix}`
    try {
      assertSuccessfulSqlResult(await apiExecuteSql(request, {
        dataSourceId: dataSourceId!,
        databaseName: 'main',
        sql: `CREATE TABLE "${tableName}" (id INTEGER PRIMARY KEY, name TEXT NOT NULL, qty INTEGER NOT NULL)`,
      }), 'create gen fixture')
      assertSuccessfulSqlResult(await apiExecuteSql(request, {
        dataSourceId: dataSourceId!,
        databaseName: 'main',
        sql: `INSERT INTO "${tableName}" (id, name, qty) VALUES (1, '${marker}', 5), (2, 'gen-second', 6)`,
      }), 'seed gen fixture')
      await apiEvictMetadataCache(request, dataSourceId!)

      await openWorkbench(page)
      await expandTreeAndSearch(page, tableName)
      await waitForMonacoEditor(page)

      // --- 生成 INSERT → 占位符替换为合法值 → 执行 ---
      await setEditorValue(page, '')
      await openTreeContextMenu(page, tableTarget(tableName))
      await clickContextMenuPath(page, ['生成 INSERT'])
      await expect.poll(() => getEditorValue(page), { timeout: 15_000 }).toContain('INSERT INTO')
      const genInsert = await getEditorValue(page)
      expect(genInsert).toContain(tableName)
      expect(genInsert).toContain('?')
      await setEditorValue(page, `INSERT INTO "${tableName}" (id, name, qty) VALUES (100, '${inserted}', 7);`)
      await runEditorSql(page, 'dml')
      let rows = await apiExecuteSelect(request, {
        dataSourceId: dataSourceId!,
        databaseName: 'main',
        sql: `SELECT * FROM "${tableName}" WHERE id = 100`,
      })
      expect(rows.data).toHaveLength(1)
      expect(rows.data[0].name).toBe(inserted)
      expect(Number(rows.data[0].qty)).toBe(7)

      // --- 生成 UPDATE → 占位符替换为合法值 → 执行 ---
      await setEditorValue(page, '')
      await openTreeContextMenu(page, tableTarget(tableName))
      await clickContextMenuPath(page, ['生成 UPDATE'])
      await expect.poll(() => getEditorValue(page), { timeout: 15_000 }).toContain('UPDATE')
      const genUpdate = await getEditorValue(page)
      expect(genUpdate).toContain(tableName)
      expect(genUpdate).toContain('SET')
      expect(genUpdate).toContain('WHERE')
      await setEditorValue(page, `UPDATE "${tableName}" SET name = '${updated}', qty = 8 WHERE id = 1;`)
      await runEditorSql(page, 'dml')
      rows = await apiExecuteSelect(request, {
        dataSourceId: dataSourceId!,
        databaseName: 'main',
        sql: `SELECT * FROM "${tableName}" WHERE id = 1`,
      })
      expect(rows.data).toHaveLength(1)
      expect(rows.data[0].name).toBe(updated)
      expect(Number(rows.data[0].qty)).toBe(8)

      // --- 生成 SELECT → 直接执行 → 结果面板出现预期行 ---
      await setEditorValue(page, '')
      await openTreeContextMenu(page, tableTarget(tableName))
      await clickContextMenuPath(page, ['生成 SELECT'])
      await expect.poll(() => getEditorValue(page), { timeout: 15_000 }).toContain('SELECT')
      const genSelect = await getEditorValue(page)
      expect(genSelect.toUpperCase()).toContain('SELECT')
      expect(genSelect).toContain(tableName)
      const selectData = await runEditorSql(page, 'select')
      const selectRows = selectData.data ?? selectData.batchItems?.[0]?.data ?? []
      const resultNames = (selectRows as Record<string, unknown>[]).map((row) => String(row.name))
      expect(resultNames).toContain(updated)
      expect(resultNames).toContain(inserted)
      await expect(page.locator('.result, .output-panel').first()).toContainText(updated, { timeout: 15_000 })
    } finally {
      await dropTableForce(request, tableName)
    }
  })

  test('复制为 CSV/JSON/INSERT SQL：剪贴板内容与库中真实数据一致', async ({ page, request, context }) => {
    test.setTimeout(240_000)
    const tableName = `tm_copy_${suffix}`
    const marker = `copy-marker-${suffix}`
    try {
      assertSuccessfulSqlResult(await apiExecuteSql(request, {
        dataSourceId: dataSourceId!,
        databaseName: 'main',
        sql: `CREATE TABLE "${tableName}" (id INTEGER PRIMARY KEY, name TEXT NOT NULL, qty INTEGER NOT NULL)`,
      }), 'create copy fixture')
      assertSuccessfulSqlResult(await apiExecuteSql(request, {
        dataSourceId: dataSourceId!,
        databaseName: 'main',
        sql: `INSERT INTO "${tableName}" (id, name, qty) VALUES (1, '${marker}', 11), (2, 'copy-second', 22)`,
      }), 'seed copy fixture')
      await apiEvictMetadataCache(request, dataSourceId!)

      await openWorkbench(page)
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin })
      await expandTreeAndSearch(page, tableName)

      const readClipboard = async (mustContain: string): Promise<string> => {
        let text = ''
        await expect.poll(async () => {
          text = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')
          return text
        }, { message: `等待剪贴板包含 ${mustContain}`, timeout: 15_000 }).toContain(mustContain)
        return text
      }
      const copyAs = async (label: string): Promise<string> => {
        await openTreeContextMenu(page, tableTarget(tableName))
        await clickContextMenuPath(page, ['复制为', label])
        await expectSuccessMessage(page, '已复制', 30_000)
        return readClipboard(marker)
      }

      // CSV：表头 + 真实数据行
      const csv = await copyAs('CSV')
      const csvLines = csv.split('\n').filter(line => line.trim())
      expect(csvLines.length).toBeGreaterThanOrEqual(3)
      expect(csvLines[0]).toContain('id')
      expect(csvLines[0]).toContain('name')
      expect(csvLines[0]).toContain('qty')
      expect(csvLines[1]).toContain(marker)
      expect(csvLines[1]).toContain('11')
      expect(csvLines[2]).toContain('copy-second')

      // JSON：解析后与库中行一致
      const jsonText = await copyAs('JSON')
      const jsonRows = JSON.parse(jsonText) as Record<string, unknown>[]
      expect(Array.isArray(jsonRows)).toBeTruthy()
      expect(jsonRows).toHaveLength(2)
      expect(jsonRows[0].name).toBe(marker)
      expect(Number(jsonRows[0].qty)).toBe(11)
      expect(jsonRows[1].name).toBe('copy-second')

      // INSERT SQL：含真实值的可执行语句
      const insertSql = await copyAs('INSERT SQL')
      expect(insertSql).toContain('INSERT INTO')
      expect(insertSql).toContain(tableName)
      expect(insertSql).toContain(`'${marker}'`)
      expect(insertSql).toContain('11')
      // 真实可执行性回查：把复制的 INSERT 落到新表执行
      const replayTable = `tm_copy_replay_${suffix}`
      try {
        assertSuccessfulSqlResult(await apiExecuteSql(request, {
          dataSourceId: dataSourceId!,
          databaseName: 'main',
          sql: `CREATE TABLE "${replayTable}" (id INTEGER PRIMARY KEY, name TEXT NOT NULL, qty INTEGER NOT NULL)`,
        }), 'create replay table')
        const replaySql = insertSql.replace(new RegExp(tableName, 'g'), replayTable)
        assertSuccessfulSqlResult(await apiExecuteSql(request, {
          dataSourceId: dataSourceId!,
          databaseName: 'main',
          sql: replaySql,
        }), 'replay copied INSERT SQL')
        const replayRows = await apiExecuteSelect(request, {
          dataSourceId: dataSourceId!,
          databaseName: 'main',
          sql: `SELECT * FROM "${replayTable}" ORDER BY id`,
        })
        expect(replayRows.data).toHaveLength(2)
        expect(replayRows.data[0].name).toBe(marker)
      } finally {
        await dropTableForce(request, replayTable)
      }
    } finally {
      await dropTableForce(request, tableName)
    }
  })

  test('ER 图：树右键入口 → 弹窗真实渲染出包含该表的节点', async ({ page, request }) => {
    // 2026-08-01 复核：此前记录的 table-detail 对带 FK 的 SQLite 表返回 500
    // （NoClassDefFoundError: org.sqlite.jdbc3...ImportedKeyFinder$ForeignKey）
    // 与 rename 那条同因 —— 运行中的后端进程被覆盖了 boot jar，懒加载嵌套类读到失效偏移量。
    // 干净进程上 table-detail 正常返回 foreignKeys，故本用例改为建真 FK 并断言关系边。
    test.setTimeout(180_000)
    const parentTable = `tm_er_parent_${suffix}`
    const childTable = `tm_er_child_${suffix}`
    try {
      assertSuccessfulSqlResult(await apiExecuteSql(request, {
        dataSourceId: dataSourceId!,
        databaseName: 'main',
        sql: `CREATE TABLE "${parentTable}" (id INTEGER PRIMARY KEY, label TEXT NOT NULL)`,
      }), 'create er parent')
      assertSuccessfulSqlResult(await apiExecuteSql(request, {
        dataSourceId: dataSourceId!,
        databaseName: 'main',
        sql: `CREATE TABLE "${childTable}" (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL REFERENCES "${parentTable}"(id))`,
      }), 'create er child')
      await apiEvictMetadataCache(request, dataSourceId!)

      await openWorkbench(page)
      await expandTreeAndSearch(page, childTable)

      await openTreeContextMenu(page, tableTarget(childTable))
      await clickContextMenuPath(page, ['ER 图…'])
      const dialog = page.locator('.el-dialog.er-dialog, .er-dialog').last()
      await expect(dialog).toBeVisible({ timeout: 15_000 })
      await expect(dialog.locator('.er-loading')).toHaveCount(0, { timeout: 30_000 })
      await expect(dialog.locator('.er-error')).toHaveCount(0)
      // 真实渲染出两张表节点（含列与 PK 标记，非 mock）
      await expect(dialog.locator('.er-node-header').filter({ hasText: childTable })).toBeVisible({ timeout: 20_000 })
      await expect(dialog.locator('.er-node-header').filter({ hasText: parentTable })).toBeVisible({ timeout: 20_000 })
      // FK 已被 table-detail 正确带出：2 张表 + 1 条关系边
      await expect(dialog.locator('.er-info')).toContainText('2 张表')
      await expect(dialog.locator('.er-info')).toContainText('1 个关系')
      const childNode = dialog.locator('.er-node').filter({ hasText: childTable })
      await expect(childNode.locator('.er-col-name').filter({ hasText: 'parent_id' })).toBeVisible()
      await expect(childNode.locator('.er-col-badge').filter({ hasText: 'PK' })).toBeVisible()
      // parent_id 上应有 FK 标记
      await expect(childNode.locator('.er-col-badge').filter({ hasText: 'FK' })).toBeVisible()
      await dialog.locator('.el-dialog__headerbtn').first().click()
      await expect(dialog).toBeHidden({ timeout: 10_000 })
    } finally {
      await dropTableForce(request, childTable)
      await dropTableForce(request, parentTable)
    }
  })
})
