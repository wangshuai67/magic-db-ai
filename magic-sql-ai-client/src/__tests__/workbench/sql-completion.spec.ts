import { beforeEach, describe, expect, it, vi } from 'vitest'

const { registerCompletionItemProvider } = vi.hoisted(() => ({
  registerCompletionItemProvider: vi.fn((_language: string, _provider: unknown) => ({ dispose: vi.fn() }))
}))

vi.mock('monaco-editor', () => ({
  languages: {
    registerCompletionItemProvider,
    CompletionItemKind: {
      Keyword: 1,
      Field: 2,
      Module: 3,
      Struct: 4,
      Function: 5,
      TypeParameter: 6,
      Snippet: 27
    },
    CompletionItemInsertTextRule: { KeepWhitespace: 1, InsertAsSnippet: 4 }
  },
  KeyMod: { CtrlCmd: 1, Shift: 2, Alt: 4 },
  KeyCode: {}
}))

import {
  buildSqlAliasMap,
  createSqlCompletionProvider,
  getSnippetPhrase,
  getSqlCompletionIntent,
  matchedPhraseLength,
  matchesWordPrefix,
  normalizeCompletionIdentifier,
  registerSqlCompletion
} from '../../utils/workbench/sqlCompletion'
import type { SqlHintSchema } from '../../types/workbench'
import type { SqlRoutineResolver } from '../../utils/workbench/sqlRoutineCompletion'

const SCHEMA: SqlHintSchema = {
  databases: ['shop'],
  tables: [
    { name: 'users', columns: ['id', 'name', 'email'] },
    { name: 'orders', columns: ['id', 'user_id', 'total'] }
  ]
}

/**
 * Minimal fake Monaco model + position for driving provideCompletionItems.
 *
 * `getWordUntilPosition` 必须真的往前吃单词字符 —— 早先这里恒返回空 word，于是
 * range 运算（word range vs 短语 range）在测试里从没被真正跑到，实际编辑器里
 * 的行为无从校验。
 */
function fakeModelAt(fullText: string) {
  const lines = fullText.split('\n')
  const lineNumber = lines.length
  const line = lines[lineNumber - 1]
  const column = line.length + 1
  const wordStart = line.length - (line.match(/[\w$]+$/)?.[0].length ?? 0)
  const model = {
    getWordUntilPosition: () => ({ startColumn: wordStart + 1, endColumn: column }),
    getLineContent: (ln: number) => lines[ln - 1] ?? '',
    getValueInRange: () => fullText
  }
  return { model, position: { lineNumber, column } }
}

async function suggest(
  schema: SqlHintSchema,
  fullText: string,
  columnResolver?: import('../../utils/workbench/sqlColumnCache').SqlColumnResolver,
  options?: import('../../utils/workbench/sqlCompletion').SqlCompletionOptions
) {
  const provider = createSqlCompletionProvider(schema, columnResolver, options)
  const { model, position } = fakeModelAt(fullText)
  const result = await provider.provideCompletionItems!(model as never, position as never, {} as never, {} as never)
  return (result as { suggestions: any[] }).suggestions
}

describe('SQL completion — trigger characters', () => {
  beforeEach(() => registerCompletionItemProvider.mockClear())

  it('registers on the sql language and returns a disposable', () => {
    const disposable = registerSqlCompletion(SCHEMA)
    expect(registerCompletionItemProvider).toHaveBeenCalledTimes(1)
    expect(registerCompletionItemProvider.mock.calls[0][0]).toBe('sql')
    expect(typeof disposable.dispose).toBe('function')
  })

  it('does not trigger on Enter/Tab/Space; does trigger on dot/backtick/quote/slash', () => {
    const provider = createSqlCompletionProvider(SCHEMA)
    expect(provider.triggerCharacters).toEqual(['.', '`', '"', '/'])
    expect(provider.triggerCharacters).not.toContain('\n')
    expect(provider.triggerCharacters).not.toContain('\t')
    expect(provider.triggerCharacters).not.toContain(' ')
  })
})

describe('normalizeCompletionIdentifier', () => {
  it('strips single-quote wrapping and keeps the last dotted segment', () => {
    expect(normalizeCompletionIdentifier('`users`')).toBe('users')
    expect(normalizeCompletionIdentifier('shop.users')).toBe('users')
    expect(normalizeCompletionIdentifier('  users  ')).toBe('users')
  })
})

