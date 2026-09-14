// @vitest-environment node
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'

const source = readFileSync(new URL('../../e2e/tests/35-ai-integration-tests.spec.ts', import.meta.url), 'utf8')
const ast = ts.createSourceFile('35-ai-integration-tests.spec.ts', source, ts.ScriptTarget.Latest, true)

// 不导入 Playwright spec（那会注册 E2E/初始化数据库配置）；执行该文件真正的纯 helper。
function loadHelper(name: string, globals: Record<string, unknown> = {}) {
  const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)
  if (!declaration) throw new Error(`Missing spec helper: ${name}`)
  const js = ts.transpile(declaration.getText(ast), { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS })
  return runInNewContext(`${js}\n${name}`, globals)
}

function findCalls(expression: string) {
  const found: ts.CallExpression[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === expression) found.push(node)
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return found
}

describe('真实供应商 AI spec 回归保护', () => {
  it.each([undefined, '', '0', 'true', '1'])('只有显式 ENABLE_REAL_AI_TESTS=1 才运行（%s）', value => {
    const skip = findCalls('test.skip')[0]
    expect(skip).toBeDefined()
    const condition = skip.arguments[0].getText(ast)
    expect(runInNewContext(condition, { process: { env: { ENABLE_REAL_AI_TESTS: value } } })).toBe(value !== '1')
    const configure = findCalls('test.describe.configure')[0]
    expect(configure.getText(ast)).toContain("mode: 'serial'")
    expect(configure.getText(ast)).toContain('retries: 0')
    expect(source.indexOf(skip.getText(ast))).toBeLessThan(source.indexOf('test.beforeAll('))
  })

  it('保留真实 AI 网络调用，仅覆盖 UI 的 global 偏好', () => {
    expect(source).toContain("from '../fixtures/authenticated.fixture'")
    expect(source).not.toContain('ai-mock.fixture')
    const routes = findCalls('page.route')
    expect(routes).toHaveLength(1)
    expect(routes[0].arguments[0].getText(ast)).toBe("'**/api/settings?key=global'")
    expect(routes[0].getText(ast)).toContain('aiStreaming: true')
  })

  it('Monaco 全文读取先聚焦全选，并裁剪到真实选区后折叠', async () => {
    const events: string[] = []
    const textarea = { value: 'stale', selectionStart: 0, selectionEnd: 0 }
    const input = {
      focus: vi.fn(async () => { events.push('focus') }),
      evaluate: vi.fn(async (fn: (el: typeof textarea) => string) => {
        events.push('read')
        return fn(textarea)
      }),
    }
    const page = {
      locator: vi.fn(() => ({ first: () => input })),
      keyboard: { press: vi.fn(async (key: string) => {
        events.push(key)
        if (key === 'Control+A') {
          textarea.value = 'paddingSELECT *\nFROM employees;trailing'
          textarea.selectionStart = 7
          textarea.selectionEnd = textarea.value.length - 8
        }
      }) },
    }
    const sql = await loadHelper('readEditorSql')(page)
    expect(sql).toBe('SELECT *\nFROM employees;')
    expect(events).toEqual(['focus', 'Control+A', 'read', 'Control+End'])
    expect(page.locator).toHaveBeenCalledWith('.sql-monaco-host:visible textarea.inputarea')
    expect(source).not.toContain('window as any')
    expect(source).not.toContain('.inputValue()')
  })

  it('改写比较忽略行和字段顺序，但保留字段值、类型及重复行', () => {
    const canonicalRows = loadHelper('canonicalRows')
    const original = [{ id: 1, salary: '5000.00' }, { id: 2, salary: '6000.00' }]
    expect(canonicalRows(original)).toEqual(canonicalRows([{ salary: '6000.00', id: 2 }, { salary: '5000.00', id: 1 }]))
    expect(canonicalRows(original)).not.toEqual(canonicalRows([{ id: 1, salary: '5001.00' }, original[1]]))
    expect(canonicalRows(original)).not.toEqual(canonicalRows([{ id: 1, salary: 5000 }, original[1]]))
    expect(canonicalRows(original)).not.toEqual(canonicalRows([original[0], original[0]]))
    expect(canonicalRows(original)).not.toEqual(canonicalRows([original[0]]))
  })

  it('生成断言精确总数，修复和改写核对实际数据', () => {
    expect(source).toContain('expect(Number(result.data[0].total_count)).toBe(5)')
    expect(source).toContain('expect(result.data).toHaveLength(1)')
    expect(source).toContain("expect(result.columns).toEqual(['name'])")
    expect(source).toContain('expect(canonicalRows(rewritten.data)).toEqual(canonicalRows(original.data))')
    expect(source).not.toContain('toBeLessThanOrEqual(1)')
    expect(source).toContain('expect(payload.dataSourceId).toBe(ctx.dsId)')
    expect(source).toContain('expect(payload.databaseName).toBe(ctx.dbName)')
  })

  it('DDL 只执行随机命名的单表，逐个校验字段并在 finally 清理', () => {
    const ddlTest = findCalls('test').find(call => call.arguments[0]?.getText(ast).includes('AI 设计表'))!
    expect(ddlTest).toBeDefined()
    const text = ddlTest.getText(ast)
    expect(text).toContain('randomUUID()')
    expect(text).toContain('expect(statements).toHaveLength(1)')
    expect(text).toContain("for (const field of ['name', 'price', 'stock', 'category'])")
    expect(text).toContain('SHOW COLUMNS FROM')
    const tryBlocks: ts.TryStatement[] = []
    const visit = (node: ts.Node) => {
      if (ts.isTryStatement(node)) tryBlocks.push(node)
      ts.forEachChild(node, visit)
    }
    visit(ddlTest)
    expect(tryBlocks[0].finallyBlock?.getText(ast)).toContain('DROP TABLE IF EXISTS')
    expect(tryBlocks[0].finallyBlock?.getText(ast)).toContain('productTable')
  })

  it('优化先核对业务成功，供应商空内容立即失败；手动修复使用抽屉', () => {
    const optimize = findCalls('test').find(call => call.arguments[0]?.getText(ast).includes('AI 优化 SQL'))!.getText(ast)
    expect(optimize).toContain("pathname === '/api/ai/optimize-sql'")
    expect(optimize).toContain("expect(optimization.code, optimization.message || '优化接口业务请求失败').toBe(200)")
    expect(optimize).toContain('optimization.data?.optimizedSql')
    expect(optimize.indexOf('expect(optimization.code')).toBeLessThan(optimize.indexOf("const dialog ="))
    expect(source).toContain("manualFix ? page.locator('.ai-fix-dialog:visible') : errorCard")
    expect(source).toContain("const apply = fixContainer.getByRole('button'")
  })

  it('连续对话从 Dock 弹窗选择 SQL 助手后才等待侧边面板', () => {
    const conversation = findCalls('test').find(call => call.arguments[0]?.getText(ast).includes('AI 连续对话'))!.getText(ast)
    const steps = [
      "await page.getByTestId('ai-dock-button').click()",
      "const dockMenu = page.getByTestId('ai-dock-menu')",
      'await expect(dockMenu).toBeVisible()',
      "await dockMenu.getByRole('button', { name: /AI SQL 助手/ }).click()",
      'await expect(dockMenu).toBeHidden()',
      "const panel = page.locator('.right-panel-unified:visible')",
      'await expect(panel).toBeVisible()',
    ]
    let previous = -1
    for (const step of steps) {
      const position = conversation.indexOf(step)
      expect(position, `Missing or misplaced Dock step: ${step}`).toBeGreaterThan(previous)
      previous = position
    }
  })

  it('新会话通过真实查询建立上下文，仍要求 SQL 附加状态与请求内容', () => {
    const conversation = findCalls('test').find(call => call.arguments[0]?.getText(ast).includes('AI 连续对话'))!.getText(ast)
    const newSession = conversation.indexOf("await panel.locator('.ai-header-btn.is-primary').click()")
    const execute = conversation.indexOf('const contextResult = await executeSql(page, ctx)')
    const attached = conversation.indexOf("toContainText('已附加当前 SQL')")
    expect(execute).toBeGreaterThan(newSession)
    expect(attached).toBeGreaterThan(execute)
    expect(conversation).toContain('expect(contextResult.data).toHaveLength(5)')
    expect(conversation).toContain('expect([...contextResult.columns].sort()).toEqual([...TABLE_FIELDS].sort())')
    expect(conversation).toContain('expect(payload.context.currentSql).toContain(ctx.tableName)')
  })

  it('连续对话等待完成并验证内容和同一个后端会话', () => {
    expect(source).toContain("pathname === '/api/ai/agent/runs'")
    expect(source).toContain('expect(second.payload.conversationId).toBe(first.payload.conversationId)')
    expect(source).toContain('expect(payload.context.currentSql).toContain(ctx.tableName)')
    expect(source).toContain('await expect(send).toBeVisible({ timeout: AI_TIMEOUT })')
    expect(source).toContain('for (const field of TABLE_FIELDS)')
    expect(source).toContain("for (const field of ['id', 'age', 'salary'])")
    expect(source).toContain('await expect(second.message).toContainText(ctx.tableName)')
  })
})
