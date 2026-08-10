import { describe, it, expect, vi, beforeAll } from 'vitest'

/**
 * 用 Monaco **真实** Monarch 词法器跑分词，逐 token 断言。
 *
 * 为什么不像 sql-tokenizer.spec.ts 那样只断言数据形状：表名位置高亮和类型分色靠的是
 * Monarch 的状态机（tableRef / afterTableRef 的 push / switchTo / pop）和规则顺序，
 * 而这两件事只在**实际分词**时才会暴露 —— 状态名写错、规则前后顺序反了、`@rematch`
 * 没推进导致「no progress」抛错，全都是数据形状看不出来的。
 *
 * MonarchTokenizer 的构造参数（languageService / themeService / configurationService）
 * 这里只喂到能跑通的最小桩：分词本身只用到 lexer 和 maxTokenizationLineLength。
 */

vi.mock('monaco-editor', () => ({
  languages: { setMonarchTokensProvider: vi.fn() },
}))

import { buildSqlMonarchLanguage, TABLE_TOKEN } from '../../utils/workbench/sqlTokenizer'

type Tok = { offset: number; type: string }

/** 编译扩充后的 sql 定义，返回 `tokenize(line) => [[文本, token], ...]`。 */
async function makeTokenizer() {
  const { compile } = await import(
    'monaco-editor/esm/vs/editor/standalone/common/monarch/monarchCompile.js'
  )
  const { MonarchTokenizer } = await import(
    'monaco-editor/esm/vs/editor/standalone/common/monarch/monarchLexer.js'
  )
  const { language } = await import('monaco-editor/esm/vs/basic-languages/sql/sql.js')

  const lexer = compile('sql', buildSqlMonarchLanguage(language) as never)
  const tokenizer = new MonarchTokenizer(
    { languageIdCodec: { encodeLanguageId: () => 1, decodeLanguageId: () => 'sql' } } as never,
    null as never,
    'sql',
    lexer,
    { getValue: () => 20000, onDidChangeConfiguration: () => ({ dispose() {} }) } as never
  )

  return function tokenize(line: string): Array<[string, string]> {
    const res = tokenizer.tokenize(line, true, tokenizer.getInitialState())
    const toks = res.tokens as Tok[]
    return toks.map((t, i) => {
      const end = i + 1 < toks.length ? toks[i + 1].offset : line.length
      // 去掉 tokenPostfix（'.sql'），断言里只关心语义部分
      return [line.slice(t.offset, end), t.type.replace(/\.sql$/, '')] as [string, string]
    })
  }
}

/** 取某段文本对应的 token 名。同一文本出现多次时用 nth 选第几个（0 起）。 */
function tokenOf(toks: Array<[string, string]>, text: string, nth = 0): string | undefined {
  return toks.filter(([t]) => t === text)[nth]?.[1]
}

/** 名字被着成表名色（含引号被合并进同一 token 的情况）。 */
function hasTableToken(toks: Array<[string, string]>, name: string): boolean {
  return toks.some(([text, type]) => type === TABLE_TOKEN && text.includes(name))
}

/**
 * monaco 内部模块（monarchLexer 依赖 platform/configuration 等）首次转译要好几秒，
 * 全套并行跑时会超过单条用例的 5s 默认超时。放到 beforeAll 里一次性付掉并单独放宽，
 * 后面每条用例 await 的都是已完成的 promise。
 */
let tokenizePromise: Promise<(line: string) => Array<[string, string]>>

beforeAll(async () => {
  tokenizePromise = makeTokenizer()
  await tokenizePromise
}, 60_000)