describe('buildSqlAliasMap', () => {
  it('resolves both table name and its alias to the table', () => {
    const map = buildSqlAliasMap('SELECT * FROM users u JOIN orders AS o', SCHEMA)
    expect(map.get('users')?.name).toBe('users')
    expect(map.get('u')?.name).toBe('users')
    expect(map.get('o')?.name).toBe('orders')
  })

  it('does not treat trailing SQL keywords as aliases', () => {
    const map = buildSqlAliasMap('SELECT * FROM users WHERE', SCHEMA)
    expect(map.get('where')).toBeUndefined()
    expect(map.get('users')?.name).toBe('users')
  })

  it('ignores unknown tables', () => {
    const map = buildSqlAliasMap('SELECT * FROM missing m', SCHEMA)
    expect(map.size).toBe(0)
  })
})

describe('getSqlCompletionIntent', () => {
  it('detects table intent right after FROM/JOIN', () => {
    expect(getSqlCompletionIntent('SELECT * FROM ')).toBe('table')
    expect(getSqlCompletionIntent('SELECT * FROM users JOIN ')).toBe('table')
  })

  it('detects column intent inside SELECT/WHERE', () => {
    expect(getSqlCompletionIntent('SELECT ')).toBe('column')
    expect(getSqlCompletionIntent('SELECT * FROM users WHERE ')).toBe('column')
  })

  it('detects clause intent after a fully-named table reference', () => {
    expect(getSqlCompletionIntent('SELECT * FROM users ')).toBe('clause')
  })

  it('falls back to keyword intent otherwise', () => {
    expect(getSqlCompletionIntent('')).toBe('keyword')
  })
})

describe('createSqlCompletionProvider — dot completion & ordering', () => {
  it('offers only that table columns after alias dot', async () => {
    const items = await suggest(SCHEMA, 'SELECT * FROM users u WHERE u.')
    expect(items.every(i => i.detail === '列 · users')).toBe(true)
    expect(items.map(i => i.label)).toEqual(['id', 'name', 'email'])
  })

  it('resolves real table name dot as well', async () => {
    const items = await suggest(SCHEMA, 'SELECT * FROM orders WHERE orders.')
    expect(items.map(i => i.label)).toEqual(['id', 'user_id', 'total'])
  })

  it('ranks tables ahead of keywords in table intent via sortText', async () => {
    const items = await suggest(SCHEMA, 'SELECT * FROM ')
    const usersItem = items.find(i => i.label === 'users')
    const selectKw = items.find(i => i.label === 'SELECT')
    expect(usersItem!.sortText < selectKw!.sortText).toBe(true)
  })

  it('emits AI slash commands when the line is just a slash', async () => {
    const items = await suggest(SCHEMA, '/')
    expect(items.map(i => i.label)).toEqual(['AI: Generate SQL', 'AI: Explain SQL', 'AI: Optimize SQL'])
    expect(items[0].command?.id).toBe('ai.inlineGenerate')
  })
})

