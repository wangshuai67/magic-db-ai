import { APIRequestContext, expect, Page } from '@playwright/test'
import type { DesignerDialect } from '../config/designer-dialects'
import { quoteIdentifier } from './designer-helpers'
import { apiExecuteSql, apiGetSqlSafety, apiUpdateSqlSafety } from './api-helpers'

/**
 * SQL 控制台 E2E 的跨厂商夹具。
 *
 * 与 designer-helpers 的 buildCreateTableSql 分开写，原因有两个：
 *  1. 这里的 id 必须由测试显式赋值，不能用自增/IDENTITY —— 分页断言要按 id 排序取
 *     确定的行区间，自增列在 ClickHouse / Oracle 上形态各异，反而引入噪声。
 *  2. ClickHouse 必须带 ENGINE 才能建表，而设计器夹具走的是另一条路径。
 */

/** 各方言建表尾缀。ClickHouse 没有 ENGINE 直接建表失败。 */
function createTableSuffix(dialect: DesignerDialect): string {
  if (dialect.dbType === 'ClickHouse') return ' ENGINE = MergeTree ORDER BY id'
  return ''
}

/** 整数列类型：ClickHouse 不认 BIGINT 之外还得避开 NOT NULL 语法差异。 */
function intType(dialect: DesignerDialect): string {
  if (dialect.dbType === 'ClickHouse') return 'Int64'
  if (dialect.dbType === 'Oracle') return 'NUMBER(12)'
  if (dialect.dbType === 'SQLite') return 'INTEGER'
  return 'BIGINT'
}

function stringType(dialect: DesignerDialect, len: number): string {
  if (dialect.dbType === 'ClickHouse') return 'String'
  if (dialect.dbType === 'Oracle') return `VARCHAR2(${len})`
  if (dialect.dbType === 'SQLite') return 'TEXT'
  return `VARCHAR(${len})`
}

/**
 * 建一张 id / label / score 三列表。不加 PRIMARY KEY：
 * ClickHouse 用 ORDER BY 代替，Oracle/PG/MSSQL 加不加都不影响本套断言，
 * 少一个跨方言分支就少一处翻车点。
 */
export function buildConsoleTableSql(tableName: string, dialect: DesignerDialect): string {
  const qt = (n: string) => quoteIdentifier(n, dialect)
  return `CREATE TABLE ${qt(tableName)} (
  ${qt('id')} ${intType(dialect)},
  ${qt('label')} ${stringType(dialect, 40)},
  ${qt('score')} ${intType(dialect)}
)${createTableSuffix(dialect)}`
}

/**
 * 批量 INSERT。Oracle 不支持多行 VALUES，必须走 INSERT ALL ... SELECT * FROM dual，
 * 其余厂商（含 ClickHouse / SQL Server / PG / SQLite）都吃多行 VALUES。
 */
export function buildBulkInsertSql(
  tableName: string,
  dialect: DesignerDialect,
  rows: { id: number; label: string; score: number }[],
): string {
  const qt = (n: string) => quoteIdentifier(n, dialect)
  const cols = `(${qt('id')}, ${qt('label')}, ${qt('score')})`
  if (dialect.dbType === 'Oracle') {
    const body = rows
      .map(r => `  INTO ${qt(tableName)} ${cols} VALUES (${r.id}, '${r.label}', ${r.score})`)
      .join('\n')
    return `INSERT ALL\n${body}\nSELECT * FROM dual`
  }
  const values = rows.map(r => `(${r.id}, '${r.label}', ${r.score})`).join(', ')
  return `INSERT INTO ${qt(tableName)} ${cols} VALUES ${values}`
}

export function buildDropConsoleTableSql(tableName: string, dialect: DesignerDialect): string {
  const qt = (n: string) => quoteIdentifier(n, dialect)
  if (dialect.dbType === 'Oracle') return `DROP TABLE ${qt(tableName)}`
  return `DROP TABLE IF EXISTS ${qt(tableName)}`
}

/** 关掉安全守卫跑一段 DDL/DML，跑完恢复原设置。 */
export async function withGuardDisabled<T>(
  request: APIRequestContext,
  fn: () => Promise<T>,
): Promise<T> {
  const original = await apiGetSqlSafety(request)
  await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
  try {
    return await fn()
  } finally {
    await apiUpdateSqlSafety(request, original)
  }
}

/** 建表并灌 rowCount 行，id 从 1 连续递增。分块提交，避免单条 SQL 过长。 */
export async function seedConsoleTable(
  request: APIRequestContext,
  dataSourceId: number,
  databaseName: string,
  dialect: DesignerDialect,
  tableName: string,
  rowCount: number,
) {
  await withGuardDisabled(request, async () => {
    const drop = await apiExecuteSql(request, {
      dataSourceId,
      databaseName,
      sql: buildDropConsoleTableSql(tableName, dialect),
    })
    // Oracle 的 DROP 没有 IF EXISTS，表不存在时报 ORA-00942，属于预期。
    const missingOracle = dialect.dbType === 'Oracle' && /ORA-00942/.test(drop.message || '')
    expect(drop.success || missingOracle, drop.message || `drop ${tableName} failed`).toBe(true)

    const create = await apiExecuteSql(request, {
      dataSourceId,
      databaseName,
      sql: buildConsoleTableSql(tableName, dialect),
    })
    expect(create.success, create.message || `create ${tableName} failed`).toBe(true)

    const CHUNK = 50
    for (let start = 1; start <= rowCount; start += CHUNK) {
      const rows = []
      for (let id = start; id < start + CHUNK && id <= rowCount; id++) {
        rows.push({ id, label: `row_${String(id).padStart(4, '0')}`, score: id * 2 })
      }
      const insert = await apiExecuteSql(request, {
        dataSourceId,
        databaseName,
        sql: buildBulkInsertSql(tableName, dialect, rows),
      })
      expect(insert.success, insert.message || `seed ${tableName} failed at id ${start}`).toBe(true)
    }
  })
}