describe('表名位置高亮', () => {
  it('FROM 之后的标识符是表名，SELECT 的列不是', async () => {
    const t = await tokenizePromise
    const toks = t('SELECT id, name FROM users')
    expect(tokenOf(toks, 'users')).toBe(TABLE_TOKEN)
    expect(tokenOf(toks, 'id')).toBe('identifier')
    expect(tokenOf(toks, 'name')).toBe('identifier')
  })

  it('别名不着色 —— FROM t AS x / FROM t x 里的 x 是别名不是表', async () => {
    const t = await tokenizePromise
    const withAs = t('SELECT * FROM orders AS o')
    expect(tokenOf(withAs, 'orders')).toBe(TABLE_TOKEN)
    expect(tokenOf(withAs, 'o')).toBe('identifier')

    const bare = t('SELECT * FROM orders o')
    expect(tokenOf(bare, 'orders')).toBe(TABLE_TOKEN)
    expect(tokenOf(bare, 'o')).toBe('identifier')
  })

  it('逗号分隔的多张表都着色', async () => {
    const t = await tokenizePromise
    const toks = t('SELECT * FROM a, b, c')
    for (const name of ['a', 'b', 'c']) {
      expect(tokenOf(toks, name)).toBe(TABLE_TOKEN)
    }
  })

  it('JOIN 之后是表名，ON 之后的列不是', async () => {
    const t = await tokenizePromise
    const toks = t('SELECT * FROM a LEFT JOIN b ON a.id = b.aid')
    expect(tokenOf(toks, 'a')).toBe(TABLE_TOKEN)
    expect(tokenOf(toks, 'b')).toBe(TABLE_TOKEN)
    // ON 之后回到普通标识符：a.id / b.aid 里的 a、b 是第 2 次出现
    expect(tokenOf(toks, 'a', 1)).toBe('identifier')
    expect(tokenOf(toks, 'id')).toBe('identifier')
    expect(tokenOf(toks, 'aid')).toBe('identifier')
  })

  it('限定名 db.tbl 两段都算表名位置', async () => {
    const t = await tokenizePromise
    const toks = t('SELECT * FROM mydb.users')
    expect(tokenOf(toks, 'mydb')).toBe(TABLE_TOKEN)
    expect(tokenOf(toks, 'users')).toBe(TABLE_TOKEN)
  })

  it('FROM (SELECT ...) 子查询：括号处退出表名位置，里面的列不被当表名', async () => {
    const t = await tokenizePromise
    const toks = t('SELECT * FROM (SELECT id FROM t) x')
    expect(tokenOf(toks, 'id')).toBe('identifier')
    expect(tokenOf(toks, 't')).toBe(TABLE_TOKEN)
    expect(tokenOf(toks, 'x')).toBe('identifier')
  })

  it('WHERE 之后的列不着色', async () => {
    const t = await tokenizePromise
    const toks = t('SELECT * FROM users WHERE status = 1')
    expect(tokenOf(toks, 'users')).toBe(TABLE_TOKEN)
    expect(tokenOf(toks, 'status')).toBe('identifier')
  })

  it('INSERT INTO / UPDATE / DELETE FROM 都覆盖', async () => {
    const t = await tokenizePromise
    expect(tokenOf(t('INSERT INTO users (id) VALUES (1)'), 'users')).toBe(TABLE_TOKEN)
    expect(tokenOf(t('UPDATE users SET name = 1'), 'users')).toBe(TABLE_TOKEN)
    expect(tokenOf(t('DELETE FROM users WHERE id = 1'), 'users')).toBe(TABLE_TOKEN)
  })

  it('INSERT INTO t (col) 的列名不被当表名', async () => {
    const t = await tokenizePromise
    const toks = t('INSERT INTO users (id, name) VALUES (1, 2)')
    expect(tokenOf(toks, 'users')).toBe(TABLE_TOKEN)
    expect(tokenOf(toks, 'id')).toBe('identifier')
    expect(tokenOf(toks, 'name')).toBe('identifier')
  })

  it('DDL：CREATE TABLE / CREATE TABLE IF NOT EXISTS / CREATE VIEW', async () => {
    const t = await tokenizePromise
    expect(tokenOf(t('CREATE TABLE users (id INT)'), 'users')).toBe(TABLE_TOKEN)
    expect(tokenOf(t('CREATE TABLE IF NOT EXISTS users (id INT)'), 'users')).toBe(TABLE_TOKEN)
    expect(tokenOf(t('DROP TABLE users'), 'users')).toBe(TABLE_TOKEN)
    expect(tokenOf(t('TRUNCATE TABLE users'), 'users')).toBe(TABLE_TOKEN)
    expect(tokenOf(t('CREATE VIEW v AS SELECT 1'), 'v')).toBe(TABLE_TOKEN)
  })

  it('ALTER TABLE t ADD COLUMN：表名着色，列名不着色', async () => {
    const t = await tokenizePromise
    const toks = t('ALTER TABLE users ADD COLUMN qty INT')
    expect(tokenOf(toks, 'users')).toBe(TABLE_TOKEN)
    expect(tokenOf(toks, 'qty')).toBe('identifier')
  })

  // Monarch 会把相邻同 token 合并，所以引号和名字会并成一个 token（`` `order` ``），
  // 断言按「包含」查而不是精确等于
  it('反引号表名（MySQL 家族日常写法）', async () => {
    const t = await tokenizePromise
    expect(hasTableToken(t('SELECT * FROM `order`'), 'order')).toBe(true)
  })

  it('双引号 / 方括号表名', async () => {
    const t = await tokenizePromise
    expect(hasTableToken(t('SELECT * FROM "order"'), 'order')).toBe(true)
    expect(hasTableToken(t('SELECT * FROM [order]'), 'order')).toBe(true)
  })

  it('字符串和注释里的 from 不触发表名位置', async () => {
    const t = await tokenizePromise
    const str = t("SELECT 'from users' AS s")
    expect(str.every(([, type]) => type !== TABLE_TOKEN)).toBe(true)
    const cmt = t('-- from users')
    expect(cmt.every(([, type]) => type !== TABLE_TOKEN)).toBe(true)
  })

  it('fromage 这类以 from 开头的标识符不触发（词边界）', async () => {
    const t = await tokenizePromise
    const toks = t('SELECT fromage FROM cheese')
    expect(tokenOf(toks, 'fromage')).toBe('identifier')
    expect(tokenOf(toks, 'cheese')).toBe(TABLE_TOKEN)
  })

  it('语句以 FROM 结尾（用户正在敲）不报错、不吞后续行', async () => {
    const t = await tokenizePromise
    expect(() => t('SELECT * FROM')).not.toThrow()
    expect(() => t('SELECT * FROM ')).not.toThrow()
  })
})