describe('P1-D — routine / Package completion', () => {
  function routineResolver(): SqlRoutineResolver & {
    getScope: ReturnType<typeof vi.fn>
    getPackageMembers: ReturnType<typeof vi.fn>
  } {
    return {
      getScope: vi.fn().mockResolvedValue({
        routines: [
          { name: 'ADD_EMP', schemaName: 'APP', kind: 'procedure' },
          { name: 'GET_EMP', schemaName: 'APP', kind: 'function', signature: '(NUMBER) RETURN VARCHAR2' },
        ],
        packages: ['ORDER_PKG'],
      }),
      getPackageMembers: vi.fn().mockResolvedValue([
        { name: 'CREATE_ORDER', schemaName: 'APP', packageName: 'ORDER_PKG',
          kind: 'procedure', signature: '(NUMBER, VARCHAR2)' },
        { name: 'CREATE_ORDER', schemaName: 'APP', packageName: 'ORDER_PKG',
          kind: 'procedure', signature: '(NUMBER)' },
        { name: 'GET_TOTAL', schemaName: 'APP', packageName: 'ORDER_PKG',
          kind: 'function', signature: '(NUMBER) RETURN NUMBER' },
      ]),
    }
  }

  it('EXEC dbo. 只提示 SQL Server procedure，不提示 function', async () => {
    const resolver = routineResolver()
    const items = await suggest(SCHEMA, 'EXEC dbo.', undefined, {
      dbType: 'SQLSERVER', routineResolver: resolver,
    })

    expect(items.map(i => typeof i.label === 'string' ? i.label : i.label.label)).toContain('ADD_EMP')
    expect(items.map(i => typeof i.label === 'string' ? i.label : i.label.label)).not.toContain('GET_EMP')
    expect(items.find(i => (typeof i.label === 'string' ? i.label : i.label.label) === 'ADD_EMP')?.insertText)
      .toBe('ADD_EMP')
  })

  it('BEGIN APP. 提示顶层程序与 Package，且不加载任何 Package 成员', async () => {
    const resolver = routineResolver()
    const items = await suggest(SCHEMA, 'BEGIN APP.', undefined, {
      dbType: 'ORACLE', routineResolver: resolver,
    })
    const labels = items.map(i => typeof i.label === 'string' ? i.label : i.label.label)

    expect(labels).toEqual(expect.arrayContaining(['ADD_EMP', 'GET_EMP', 'ORDER_PKG']))
    expect(resolver.getPackageMembers).not.toHaveBeenCalled()
    expect(items.find(i => (typeof i.label === 'string' ? i.label : i.label.label) === 'ORDER_PKG')
      ?.command?.id).toBe('editor.action.triggerSuggest')
  })

  it('APP.ORDER_PKG. 才懒加载该 Package 成员，并保留同名重载', async () => {
    const resolver = routineResolver()
    const items = await suggest(SCHEMA, 'BEGIN APP.ORDER_PKG.', undefined, {
      dbType: 'ORACLE', routineResolver: resolver,
    })
    const createOrder = items.filter(
      i => (typeof i.label === 'string' ? i.label : i.label.label) === 'CREATE_ORDER'
    )

    expect(resolver.getPackageMembers).toHaveBeenCalledTimes(1)
    expect(resolver.getPackageMembers).toHaveBeenCalledWith('ORDER_PKG')
    expect(createOrder).toHaveLength(2)
    expect(createOrder.map(i => typeof i.label === 'string' ? '' : i.label.detail))
      .toEqual(['(NUMBER, VARCHAR2)', '(NUMBER)'])
  })

  it('routine 补全只插入名称，不伪造参数字面量', async () => {
    const resolver = routineResolver()
    const items = await suggest(SCHEMA, 'BEGIN APP.ORDER_PKG.', undefined, {
      dbType: 'ORACLE', routineResolver: resolver,
    })
    const getTotal = items.find(
      i => (typeof i.label === 'string' ? i.label : i.label.label) === 'GET_TOTAL'
    )!

    expect(getTotal.insertText).toBe('GET_TOTAL')
    expect(getTotal.insertText).not.toContain('(')
    expect(getTotal.insertTextRules).toBeUndefined()
  })

  it('SELECT 列表达式位置提示用户函数，但不提示 procedure', async () => {
    const resolver = routineResolver()
    const items = await suggest(SCHEMA, 'SELECT ', undefined, {
      dbType: 'ORACLE', routineResolver: resolver,
    })
    const labels = items.map(i => typeof i.label === 'string' ? i.label : i.label.label)

    expect(labels).toContain('GET_EMP')
    expect(labels).not.toContain('ADD_EMP')
  })
})

describe('Phase 1b — auto re-trigger after table/alias insert', () => {
  it('attaches editor.action.triggerSuggest to table and database items', async () => {
    const items = await suggest(SCHEMA, 'SELECT * FROM ')
    const usersItem = items.find(i => i.label === 'users')
    const dbItem = items.find(i => i.label === 'shop')
    expect(usersItem!.command?.id).toBe('editor.action.triggerSuggest')
    expect(dbItem!.command?.id).toBe('editor.action.triggerSuggest')
  })

  it('does not attach re-trigger to column items (columns are terminal)', async () => {
    const items = await suggest(SCHEMA, 'SELECT * FROM users u WHERE u.')
    expect(items.every(i => i.command === undefined)).toBe(true)
  })

  it('leaves insertText untouched (no dot appended) so FROM clauses stay valid', async () => {
    const items = await suggest(SCHEMA, 'SELECT * FROM ')
    const usersItem = items.find(i => i.label === 'users')
    expect(usersItem!.insertText).toBe('users')
  })
})