export async function dropConsoleTable(
  request: APIRequestContext,
  dataSourceId: number,
  databaseName: string,
  dialect: DesignerDialect,
  tableName: string,
) {
  await withGuardDisabled(request, async () => {
    await apiExecuteSql(request, {
      dataSourceId,
      databaseName,
      sql: buildDropConsoleTableSql(tableName, dialect),
    })
  })
}

/** 编辑器宿主。 */
function editorHost(page: Page) {
  return page.locator('.sql-monaco-host, .monaco-editor, .editor-container').first()
}

/** Monaco 的隐藏输入框：键盘事件的落点，也是读回选中文本的地方。 */
function editorInput(page: Page) {
  return editorHost(page).locator('textarea.inputarea').first()
}

/**
 * 读回当前选中的文本。
 *
 * Monaco 会把选区内容同步写进隐藏 textarea（原生复制就靠这个），所以
 * `value.substring(selectionStart, selectionEnd)` 就是编辑器真实选区。
 * 这是本文件里唯一的「读回」手段：window.monaco 在本应用里从未挂到全局
 * （Monaco 以 ESM 打包进 bundle），任何 page.evaluate(() => window.monaco…)
 * 都会超时——旧 spec 里那段 monaco API 快路径其实一直在静默 catch 后走键盘兜底。
 */
async function readSelection(page: Page): Promise<string> {
  return editorInput(page).evaluate((el) => {
    const t = el as HTMLTextAreaElement
    return t.value.substring(t.selectionStart ?? 0, t.selectionEnd ?? 0)
  })
}

async function focusEditor(page: Page) {
  const host = editorHost(page)
  await host.waitFor({ state: 'visible', timeout: 15000 })
  const input = editorInput(page)
  await input.waitFor({ state: 'attached', timeout: 15000 })
  await input.evaluate((el) => (el as HTMLElement).focus())
  await expect
    .poll(() => input.evaluate((el) => document.activeElement === el), { timeout: 5000 })
    .toBe(true)
}

/**
 * 把 SQL 塞进 Monaco：全选 + 合成 paste 事件。
 *
 * 不用 page.keyboard.type：SQL 里的括号/引号会被自动配对补全，而且 SQL 补全和
 * AI 内联补全都挂在这个编辑器上，换行的 Enter 有概率被当成「接受补全」，
 * 打出来的文本和意图不一致，是这套 spec 里最容易出的假红。
 * paste 是一次原子编辑，不触发自动配对、不触发补全接受。
 */
export async function setEditorValue(page: Page, sql: string) {
  await focusEditor(page)
  const input = editorInput(page)
  await page.keyboard.press('Control+A')
  await input.evaluate((el, value) => {
    const dt = new DataTransfer()
    dt.setData('text/plain', value)
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    )
  }, sql)

  // 断言写入结果，而不是假定 paste 成功：全选后读回选区就是全文。
  await expect
    .poll(
      async () => {
        await page.keyboard.press('Control+A')
        return readSelection(page)
      },
      { timeout: 10000, message: '未能把 SQL 写入编辑器' },
    )
    .toBe(sql)

  // 折叠全选。否则残留的全选会让「运行当前语句」变成「运行选中的全部」，
  // 光标回退分支就永远测不到。
  await page.keyboard.press('Control+End')
  expect(await readSelection(page), 'Ctrl+End 未能折叠全选').toBe('')
}

/**
 * 选中第 `lineNumber` 行（1 起）整行，并断言选区内容等于 `expectedText`。
 *
 * 走真实键盘命令（Ctrl+Home → ArrowDown ×n → Home → Shift+End）而不是
 * editor.setSelection：「运行选中」读的是 editor.getSelection()，键盘命令产生的
 * 是同一个选区，且不需要把 monaco 暴露到 window。
 *
 * 断言选区内容是必需的，不是冗余：编辑器开了 wordWrap，ArrowDown 按可视行移动，
 * 一旦某行长到折行，行号算术就会错位——那时选区会静默变成别的语句，
 * 「只执行选中语句」的断言就成了假绿。这里让它直接红。
 */
export async function selectEditorLine(page: Page, lineNumber: number, expectedText: string) {
  await focusEditor(page)
  await page.keyboard.press('Control+Home')
  for (let i = 1; i < lineNumber; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+End')
  expect(
    await readSelection(page),
    `第 ${lineNumber} 行选区内容与预期不一致（编辑器折行会让行号算术错位）`,
  ).toBe(expectedText)
}

/** 把光标放到第 `lineNumber` 行行首，不产生选区（用于「无选中时运行当前语句」）。 */
export async function placeCursorOnLine(page: Page, lineNumber: number) {
  await focusEditor(page)
  await page.keyboard.press('Control+Home')
  for (let i = 1; i < lineNumber; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Home')
  expect(await readSelection(page), '光标定位后不应有选区').toBe('')
}

/** 结果集标签（排除左侧的「运行标签」，两者共用 .result-set-tab 类）。 */
export function resultSetTabs(page: Page) {
  return page.locator('.result-set-tabs .result-set-tab:not(.result-run-tab)')
}

/** 运行标签（每次执行一个）。 */
export function resultRunTabs(page: Page) {
  return page.locator('.result-set-tabs .result-run-tab')
}