describe('类型名单独成色（token type）', () => {
  it('建表语句里的类型不再和 SELECT 同色', async () => {
    const t = await tokenizePromise
    const toks = t('CREATE TABLE t (id BIGINT, name VARCHAR(64), ts TIMESTAMP)')
    expect(tokenOf(toks, 'BIGINT')).toBe('type')
    expect(tokenOf(toks, 'VARCHAR')).toBe('type')
    expect(tokenOf(toks, 'TIMESTAMP')).toBe('type')
    // 关键字仍是关键字
    expect(tokenOf(toks, 'CREATE')).toBe('keyword')
    expect(tokenOf(toks, 'TABLE')).toBe('keyword')
  })

  it('小写类型名同样识别（Monarch ignoreCase）', async () => {
    const t = await tokenizePromise
    expect(tokenOf(t('CREATE TABLE t (a bigint)'), 'bigint')).toBe('type')
  })

  it('方言专属类型：VARCHAR2 / JSONB / Nullable', async () => {
    const t = await tokenizePromise
    expect(tokenOf(t('CREATE TABLE t (a VARCHAR2(20))'), 'VARCHAR2')).toBe('type')
    expect(tokenOf(t('CREATE TABLE t (a JSONB)'), 'JSONB')).toBe('type')
  })

  it('既是函数又是类型名的（CHAR / DATE / LEFT）让函数赢', async () => {
    const t = await tokenizePromise
    expect(tokenOf(t('SELECT CHAR(65)'), 'CHAR')).toBe('predefined')
    expect(tokenOf(t('SELECT LEFT(a, 1) FROM t'), 'LEFT')).toBe('operator')
  })
})

describe('操作符分层', () => {
  it('词形操作符（AND / OR / IN / NOT / IS / NULL）走 operator', async () => {
    const t = await tokenizePromise
    const toks = t('SELECT * FROM t WHERE a = 1 AND b IN (2) OR NOT c IS NULL')
    for (const w of ['AND', 'IN', 'OR', 'NOT', 'IS', 'NULL']) {
      expect(tokenOf(toks, w)).toBe('operator')
    }
  })

  it('集合运算（UNION / EXCEPT / INTERSECT / ALL）是关键字，不是操作符', async () => {
    // 自带定义把它们归进 operators，而 cases 里 @operators 排在 @keywords 之前，
    // 于是 `UNION ALL` 和同句的 `SELECT` 不同色。这些词表达语句结构，按关键字着色。
    const t = await tokenizePromise
    for (const w of ['UNION', 'EXCEPT', 'INTERSECT']) {
      expect(tokenOf(t(`SELECT a FROM x ${w} SELECT b FROM y`), w), w).toBe('keyword')
    }
    const toks = t('SELECT a FROM x UNION ALL SELECT b FROM y')
    expect(tokenOf(toks, 'UNION')).toBe('keyword')
    expect(tokenOf(toks, 'ALL')).toBe('keyword')
  })

  it('JOIN 家族仍按 operator 着色（只挪集合运算，不动这一片）', async () => {
    const t = await tokenizePromise
    const toks = t('SELECT * FROM a LEFT OUTER JOIN b ON a.id = b.id')
    for (const w of ['LEFT', 'OUTER', 'JOIN']) {
      expect(tokenOf(toks, w), w).toBe('operator')
    }
  })

  it('符号操作符走 operator.symbol，和词形操作符分开着色', async () => {
    const t = await tokenizePromise
    const toks = t('SELECT a + b FROM t WHERE c > 1')
    expect(tokenOf(toks, '+')).toBe('operator.symbol')
    expect(tokenOf(toks, '>')).toBe('operator.symbol')
  })
})