describe('Phase 1a — lazy column loading via resolver', () => {
  // Schema with table names but empty columns (includeColumns=false path).
  const LAZY_SCHEMA: SqlHintSchema = {
    databases: ['shop'],
    tables: [
      { name: 'users', columns: [] },
      { name: 'orders', columns: [] }
    ]
  }

  function makeResolver(map: Record<string, string[]>) {
    const cache = new Map<string, string[]>()
    const loadCounts: Record<string, number> = {}
    const resolver = {
      getCached(table: string) {
        return cache.get(table.toLowerCase())
      },
      load(table: string) {
        loadCounts[table.toLowerCase()] = (loadCounts[table.toLowerCase()] || 0) + 1
        const cols = map[table.toLowerCase()] || []
        cache.set(table.toLowerCase(), cols)
        return Promise.resolve(cols)
      }
    }
    return { resolver, loadCounts, cache }
  }

  it('lazy-loads columns for the referenced table on alias dot', async () => {
    const { resolver, loadCounts } = makeResolver({ users: ['id', 'name', 'email'] })
    const items = await suggest(LAZY_SCHEMA, 'SELECT * FROM users u WHERE u.', resolver)
    expect(items.map(i => i.label)).toEqual(['id', 'name', 'email'])
    expect(loadCounts.users).toBe(1)
    // orders was never in scope — no load fired for it.
    expect(loadCounts.orders).toBeUndefined()
  })

  it('uses the cache on a second lookup (no extra load)', async () => {
    const { resolver, loadCounts } = makeResolver({ orders: ['id', 'user_id', 'total'] })
    await suggest(LAZY_SCHEMA, 'SELECT * FROM orders WHERE orders.', resolver)
    const items = await suggest(LAZY_SCHEMA, 'SELECT * FROM orders WHERE orders.', resolver)
    expect(items.map(i => i.label)).toEqual(['id', 'user_id', 'total'])
    expect(loadCounts.orders).toBe(1)
  })

  it('does not fan out loads across the whole schema in column intent without FROM', async () => {
    const { resolver, loadCounts } = makeResolver({ users: ['id'], orders: ['id'] })
    // SELECT with no FROM yet → column intent, but must stay cached-only.
    await suggest(LAZY_SCHEMA, 'SELECT ', resolver)
    expect(loadCounts.users).toBeUndefined()
    expect(loadCounts.orders).toBeUndefined()
  })

  it('still works when no resolver is provided and columns are embedded', async () => {
    const items = await suggest(SCHEMA, 'SELECT * FROM users u WHERE u.')
    expect(items.map(i => i.label)).toEqual(['id', 'name', 'email'])
  })
})

describe('matchedPhraseLength — 替换区间不越界', () => {
  it('吃掉已打出的整个前缀短语', () => {
    expect(matchedPhraseLength('show c', 'SHOW CREATE TABLE')).toBe(6)
    expect(matchedPhraseLength('show create ta', 'SHOW CREATE TABLE')).toBe(14)
    expect(matchedPhraseLength('SHOW', 'SHOW TABLES')).toBe(4)
  })

  it('大小写无关', () => {
    expect(matchedPhraseLength('ShOw Cr', 'SHOW CREATE TABLE')).toBe(7)
  })

  it('短语不是候选前缀时返回 0，退回单词 range', () => {
    expect(matchedPhraseLength('SELECT id FROM users', 'ORDER BY')).toBe(0)
    // 光标前是空格，没有短语可吃
    expect(matchedPhraseLength('select * from users ', 'ORDER BY')).toBe(0)
    expect(matchedPhraseLength('', 'ORDER BY')).toBe(0)
  })

  it('只吃真正的前缀那一段，多余的词一律不动', () => {
    // `FROM users o` 不是 ORDER BY 的前缀，但末词 `o` 是 —— 只替换那 1 个字符
    expect(matchedPhraseLength('SELECT id FROM users o', 'ORDER BY')).toBe(1)
    expect(matchedPhraseLength('SELECT id FROM users or', 'ORDER BY')).toBe(2)
  })

  it('只取最后一个词也算命中时按最短的那段来', () => {
    // `users o` 不是前缀，但 `o` 是 —— 只替换 `o`
    expect(matchedPhraseLength('FROM users o', 'ON DUPLICATE KEY UPDATE')).toBe(1)
  })

  it('多词候选在语句中间不会误吃前面的表名', async () => {
    const text = 'SELECT id FROM users o'
    const cursorColumn = text.length + 1
    const items = await suggest(SCHEMA, text, undefined, { dbType: 'MYSQL' })
    const multiWord = items.filter(i => i.label.includes(' '))
    expect(multiWord.length).toBeGreaterThan(0)
    for (const item of multiWord) {
      // 最多只能退到 `o` 那一个字符，绝不能退到 `FROM users o` 的开头
      expect(item.range.startColumn).toBeGreaterThanOrEqual(cursorColumn - 1)
    }
  })
})

describe('getSnippetPhrase — 多词短语 range', () => {
  it('takes up to three trailing space-separated words', () => {
    expect(getSnippetPhrase('show')).toBe('show')
    expect(getSnippetPhrase('show c')).toBe('show c')
    expect(getSnippetPhrase('show create ta')).toBe('show create ta')
  })

  it('stops at the statement start and ignores punctuation', () => {
    expect(getSnippetPhrase('SELECT * FROM users WHERE id = ')).toBe('')
    expect(getSnippetPhrase('')).toBe('')
    expect(getSnippetPhrase('(')).toBe('')
  })

  it('never reaches past four words so a long line does not get swallowed', () => {
    expect(getSnippetPhrase('one two three four')).toBe('two three four')
  })
})

/**
 * 用户实测复现：在编辑器里打 `Select`，候选里只有一个 `select`。
 * 那次的根因在编辑器选项（`suggest.showSnippets: false` 让 Monaco 渲染前丢掉全部
 * kind=Snippet 候选，见 sql-tokenizer.spec.ts），但 provider 侧必须先保证：
 * 片段真的返回了，且 filterText / range 能让 Monaco 用 `Select` 匹配上。
 */
describe('打出 SELECT 前缀时片段必须出现（用户实测场景）', () => {
  const mysql = { dbType: 'MYSQL' }

  it('大小写混排的 `Select` 也拿到 SELECT 系片段', async () => {
    const items = await suggest(SCHEMA, 'Select', undefined, mysql)
    const labels = items.map(i => i.label)
    expect(labels).toContain('SELECT ... FROM ...')
    expect(labels).toContain('SELECT ... FROM ... WHERE ...')
    expect(labels).toContain('SELECT ... JOIN ...')
  })

  it('片段的 filterText 以 SELECT 开头，Monaco 才能用 `Select` 前缀匹配到', async () => {
    const items = await suggest(SCHEMA, 'Select', undefined, mysql)
    const snippet = items.find(i => i.label === 'SELECT ... FROM ...')!
    expect(snippet.filterText?.toLowerCase().startsWith('select')).toBe(true)
  })

  it('range 只覆盖已打出的 `Select` 六个字符，不多吃也不留残字', async () => {
    const items = await suggest(SCHEMA, 'Select', undefined, mysql)
    for (const label of ['SELECT ... FROM ...', 'SELECT ... FROM ... WHERE ...']) {
      const r = items.find(i => i.label === label)!.range as { startColumn: number; endColumn: number }
      expect(r.startColumn).toBe(1)
      expect(r.endColumn).toBe(7)
    }
  })

  it('候选数量远多于 1 条（当时的现象是只剩 select 一条）', async () => {
    const items = await suggest(SCHEMA, 'Select', undefined, mysql)
    const selectish = items.filter(i => String(i.filterText ?? i.label).toLowerCase().startsWith('select'))
    expect(selectish.length).toBeGreaterThan(3)
  })

  it('片段 range 的 startColumn 恒 >= 1：越界 Monaco 会静默丢掉候选', async () => {
    for (const text of ['', 's', 'Select', 'select id from users o', 'SHOW C']) {
      const items = await suggest(SCHEMA, text, undefined, mysql)
      for (const item of items) {
        const r = item.range as { startColumn: number; endColumn: number }
        expect(r.startColumn).toBeGreaterThanOrEqual(1)
        expect(r.endColumn).toBeGreaterThanOrEqual(r.startColumn)
      }
    }
  })
})

describe('matchesWordPrefix — 逐词前缀匹配', () => {
  it('整体前缀命中', () => {
    expect(matchesWordPrefix('SELECT FROM', 'sele')).toBe(true)
    expect(matchesWordPrefix('SELECT FROM', 'SELECT')).toBe(true)
  })

  it('大小写无关', () => {
    expect(matchesWordPrefix('select from', 'SELE')).toBe(true)
    expect(matchesWordPrefix('SELECT FROM', 'sElE')).toBe(true)
  })

  it('非首词前缀也命中：打 create 要能搜到 SHOW CREATE TABLE', () => {
    expect(matchesWordPrefix('SHOW CREATE TABLE', 'crea')).toBe(true)
    expect(matchesWordPrefix('SHOW CREATE TABLE', 'table')).toBe(true)
  })

  it('多词输入要连续对齐', () => {
    expect(matchesWordPrefix('SHOW CREATE TABLE', 'create table')).toBe(true)
    expect(matchesWordPrefix('SHOW CREATE TABLE', 'show create')).toBe(true)
    // show + table 中间隔了 create，不算对齐
    expect(matchesWordPrefix('SHOW CREATE TABLE', 'show table')).toBe(false)
  })

  it('子词前缀命中：information_schema 应该能被 schema 搜到', () => {
    expect(matchesWordPrefix('SHOW TABLES list information_schema', 'schema')).toBe(true)
    expect(matchesWordPrefix('sessions processlist v$session', 'session')).toBe(true)
  })

  it('★ 用户报的噪音全部被挡掉', () => {
    expect(matchesWordPrefix('SHOW CREATE TABLE', 'sele')).toBe(false)
    expect(matchesWordPrefix('SHOW TABLES list information_schema', 'sele')).toBe(false)
    expect(matchesWordPrefix('sessions processlist v$session', 'sele')).toBe(false)
    expect(matchesWordPrefix('SHOW INDEXES list pg_indexes', 'sele')).toBe(false)
  })

  it('空输入放行全部（Ctrl+Space 要能看到完整清单）', () => {
    expect(matchesWordPrefix('SHOW CREATE TABLE', '')).toBe(true)
    expect(matchesWordPrefix('SHOW CREATE TABLE', '   ')).toBe(true)
  })

  it('输入词数多于候选词数直接否掉', () => {
    expect(matchesWordPrefix('SELECT', 'select from where')).toBe(false)
  })
})