describe('非 ASCII 标识符', () => {
  // 自带取词规则是 `[\w@#$]+`，`\w` 只等价 `[A-Za-z0-9_]`：中文列名一个规则都匹配不到，
  // 只能落到兜底分支拿空 token 类型；混合标识符还会被拆开 —— `Δvalue` 拆成 `Δ`+`value`，
  // 尾巴 `value` 反被认成关键字着色。中文库表名在本项目是常见形态，故放宽字符类。
  it('中文列名/表名是完整的一个 token，不落空类型', async () => {
    const t = await tokenizePromise
    const toks = t('SELECT 编号 FROM 客户订单')
    expect(tokenOf(toks, '编号')).toBe('identifier')
    expect(hasTableToken(toks, '客户订单')).toBe(true)
  })

  it('带重音符与希腊字母的标识符不被拆开', async () => {
    const t = await tokenizePromise
    const toks = t('SELECT café, Δvalue FROM t')
    expect(tokenOf(toks, 'café')).toBe('identifier')
    // 关键回归点：不能拆成 Δ + value，否则 value 会被当关键字
    expect(tokenOf(toks, 'Δvalue')).toBe('identifier')
    expect(toks.some(([text]) => text === 'Δ')).toBe(false)
  })

  it('全角逗号不被吞进标识符，两个列名不会粘成一个 token', async () => {
    // 字符类刻意不含 CJK 标点和全角形式，否则 `a，b` 会被当成一个标识符。
    const t = await tokenizePromise
    const toks = t('SELECT 甲，乙 FROM t')
    expect(toks.some(([text]) => text === '甲')).toBe(true)
    expect(toks.some(([text]) => text === '乙')).toBe(true)
    expect(toks.some(([text]) => text.includes('，') && text.length > 1)).toBe(false)
  })

  it('关键字判定不受字符类放宽影响', async () => {
    const t = await tokenizePromise
    const toks = t('SELECT 数量 FROM 订单 WHERE 状态 = 1')
    expect(tokenOf(toks, 'SELECT')).toBe('keyword')
    expect(tokenOf(toks, 'WHERE')).toBe('keyword')
    expect(tokenOf(toks, '数量')).toBe('identifier')
    expect(tokenOf(toks, '状态')).toBe('identifier')
  })
})

describe('原有高亮不被破坏', () => {
  it('字符串 / 数字 / 注释 / 分隔符仍各归各位', async () => {
    const t = await tokenizePromise
    const toks = t("SELECT 1, 'txt' FROM t; -- note")
    expect(toks.some(([, type]) => type === 'number')).toBe(true)
    expect(toks.some(([, type]) => type.startsWith('string'))).toBe(true)
    expect(toks.some(([, type]) => type.startsWith('comment'))).toBe(true)
    expect(tokenOf(toks, ';')).toBe('delimiter')
  })

  it('SHOW TABLES（本次功能起点的那个 bug）仍是关键字色', async () => {
    const t = await tokenizePromise
    const toks = t('SHOW TABLES')
    expect(tokenOf(toks, 'SHOW')).toBe('keyword')
  })

  it('多行语句：状态跨行保持，第二行的表名照样着色', async () => {
    const { compile } = await import(
      'monaco-editor/esm/vs/editor/standalone/common/monarch/monarchCompile.js'
    )
    const { MonarchTokenizer } = await import(
      'monaco-editor/esm/vs/editor/standalone/common/monarch/monarchLexer.js'
    )
    const { language } = await import('monaco-editor/esm/vs/basic-languages/sql/sql.js')
    const lexer = compile('sql', buildSqlMonarchLanguage(language) as never)
    const tk = new MonarchTokenizer(
      { languageIdCodec: { encodeLanguageId: () => 1, decodeLanguageId: () => 'sql' } } as never,
      null as never,
      'sql',
      lexer,
      { getValue: () => 20000, onDidChangeConfiguration: () => ({ dispose() {} }) } as never
    )
    const first = tk.tokenize('SELECT * FROM', true, tk.getInitialState())
    const second = tk.tokenize('  users', true, first.endState)
    const types = (second.tokens as Tok[]).map(x => x.type.replace(/\.sql$/, ''))
    expect(types).toContain(TABLE_TOKEN)
  })
})