describe('★ 输入 sele 不再带出 SHOW CREATE TABLE（用户报的噪音）', () => {
  const mysql = { dbType: 'MYSQL' }

  it('sele 的片段候选里没有 SHOW 家族', async () => {
    const items = await suggest(SCHEMA, 'sele', undefined, mysql)
    const snippetLabels = items.filter(i => i.kind === 27).map(i => String(i.label))
    expect(snippetLabels.length).toBeGreaterThan(0)
    expect(snippetLabels.some(l => l.includes('SHOW'))).toBe(false)
  })

  it('sele 留下的每个片段都逐词前缀命中', async () => {
    const items = await suggest(SCHEMA, 'sele', undefined, mysql)
    for (const item of items.filter(i => i.kind === 27)) {
      const filterText = String(item.filterText ?? item.label)
      expect(matchesWordPrefix(filterText, 'sele'), `噪音残留: ${filterText}`).toBe(true)
    }
  })

  it('真正的 SELECT 系片段一个都没被误杀', async () => {
    const labels = (await suggest(SCHEMA, 'sele', undefined, mysql)).map(i => i.label)
    expect(labels).toContain('SELECT ... FROM ...')
    expect(labels).toContain('SELECT ... FROM ... WHERE ...')
    expect(labels).toContain('SELECT ... JOIN ...')
    // 子查询类片段的 SELECT 不在首词，也要留下
    expect(labels).toContain('WHERE ... IN (SELECT ...)')
    expect(labels).toContain('INSERT INTO ... SELECT ...')
  })

  it('别名可发现性没退步：打 create / upsert 仍搜得到', async () => {
    const created = (await suggest(SCHEMA, 'create', undefined, mysql)).map(i => i.label)
    expect(created).toContain('SHOW CREATE TABLE ...')
    const upsert = (await suggest(SCHEMA, 'upsert', undefined, mysql)).map(i => String(i.label))
    expect(upsert.length).toBeGreaterThan(0)
    expect(upsert.some(l => l.includes('ON DUPLICATE KEY UPDATE'))).toBe(true)
  })

  it('show 家族不受影响（改动前后都该全给）', async () => {
    const labels = (await suggest(SCHEMA, 'show', undefined, mysql)).map(i => i.label)
    expect(labels).toContain('SHOW CREATE TABLE ...')
    expect(labels).toContain('SHOW TABLES')
  })

  it('空输入仍给出完整片段清单，不被过滤削掉', async () => {
    const all = (await suggest(SCHEMA, '', undefined, mysql)).filter(i => i.kind === 27)
    const narrowed = (await suggest(SCHEMA, 'sele', undefined, mysql)).filter(i => i.kind === 27)
    expect(all.length).toBeGreaterThan(narrowed.length)
  })
})

describe('incomplete 标记 — 让 Monaco 每敲一个字母重新问 provider', () => {
  const mysql = { dbType: 'MYSQL' }

  async function raw(fullText: string, options?: object) {
    const provider = createSqlCompletionProvider(SCHEMA, undefined, options as never)
    const { model, position } = fakeModelAt(fullText)
    return (await provider.provideCompletionItems!(
      model as never, position as never, {} as never, {} as never
    )) as { suggestions: any[]; incomplete?: boolean }
  }

  it('片段参与时标 incomplete：否则 Monaco 会一直复用首次的宽结果集', async () => {
    expect((await raw('sele', mysql)).incomplete).toBe(true)
  })

  it('关掉片段就不必标 incomplete，省掉每键重算', async () => {
    const result = await raw('sele', { dbType: 'MYSQL', snippetsEnabled: false })
    expect(result.incomplete).toBe(false)
  })

  it('非 SQL 方言（无片段）不标 incomplete', async () => {
    expect((await raw('sele', { dbType: 'MONGODB' })).incomplete).toBe(false)
  })

  it('列名位置也标 incomplete —— 那条路径同样含片段', async () => {
    expect((await raw('SELECT ', mysql)).incomplete).toBe(true)
  })
})

describe('片段候选 — 方言分发', () => {
  const mysql = { dbType: 'MYSQL' }

  it('语句起始位置片段排在关键字之前', async () => {
    const items = await suggest(SCHEMA, '', undefined, mysql)
    const snippet = items.find(i => i.label === 'SELECT ... FROM ...')
    const keyword = items.find(i => i.label === 'SELECT' && i.detail === '关键字')
    expect(snippet).toBeDefined()
    expect(keyword).toBeDefined()
    expect(snippet!.sortText < keyword!.sortText).toBe(true)
  })

  it('片段以 InsertAsSnippet 插入，否则占位符会变字面量', async () => {
    const items = await suggest(SCHEMA, '', undefined, mysql)
    const snippet = items.find(i => i.label === 'SELECT ... FROM ...')!
    expect(snippet.insertTextRules).toBe(4)
    expect(snippet.kind).toBe(27)
    expect(snippet.insertText).toContain('$0')
  })

  it('MySQL 给出整套 SHOW 家族候选', async () => {
    const items = await suggest(SCHEMA, 'show', undefined, mysql)
    const labels = items.map(i => i.label)
    expect(labels).toContain('SHOW TABLES')
    expect(labels).toContain('SHOW DATABASES')
    expect(labels).toContain('SHOW COLUMNS FROM ...')
    expect(labels).toContain('SHOW CREATE TABLE ...')
    expect(labels).toContain('SHOW INDEXES FROM ...')
    expect(labels).toContain('SHOW TRIGGERS')
    expect(labels).toContain('SHOW PROCEDURE STATUS')
  })

  it('`show c` 用短语 range，替换掉已打出的整个短语', async () => {
    const items = await suggest(SCHEMA, 'show c', undefined, mysql)
    const item = items.find(i => i.label === 'SHOW CREATE TABLE ...')!
    // 'show c' 共 6 字符，光标在第 7 列 → range 从第 1 列开始
    expect(item.range.startColumn).toBe(1)
    expect(item.range.endColumn).toBe(7)
    expect(item.filterText).toBe('SHOW CREATE TABLE')
  })

  it('PostgreSQL 不给 MySQL 的 SHOW 片段，而是 information_schema 对位方案', async () => {
    const items = await suggest(SCHEMA, 'show', undefined, { dbType: 'POSTGRESQL' })
    const labels = items.map(i => i.label)
    expect(labels).not.toContain('SHOW TABLES')
    expect(labels).toContain('列出表（information_schema）')
  })

  /**
   * upsert 的方言分发单独用 `insert` 查。原先这条断言挂在上面的 `show` 查询里，
   * 靠的是 monaco 子序列匹配把 s/h/o/w 散落命中 `INSERT ON CONFLICT DO UPDATE upsert`
   * —— 那正是要压掉的噪音，不该当成期望行为。
   */
  it('PostgreSQL 的 upsert 是 ON CONFLICT，不是 MySQL 的 ON DUPLICATE KEY', async () => {
    const labels = (await suggest(SCHEMA, 'insert', undefined, { dbType: 'POSTGRESQL' })).map(i => i.label)
    expect(labels).toContain('INSERT ... ON CONFLICT DO UPDATE')
    expect(labels).not.toContain('INSERT ... ON DUPLICATE KEY UPDATE')
  })

  it('Oracle 给 MERGE / ROWNUM / dual，不给 LIMIT 关键字', async () => {
    const items = await suggest(SCHEMA, '', undefined, { dbType: 'ORACLE' })
    const labels = items.map(i => i.label)
    expect(labels).toContain('MERGE INTO ... USING ...')
    expect(labels).toContain('分页（ROWNUM 嵌套）')
    expect(labels).toContain('SELECT ... FROM dual')
    // LIMIT 在 Oracle 跑不通，不该出现在关键字候选里
    expect(items.filter(i => i.detail === '关键字').map(i => i.label)).not.toContain('LIMIT')
    expect(items.filter(i => i.detail === '关键字').map(i => i.label)).toContain('ROWNUM')
  })

  it('MySQL 给 LIMIT，SQL Server 给 TOP 而非 LIMIT', async () => {
    const my = await suggest(SCHEMA, '', undefined, mysql)
    expect(my.filter(i => i.detail === '关键字').map(i => i.label)).toContain('LIMIT')
    const ms = await suggest(SCHEMA, '', undefined, { dbType: 'SQLSERVER' })
    const msKw = ms.filter(i => i.detail === '关键字').map(i => i.label)
    expect(msKw).not.toContain('LIMIT')
    expect(msKw).toContain('TOP')
  })

  it('通用档片段对未知关系型数据库仍然可用', async () => {
    const items = await suggest(SCHEMA, '', undefined, { dbType: 'DB2' })
    const labels = items.map(i => i.label)
    expect(labels).toContain('SELECT ... FROM ...')
    // 但拿不到任何方言专属片段
    expect(labels).not.toContain('SHOW TABLES')
    expect(labels).not.toContain('SELECT ... FROM dual')
  })

  it('非 SQL 数据源不出片段也不出方言关键字', async () => {
    const items = await suggest(SCHEMA, '', undefined, { dbType: 'MONGODB' })
    expect(items.some(i => i.kind === 27)).toBe(false)
    expect(items.some(i => i.detail === '函数')).toBe(false)
  })

  it('关掉 sqlSnippetSuggestions 后片段消失，关键字仍在', async () => {
    const items = await suggest(SCHEMA, '', undefined, { dbType: 'MYSQL', snippetsEnabled: false })
    expect(items.some(i => i.kind === 27)).toBe(false)
    expect(items.some(i => i.detail === '关键字')).toBe(true)
  })

  it('把真实表名注入到片段的表名占位符里', async () => {
    const items = await suggest(SCHEMA, '', undefined, mysql)
    const snippet = items.find(i => i.label === 'SELECT ... FROM ...')!
    expect(snippet.insertText).toContain('${2|users,orders|}')
    expect(snippet.insertText).not.toContain('${2:table}')
  })

  it('dot 补全路径不掺入片段', async () => {
    const items = await suggest(SCHEMA, 'SELECT * FROM users u WHERE u.', undefined, mysql)
    expect(items.every(i => i.detail === '列 · users')).toBe(true)
  })
})

describe('函数与数据类型候选', () => {
  it('函数插入 NAME($0) 并作为片段生效', async () => {
    const items = await suggest(SCHEMA, 'SELECT ', undefined, { dbType: 'MYSQL' })
    const fn = items.find(i => i.label === 'COUNT()')!
    expect(fn.insertText).toBe('COUNT($0)')
    expect(fn.insertTextRules).toBe(4)
    expect(fn.filterText).toBe('COUNT')
  })

  it('函数按方言切换：MySQL 给 IFNULL，Oracle 给 NVL', async () => {
    const my = await suggest(SCHEMA, 'SELECT ', undefined, { dbType: 'MYSQL' })
    const myFns = my.filter(i => i.detail === '函数').map(i => i.label)
    expect(myFns).toContain('IFNULL()')
    expect(myFns).not.toContain('NVL()')

    const ora = await suggest(SCHEMA, 'SELECT ', undefined, { dbType: 'ORACLE' })
    const oraFns = ora.filter(i => i.detail === '函数').map(i => i.label)
    expect(oraFns).toContain('NVL()')
    expect(oraFns).toContain('LISTAGG()')
    expect(oraFns).not.toContain('IFNULL()')
  })

  it('建表列定义里补数据类型而不是列名', async () => {
    const items = await suggest(SCHEMA, 'CREATE TABLE t (\n  id ', undefined, { dbType: 'MYSQL' })
    expect(items.length).toBeGreaterThan(0)
    expect(items.every(i => i.detail === '数据类型')).toBe(true)
    expect(items.map(i => i.label)).toContain('BIGINT')
  })

  it('数据类型按方言切换：Oracle 给 NUMBER / VARCHAR2', async () => {
    const items = await suggest(SCHEMA, 'CREATE TABLE t (\n  id ', undefined, { dbType: 'ORACLE' })
    const labels = items.map(i => i.label)
    expect(labels).toContain('NUMBER')
    expect(labels).toContain('VARCHAR2')
    expect(labels).not.toContain('BIGINT')
  })

  it('ALTER TABLE ADD COLUMN 后同样补类型', async () => {
    const items = await suggest(SCHEMA, 'ALTER TABLE users ADD COLUMN nickname ', undefined, { dbType: 'MYSQL' })
    expect(items.every(i => i.detail === '数据类型')).toBe(true)
  })

  it('前一条语句是 CREATE TABLE 时，后面 INSERT 的 VALUES( 不误判成列定义', async () => {
    const sql = 'CREATE TABLE t (id BIGINT);\nINSERT INTO users (id, name) VALUES (1, '
    const items = await suggest(SCHEMA, sql, undefined, { dbType: 'MYSQL' })
    expect(items.some(i => i.detail === '数据类型')).toBe(false)
  })

  it('普通 SELECT 列位置不误判成类型位置', async () => {
    const items = await suggest(SCHEMA, 'SELECT * FROM users WHERE ', undefined, { dbType: 'MYSQL' })
    expect(items.some(i => i.detail === '数据类型')).toBe(false)
    expect(items.some(i => i.detail?.startsWith('列 ·'))).toBe(true)
  })
})
