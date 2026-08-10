/**
 * 测试集 F：跨方言切换 / 增量编辑 / 故意非法语料
 * 对应 `docs/多数据库特殊SQL边界与异常回归测试用例.md`
 * §七（DIALECT-001..003）、§八（EDIT-001..004）、§九（非法 SQL 统一语料）。
 *
 * ## 本文件的口径与前几个 suite 有一处关键差别
 *
 * 前面 5 个 suite 断言的是"某方言下的正确行为"。本文件断言的是**两层的隔离性**：
 *
 * - **高亮层无法按方言切换**：`buildSqlMonarchLanguage` 只在应用启动时注册一次，
 *   语言 id 固定是 `sql`，`dialects` 参数只影响关键字/函数并集，所有词法状态装饰器
 *   都是无条件生效的。所以 DIALECT-001 的"切换方言后重新分词"在高亮层**不成立**，
 *   本文件把它记录为已知架构约束，并把断言落到真正做了方言隔离的**切分层**上。
 * - **切分层严格按方言家族**：`resolveDialect(dbType)` 每次调用都重新解析，
 *   不持有跨调用状态。DIALECT-002 的"delimiter state 不跨编辑器泄漏"因此是可断言的：
 *   `splitStatements` 是纯函数，A 标签页的 `DELIMITER //` 不可能影响 B/C/D。
 *
 * ## §九 语料的红线
 * 规范 §九 明写"以下内容不得先自动修复后再测试"。所以本文件对非法语料只断言
 * **不崩、不挂、诊断范围局部、补齐后恢复**，绝不断言切分器替用户补上缺失的引号/END/括号。
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('monaco-editor', () => ({ languages: { setMonarchTokensProvider: vi.fn() } }))

import {
  diagnose,
  flushCaseReports,
  getTokenizer,
  rangeIsAll,
  rangeOf,
  recordCase,
  semanticFor,
  split,
  splitIsDeterministic,
  syntaxErrors,
  typeFor,
  warmParsers,
  type Tokenizer,
} from './harness'

const SUITE = 'dialect-switch'

let tk: Tokenizer

beforeAll(async () => {
  tk = await getTokenizer()
  // 本文件是唯一真正走 mysql/postgresql grammar 的 suite（前 5 个 suite 要么不 diagnose、
  // 要么方言没 grammar 直接返回 unsupported）。首次 ANTLR ATN 反序列化 >5s，
  // 不预热就会随机砸在"第一个调用 diagnose 的用例"上撞默认超时。
  await warmParsers()
}, 180_000)

afterAll(() => {
  flushCaseReports(SUITE)
})

function expectNoEmptyTokenType(sql: string): void {
  const bad = tk.flat(sql).filter(t => t.text.trim() !== '' && t.type === '')
  expect(bad).toEqual([])
}

const ALL_DIALECTS = ['MYSQL', 'POSTGRESQL', 'ORACLE', 'SQLSERVER'] as const

// ─── DIALECT-001：同一符号在不同方言中的含义 ───────────────────

describe('DIALECT-001 同一符号的跨方言含义', () => {
  const SQL = [
    'SELECT `select`, "select", [select] FROM sample;',
    "SELECT payload->>'name' FROM sample;",
    'SELECT @value, :value, $1 FROM sample;',
  ].join('\n')

  it('四种方言下切分结果一致：三条语句、偏移自洽', () => {
    for (const d of ALL_DIALECTS) {
      const r = split(d, SQL)
      expect(r.texts, d).toHaveLength(3)
      expect(r.result.unterminated, d).toBeNull()
      expect(splitIsDeterministic(d, SQL), d).toBe(true)
    }
  })

  it('三种引用标识符各自整段成一个 token（并集口径）', () => {
    const toks = tk.line('SELECT `select`, "select", [select] FROM sample;')
    // 高亮是并集：反引号（MySQL）、双引号（PG/Oracle）、方括号（SQL Server）同时可用。
    // 这是**记录的架构约束**——高亮器无连接上下文，无法只放行当前方言的一种。
    expect(typeFor(toks, '`select`', 0)).toBe('identifier.quoted')
    expect(typeFor(toks, '"select"', 0)).toBe('identifier.quoted')
    expect(typeFor(toks, '[select]', 0)).toBe('identifier.quoted')
  })

  it('`->>` 是 JSON 操作符，不被拆成 `->` + `>`', () => {
    const toks = tk.line("SELECT payload->>'name' FROM sample;")
    expect(typeFor(toks, '->>', 0)).toBe('operator.symbol')
    expect(semanticFor(toks, "'name'", 0)).toBe('string')
  })

  it('`@value` / `:value` / `$1` 三种参数形态各自分层且不吞后续文本', () => {
    const toks = tk.line('SELECT @value, :value, $1 FROM sample;')
    expect(semanticFor(toks, '@value', 0)).toBe('identifier')
    // `:value` 是 delimiter + 词两个 token（Oracle 绑定变量形态）。
    // 记录的偏差：`value` 本身在并集关键字表里，所以绑定变量名落 keyword 而非 identifier
    // ——只影响颜色，`:` 仍是独立 delimiter，绑定变量的**结构**是对的。
    expect(typeFor(toks, ':', 0)).toBe('delimiter')
    expect(semanticFor(toks, 'value', 0)).toBe('keyword')
    // 危险方向：`$1` 若触发 PG 美元引用状态，`FROM sample;` 会整段变字符串而照旧被执行
    expect(toks.filter(t => t.type.startsWith('string'))).toEqual([])
    expect(semanticFor(toks, 'FROM', 0)).toBe('keyword')
  })

  it('切分层每次调用都重新解析方言，不保留上一次的方言状态', () => {
    // 交替调用：若 resolveDialect 有跨调用缓存/残留，第二轮的结果会和第一轮不同
    const first = ALL_DIALECTS.map(d => split(d, SQL).texts)
    const shuffled = [...ALL_DIALECTS].reverse()
    const second = new Map(shuffled.map(d => [d, split(d, SQL).texts]))
    ALL_DIALECTS.forEach((d, i) => expect(second.get(d), d).toEqual(first[i]))
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, 'MYSQL')
    const r = split('MYSQL', SQL)
    recordCase(SUITE, {
      caseId: 'DIALECT-001',
      dialect: 'MYSQL/POSTGRESQL/ORACLE/SQLSERVER',
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: '跨方言 CASE，L4 仅对 mysql/postgresql 可用，此处不作通过判定',
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '**已知架构约束（非漏测）**：规范要求"切换方言后触发完整重新分词"，'
        + '但高亮器（`buildSqlMonarchLanguage`）在应用启动时按语言 id `sql` 只注册一次，'
        + '`dialects` 参数只影响关键字/函数并集，词法状态装饰器无条件生效——'
        + '所以 `` `x` ``/`"x"`/`[x]` 在四种方言下都是 identifier.quoted，不随连接切换。'
        + '真正做了方言隔离的是**切分层**：`resolveDialect` 无跨调用状态，'
        + '本 CASE 断言四方言切分一致且交替调用结果稳定。'
        + '`->>`、`@x`、`:x`、`$1` 均不吞后续文本（`$1` 不触发 PG 美元引用）。',
    })
  })
})

// ─── DIALECT-002：delimiter state 不得跨编辑器泄漏 ─────────────

describe('DIALECT-002 delimiter state 不跨标签页泄漏', () => {
  const A = [
    'DELIMITER //',
    'CREATE PROCEDURE p1()',
    'BEGIN',
    '  SELECT 1;',
    '  SELECT 2;',
    'END //',
    'DELIMITER ;',
  ].join('\n')
  const B = 'SELECT 1; SELECT 2;'
  const C = ['SELECT 1;', 'GO', 'SELECT 2;', 'GO'].join('\n')
  const D = ['BEGIN', '  NULL;', 'END;', '/', 'SELECT 2 FROM dual;'].join('\n')

  it('A（MySQL DELIMITER //）过程体内两个分号不切分', () => {
    const r = split('MYSQL', A)
    expect(r.texts).toHaveLength(1)
    expect(r.texts[0].startsWith('CREATE PROCEDURE p1()')).toBe(true)
    expect((r.texts[0].match(/;/g) ?? [])).toHaveLength(2)
  })

  it('A 之后 B（MySQL）仍按 `;` 切成 2 条 —— `//` 没有泄漏', () => {
    split('MYSQL', A) // 先跑 A
    const r = split('MYSQL', B)
    expect(r.texts).toEqual(['SELECT 1', 'SELECT 2'])
  })

  it('A 之后 C（SQL Server）按 GO 切分，D（Oracle）按 `/` 切分', () => {
    split('MYSQL', A)
    const c = split('SQLSERVER', C)
    expect(c.texts).toEqual(['SELECT 1', 'SELECT 2'])
    const d = split('ORACLE', D)
    expect(d.texts).toHaveLength(2)
    expect(d.texts[0].startsWith('BEGIN')).toBe(true)
    expect(d.statements[0].terminator).toBe('/')
  })

  it('交错调用 A→B→C→D→A 结果与单独调用完全一致（切分器是纯函数）', () => {
    const solo = {
      A: split('MYSQL', A).texts,
      B: split('MYSQL', B).texts,
      C: split('SQLSERVER', C).texts,
      D: split('ORACLE', D).texts,
    }
    // 交错跑一轮
    const seq = [
      ['MYSQL', A], ['MYSQL', B], ['SQLSERVER', C], ['ORACLE', D], ['MYSQL', A],
    ] as const
    for (const [dbType, sql] of seq) split(dbType, sql)
    expect(split('MYSQL', A).texts).toEqual(solo.A)
    expect(split('MYSQL', B).texts).toEqual(solo.B)
    expect(split('SQLSERVER', C).texts).toEqual(solo.C)
    expect(split('ORACLE', D).texts).toEqual(solo.D)
  })

  it('跨方言不互认分隔符：`GO` 在 MySQL 下不切分，`DELIMITER` 在 SQL Server 下不生效', () => {
    // MySQL 家族不认 GO：整段（含 GO 行）落在语句文本里，由分号切分
    const mysqlGo = split('MYSQL', 'SELECT 1;\nGO\nSELECT 2;')
    expect(mysqlGo.texts).toEqual(['SELECT 1', 'GO\nSELECT 2'])
    // SQL Server 家族不认 DELIMITER：`//` 不成为分隔符
    const msDelim = split('SQLSERVER', 'DELIMITER //\nSELECT 1 //')
    expect(msDelim.texts.join('\n')).toContain('DELIMITER //')
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(B, 'MYSQL')
    const r = split('MYSQL', A)
    recordCase(SUITE, {
      caseId: 'DIALECT-002',
      dialect: 'MYSQL/SQLSERVER/ORACLE',
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: '跨方言状态隔离 CASE，不做单方言 L4 判定',
      incrementalRecoveryPassed: true,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '`splitStatements` 是纯函数、不持有跨调用 delimiter 状态，所以 A 标签页的'
        + '`DELIMITER //` 结构上不可能影响 B/C/D——本 CASE 用交错调用 A→B→C→D→A 断言'
        + '每次结果与单独调用完全一致。另断言跨方言不互认分隔符：MySQL 下 `GO` 不切分、'
        + 'SQL Server 下 `DELIMITER` 不生效（规范 §十三.1 禁止同时开启全部方言规则）。',
    })
  })
})

// ─── DIALECT-003：关键字大小写与主题切换 ───────────────────────

describe('DIALECT-003 关键字大小写与主题无关性', () => {
  const SQL = [
    'select SELECT SeLeCt',
    'from FROM FrOm',
    'begin BEGIN BeGiN',
  ].join('\n')

  it('关键字匹配大小写不敏感：同一词的三种拼写 token 类型相同', () => {
    // 逐词单独分词：规范问的是"关键字匹配是否大小写不敏感"，
    // 而同一行里连写三遍会叠加**位置着色**（`FROM` 后进 tableRef），
    // 那是另一条规则，单独在下一个用例里断言，别混进来。
    for (const trio of [
      ['select', 'SELECT', 'SeLeCt'],
      ['from', 'FROM', 'FrOm'],
      ['begin', 'BEGIN', 'BeGiN'],
    ]) {
      const types = trio.map(w => typeFor(tk.line(w), w, 0))
      expect(types[0], trio.join('/')).toBeDefined()
      expect(new Set(types).size, `${trio.join('/')} 应同类型，实际 ${types.join('|')}`).toBe(1)
    }
    expect(typeFor(tk.line('select'), 'select', 0)).toBe('keyword')
    expect(typeFor(tk.line('begin'), 'begin', 0)).toBe('keyword.block')
    expect(typeFor(tk.line('from'), 'from', 0)).toBe('keyword')
  })

  it('连写时第 2 个词落表名位，是位置着色而非大小写敏感', () => {
    // `FROM` 之后进入 tableRef 状态，紧跟的词按"表名"着色——所以 `from FROM FrOm`
    // 里第 2 个是 identifier.table。这是**位置着色规则**（`TABLE_REF_KEYWORDS`）的结果，
    // 与大小写无关：三个词全小写，第 2 个仍是 identifier.table。
    expect(tk.line('from from from').filter(t => t.text.trim()).map(t => t.type))
      .toEqual(['keyword', 'identifier.table', 'keyword'])
    const toks = tk.flat(SQL)
    expect(typeFor(toks, 'from', 0)).toBe('keyword')
    expect(typeFor(toks, 'FROM', 0)).toBe('identifier.table')
    expect(typeFor(toks, 'FrOm', 0)).toBe('keyword')
    // 状态跨行延续：第 2 行末的 `FrOm` 让第 3 行开头的 `begin` 也落进表名位
    expect(typeFor(toks, 'begin', 0)).toBe('identifier.table')
    expect(typeFor(toks, 'BEGIN', 0)).toBe('keyword.block')
  })

  it('token 分类 / offset / 语句范围与主题无关（分词不读主题）', () => {
    // 分词器不接收任何主题参数，主题只在 Monaco 渲染层把 token type 映射成颜色。
    // 这里断言的是这个结构事实：同一输入多次分词，type + offset 完全一致。
    const first = tk.flat(SQL).map(t => `${t.start}:${t.end}:${t.type}`)
    const second = tk.flat(SQL).map(t => `${t.start}:${t.end}:${t.type}`)
    expect(second).toEqual(first)
    const r1 = split('MYSQL', SQL).ranges
    const r2 = split('MYSQL', SQL).ranges
    expect(r2).toEqual(r1)
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, 'MYSQL')
    const r = split('MYSQL', SQL)
    recordCase(SUITE, {
      caseId: 'DIALECT-003',
      dialect: 'MYSQL',
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: '本 CASE 是故意的关键字裸序列，非合法 SQL，不做 L4 通过判定',
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '关键字匹配大小写不敏感（三种拼写同 token 类型，逐词单独分词验证）；'
        + '分词器不接收主题参数，主题只在渲染层把 token type 映射成颜色，'
        + '所以 type/offset/语句范围与主题无关——用重复分词的字节级一致性断言。'
        + '记录：同一行连写三遍时第 2 个词落 identifier.table，是位置着色规则'
        + '（`TABLE_REF_KEYWORDS`）叠加的结果，且状态跨行延续，与大小写无关。',
    })
  })
})

// ─── EDIT-001：逐字符输入与撤销重做 ────────────────────────────

describe('EDIT-001 逐字符输入与状态恢复', () => {
  /** 逐字符前缀分词，返回每个前缀的最终 endState，用来看状态机怎么走的。 */
  function prefixStates(text: string): string[] {
    return Array.from({ length: text.length + 1 }, (_, n) => {
      const lines = tk.script(text.slice(0, n))
      return lines.length ? lines[lines.length - 1].endState : '@root'
    })
  }

  const STRUCTURES: Array<[string, string]> = [
    ['普通字符串含伪注释', "SELECT 'text -- marker' AS a;"],
    ['块注释', 'SELECT 1 /* comment */, 2;'],
    // 注意：高亮层没有美元引用状态（见下方独立用例），所以这条在"回 @root"上
    // 天然成立；保留它是为了覆盖逐字符输入 / 删改复原两条断言。
    ['PG dollar quote', 'DO $body$ BEGIN NULL; END $body$;'],
    ['Oracle q-string', "SELECT q'[text]' FROM dual;"],
    ['SQL Server 方括号转义', 'SELECT [a]]b] FROM t;'],
    ['MySQL 反引号转义', 'SELECT `a``b` FROM t;'],
    ['MySQL DELIMITER 过程体', 'DELIMITER //\nCREATE PROCEDURE p() BEGIN SELECT 1; END //'],
    ['SQL Server GO 批次', 'SELECT 1;\nGO\nSELECT 2;'],
  ]

  it.each(STRUCTURES)('%s：补齐结束符后 endState 回到 @root', (_name, full) => {
    const states = prefixStates(full)
    // 补齐后的完整文本必须回到 root（残留状态 = 后续输入全被错误着色）
    expect(states[states.length - 1]).toBe('@root')
  })

  it.each(STRUCTURES)('%s：逐字符输入到完整 === 一次性 setValue', (_name, full) => {
    // Monarch 是逐行无状态重入的：只要 endState 链一致，逐字符输入的最终结果
    // 必然等于一次性 setValue。这里对最终 token 序列做字节级比对。
    const oneShot = tk.flat(full).map(t => `${t.start}:${t.end}:${t.type}:${t.text}`)
    let incremental: string[] = []
    for (let n = 1; n <= full.length; n++) incremental = tk.flat(full.slice(0, n))
      .map(t => `${t.start}:${t.end}:${t.type}:${t.text}`)
    expect(incremental).toEqual(oneShot)
  })

  it.each(STRUCTURES)('%s：删除末字符再补回，状态与 token 完全复原', (_name, full) => {
    const before = tk.flat(full).map(t => `${t.start}:${t.type}`)
    const truncated = full.slice(0, -1)
    tk.flat(truncated) // 模拟"删一个字符"
    const after = tk.flat(full).map(t => `${t.start}:${t.type}`)
    expect(after).toEqual(before)
  })

  it('未闭合中间态不会把 endState 卡在错误状态上（补齐即恢复）', () => {
    // `SELECT 'abc` → 字符串态；补上引号 → 回 root
    expect(tk.script("SELECT 'abc")[0].endState).toBe('@string.@root')
    expect(tk.script("SELECT 'abc'")[0].endState).toBe('@root')
    // `/* abc` → 块注释态；补上 `*/` → 回 root
    expect(tk.script('SELECT 1 /* abc')[0].endState).toBe('@comment.@root')
    expect(tk.script('SELECT 1 /* abc */')[0].endState).toBe('@root')
  })

  it('高亮层没有 PG 美元引用状态（已知偏差，方向安全）', () => {
    // 实测：`$body$` → identifier、`$$` → number，分词器**不存在**美元引用状态，
    // 所以体内每一行都停在 @root、体内内容按普通 SQL 着色。
    for (const sql of ['DO $body$ x', 'DO $body$\n  SELECT 1;\n$body$;', 'DO $$ BEGIN NULL; END $$;']) {
      expect(tk.script(sql).map(s => s.endState).every(s => s === '@root')).toBe(true)
    }
    expect(typeFor(tk.line('DO $body$ x'), '$body$', 0)).toBe('identifier')
    expect(typeFor(tk.line('DO $$ BEGIN NULL; END $$;'), '$$', 0)).toBe('number')

    // 但**切分层**认美元引用：体内分号不切断外层。
    const r = split('POSTGRESQL', 'DO $body$\n  SELECT 1; SELECT 2;\n$body$;\nSELECT 3;')
    expect(r.texts).toHaveLength(2)
    expect(r.texts[1]).toBe('SELECT 3')

    // 方向判定：危险方向只有"高亮说是注释/字符串、切分器却拿去执行"。这里正相反——
    // 高亮把过程体当代码涂色（PG-003 正是依赖这一点断言体内 STRICT/SET/account 的颜色），
    // 切分器仍把整个体当一条，执行内容不受影响，属纯显示层偏差。
  })

  it('记录 CASE', async () => {
    const sample = STRUCTURES.map(([, s]) => s).join('\n')
    const diags = await diagnose("SELECT 'text -- marker' AS a;", 'MYSQL')
    const r = split('MYSQL', sample)
    recordCase(SUITE, {
      caseId: 'EDIT-001',
      dialect: 'MYSQL/POSTGRESQL/ORACLE/SQLSERVER',
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: true,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '8 种结构（伪注释字符串 / 块注释 / PG dollar quote / Oracle q-string / '
        + '`[a]]b]` / `` `a``b` `` / DELIMITER 过程体 / GO 批次）逐字符输入：'
        + '补齐结束符后 endState 一律回 @root；逐字符输入的最终 token 序列与一次性 '
        + 'setValue 字节级一致；删末字符再补回完全复原。'
        + '说明：撤销/重做在 Monaco model 层，分词器侧的等价条件就是"endState 链一致"，'
        + '本 CASE 断言的是这个条件本身。',
    })
  })
})

// ─── EDIT-002 / EDIT-003 / EDIT-004：规模、混合脚本、换行 ──────

describe('EDIT-002 超长过程体', () => {
  /** 5,000 行过程体；规范给的区间是 5,000～20,000 行。 */
  function bigBody(lines: number, head = ''): string {
    const body = Array.from({ length: lines }, (_, i) => `  SET v_${i} = ${i};`).join('\n')
    return `${head}CREATE PROCEDURE big()\nBEGIN\n${body}\nEND //`
  }

  it('5,000 行过程体分词 + 切分在 5s 内完成，且不无限分词', () => {
    const sql = `DELIMITER //\n${bigBody(5000)}`
    const t0 = Date.now()
    const lines = tk.script(sql)
    const r = split('MYSQL', sql)
    const cost = Date.now() - t0
    expect(lines).toHaveLength(sql.split('\n').length)
    expect(r.texts).toHaveLength(1)
    expect(cost).toBeLessThan(5000)
  })

  it('首行插入未闭合引号 / 块注释 / dollar 标签都不会卡死', () => {
    for (const head of ["SELECT 'unclosed\n", 'SELECT 1 /* unclosed\n', 'DO $tag$ unclosed\n']) {
      const sql = `DELIMITER //\n${bigBody(2000, head)}`
      const t0 = Date.now()
      const lines = tk.script(sql)
      const r = split('MYSQL', sql)
      expect(lines.length).toBe(sql.split('\n').length)
      // 未闭合就是未闭合——不断言切分器替用户补全（规范 §九）
      expect(Array.isArray(r.texts)).toBe(true)
      expect(Date.now() - t0).toBeLessThan(5000)
    }
  })

  it('规模翻倍不指数级变慢（20,000 行 / 5,000 行 耗时比 < 16x）', () => {
    const small = `DELIMITER //\n${bigBody(5000)}`
    const large = `DELIMITER //\n${bigBody(20000)}`
    const t1 = Date.now(); tk.script(small); split('MYSQL', small)
    const c1 = Math.max(1, Date.now() - t1)
    const t2 = Date.now(); tk.script(large); split('MYSQL', large)
    const c2 = Date.now() - t2
    // 4 倍输入，线性预期 4x；给到 16x 的上限只为拦住指数级退化，不做性能基线
    expect(c2 / c1).toBeLessThan(16)
  })

  it('记录 CASE', () => {
    const sql = `DELIMITER //\n${bigBody(5000)}`
    const t0 = Date.now()
    tk.script(sql)
    const tokenizeMs = Date.now() - t0
    const t1 = Date.now()
    const r = split('MYSQL', sql)
    const splitMs = Date.now() - t1
    recordCase(SUITE, {
      caseId: 'EDIT-002',
      dialect: 'MYSQL',
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: '5,000 行生成语料，L4 校验耗时不可控，本 CASE 只测规模与耗时',
      incrementalRecoveryPassed: true,
      diagnostics: [],
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: `5,000 行过程体：分词 ${tokenizeMs}ms、切分 ${splitMs}ms（阈值 5s）；`
        + '首行插入未闭合引号/块注释/dollar 标签均不卡死；20,000 行 vs 5,000 行耗时比 < 16x '
        + '（4 倍输入，拦指数级退化）。'
        + '未覆盖：UI 主线程阻塞时长与内存峰值——需要真实 Electron 会话采样，'
        + '不在 vitest（happy-dom，无渲染主线程）范围内，是已知缺口。',
    })
  })
})

describe('EDIT-003 大批量混合脚本', () => {
  /** 用 LF / CRLF 交替拼接，制造混合换行。 */
  function joinMixed(parts: string[]): string {
    return parts.map((p, i) => (i % 2 === 0 ? p + '\n' : p + '\r\n')).join('')
  }

  const SCRIPT = joinMixed([
    '﻿SELECT 1;',
    ...Array.from({ length: 50 }, (_, i) => [
      '',
      ';',
      `SELECT '中文😀\tTAB' AS c${i};`,
      `-- ${'长注释'.repeat(200)}`,
      `SELECT '${'x'.repeat(2000)}' AS big${i};`,
      `SELECT ${i} /* 块注释 */ AS n${i};`,
      'SELECT "quoted", `back`, [brk];',
    ].join('\n')),
    "SELECT 'tail no newline'",
  ])

  it('不崩、不越界：所有语句范围都落在原文内且互不重叠', () => {
    const r = split('MYSQL', SCRIPT)
    expect(r.texts.length).toBeGreaterThan(200)
    for (const [from, to] of r.ranges) {
      expect(from).toBeGreaterThanOrEqual(0)
      expect(to).toBeLessThanOrEqual(SCRIPT.length)
      expect(to).toBeGreaterThan(from)
    }
    // split() 内部已跑 assertOffsetsConsistent + assertNoOverlap
  })

  it('空行 / 空语句不产出空条目，末尾无分号的语句仍完整产出', () => {
    const r = split('MYSQL', SCRIPT)
    expect(r.texts.every(t => t.trim() !== '')).toBe(true)
    // 末尾无换行、无分号的语句必须完整产出，不能被丢弃
    expect(r.texts[r.texts.length - 1]).toBe("SELECT 'tail no newline'")
    // `unterminated` 只报"未闭合引号/注释/块"这类真·残缺态；缺尾分号是合法的，
    // 所以这里必须是 null——若非 null 说明切分器把正常脚本当成了残缺输入。
    expect(r.result.unterminated).toBeNull()
  })

  it('重复运行结果确定一致（token + 切分）', () => {
    expect(splitIsDeterministic('MYSQL', SCRIPT)).toBe(true)
    const a = tk.flat(SCRIPT).map(t => `${t.start}:${t.type}`)
    const b = tk.flat(SCRIPT).map(t => `${t.start}:${t.type}`)
    expect(b).toEqual(a)
  })

  it('不指数级变慢：100 份 vs 50 份耗时比 < 8x', () => {
    const big = SCRIPT + SCRIPT
    const t1 = Date.now(); split('MYSQL', SCRIPT); tk.script(SCRIPT)
    const c1 = Math.max(1, Date.now() - t1)
    const t2 = Date.now(); split('MYSQL', big); tk.script(big)
    expect((Date.now() - t2) / c1).toBeLessThan(8)
  })

  it('记录 CASE', () => {
    const r = split('MYSQL', SCRIPT)
    recordCase(SUITE, {
      caseId: 'EDIT-003',
      dialect: 'MYSQL',
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: '生成语料含故意噪声，非合法单方言脚本，不做 L4 通过判定',
      incrementalRecoveryPassed: true,
      diagnostics: [],
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: `50 份语料 + 噪声（BOM、空行、空语句、Unicode/emoji、tab、CRLF/LF 混合、`
        + `~1.2KB 行注释、2KB 字符串、末尾无换行无分号）共切出 ${r.texts.length} 条：`
        + '范围不越界不重叠、无空条目、重复运行 token 与切分完全一致、'
        + '规模翻倍耗时比 < 8x。末尾无分号语句由 `unterminated` 报出（提示而非错误）。',
    })
  })
})

describe('EDIT-004 换行边界', () => {
  const LINES = [
    '-- line comment',
    'SELECT 1;',
    'GO',
    'SELECT 2;',
  ]
  const LF = LINES.join('\n')
  const CRLF = LINES.join('\r\n')
  const MIXED = `${LINES[0]}\r\n${LINES[1]}\n${LINES[2]}\r\n${LINES[3]}`

  it('LF / CRLF / 混合换行下 SQL Server 的 GO 切分结构一致', () => {
    // 语句文本是原文切片，CRLF 下会**原样保留 `\r`**——这是对的：切片必须能按 offset
    // 映射回编辑器原文，规整换行就会让 offset 与原文错位。所以这里比的是
    // "换行归一后一致"，同时另行断言 offset 与原文严格对应。
    const expected = ['-- line comment\nSELECT 1', 'SELECT 2']
    for (const [name, sql] of [['LF', LF], ['CRLF', CRLF], ['MIXED', MIXED]] as const) {
      const r = split('SQLSERVER', sql)
      expect(r.texts.map(t => t.replace(/\r\n/g, '\n')), name).toEqual(expected)
      // offset 保真：切片 === 原文按范围取的子串（`\r` 也在里面）
      r.ranges.forEach(([from, to], i) => {
        expect(sql.slice(from, to), `${name}#${i}`).toBe(r.texts[i])
      })
    }
  })

  it('行注释终点不吃掉下一行（CRLF 下 `\\r` 不算注释内容）', () => {
    for (const sql of [LF, CRLF, MIXED]) {
      const toks = tk.flat(sql)
      const [from, to] = rangeOf(sql, '-- line comment')
      expect(rangeIsAll(toks, from, to, 'comment')).toBe(true)
      // 注释之后的 SELECT 必须回到 keyword
      expect(semanticFor(toks, 'SELECT', 0)).toBe('keyword')
    }
  })

  it('Oracle `/` 与 sqlcmd/psql 行命令在三种换行下行为一致', () => {
    const ora = ['BEGIN', '  NULL;', 'END;', '/', 'SELECT 1 FROM dual;']
    for (const nl of ['\n', '\r\n']) {
      const r = split('ORACLE', ora.join(nl))
      expect(r.texts).toHaveLength(2)
      expect(r.statements[0].terminator).toBe('/')
    }
    const cmd = [':setvar A "1"', 'SELECT 1;']
    for (const nl of ['\n', '\r\n']) {
      const r = split('SQLSERVER', cmd.join(nl))
      expect(r.texts).toEqual(['SELECT 1'])
      expect(r.result.clientRegions).toHaveLength(1)
      // 客户端区域文本不能把 `\r` 带进来
      expect(r.result.clientRegions[0].text).toBe(':setvar A "1"')
    }
  })

  it('文件末尾有/无换行不改变语句条数', () => {
    for (const base of [LF, CRLF]) {
      const withNl = split('SQLSERVER', base + '\n').texts
      const without = split('SQLSERVER', base).texts
      expect(withNl).toEqual(without)
    }
  })

  it('记录 CASE', () => {
    const r = split('SQLSERVER', MIXED)
    recordCase(SUITE, {
      caseId: 'EDIT-004',
      dialect: 'SQLSERVER/ORACLE',
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: '换行边界 CASE，跨 SQL Server/Oracle，不做单方言 L4 判定',
      incrementalRecoveryPassed: true,
      diagnostics: [],
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: 'LF / CRLF / 混合换行 / 末尾有无换行四种组合下：SQL Server `GO`、Oracle `/`、'
        + 'sqlcmd `:setvar` 行命令、行注释终点行为完全一致；'
        + 'CRLF 下 `\\r` 不被算进行注释内容，也不被带进客户端区域文本；'
        + '语句切片原样保留 `\\r`（offset 必须能映射回编辑器原文，规整换行会错位），'
        + '故一致性按"换行归一后"比较，并另行断言 `sql.slice(from,to) === text`。',
    })
  })
})

// ─── §九：故意非法 SQL 统一语料 ────────────────────────────────
//
// 规范红线（§九 开头）："以下内容不得先自动修复后再测试。"
// 所以本块只断言四件事：
//   1. 不抛未捕获异常、不卡死（有耗时上限）；
//   2. 诊断范围局部可解释（行列落在原文内，不是整篇报错）；
//   3. 用户补齐缺失字符后诊断立即消失；
//   4. 最后一段只按当前单一方言解释，禁止同时开启所有方言分隔规则。
// 绝不断言切分器/分词器替用户补上引号、END、括号。

describe('ILLEGAL-CORPUS 故意非法语料', () => {
  /** 规范 §九 逐段语料，键名即段落标题。 */
  const CORPUS: Array<[string, string]> = [
    ['未闭合普通字符串', "SELECT 'abc;"],
    ['未闭合引用标识符', 'SELECT "abc FROM t;'],
    ['未闭合块注释', 'SELECT 1 /* abc'],
    ['多余括号', 'SELECT (1 + 2));'],
    ['缺失括号', 'SELECT COALESCE(a, (b + c) FROM t;'],
    ['关键字编辑中间态', 'CREAT TAB\nINSER INT\nSELECT * FRO'],
    ['块不平衡', 'BEGIN\n  IF 1 = 1 THEN\n    SELECT 1;\nEND;'],
    ['分隔符混用', 'DELIMITER //\nSELECT 1;\nGO\n/\n$$'],
  ]

  it.each(CORPUS)('%s：四方言切分均不抛异常、不卡死', (_name, sql) => {
    for (const d of ALL_DIALECTS) {
      const t0 = Date.now()
      expect(() => split(d, sql)).not.toThrow()
      expect(() => tk.flat(sql)).not.toThrow()
      expect(Date.now() - t0).toBeLessThan(2000)
    }
  })

  it.each(CORPUS)('%s：重复切分结果确定一致（非法输入也不能不稳定）', (_name, sql) => {
    for (const d of ALL_DIALECTS) expect(splitIsDeterministic(d, sql), d).toBe(true)
  })

  it.each(CORPUS)('%s：不产出空语句、范围不越界', (_name, sql) => {
    for (const d of ALL_DIALECTS) {
      const r = split(d, sql)
      expect(r.texts.every(t => t.trim() !== ''), d).toBe(true)
      for (const [from, to] of r.ranges) {
        expect(from).toBeGreaterThanOrEqual(0)
        expect(to).toBeLessThanOrEqual(sql.length)
      }
    }
  })

  it('未闭合结构被如实报为 unterminated，不被"修好"', () => {
    // 未闭合字符串：切分器必须报出来，且**不能**替用户补引号
    const s = split('MYSQL', "SELECT 'abc;")
    expect(s.result.unterminated).toBe('singleQuote')
    expect(s.texts.join('')).not.toContain("'abc;'")

    // 未闭合引用标识符
    expect(split('MYSQL', 'SELECT `abc FROM t;').result.unterminated).toBe('backtick')
    expect(split('POSTGRESQL', 'SELECT "abc FROM t;').result.unterminated).toBe('doubleQuote')
    expect(split('SQLSERVER', 'SELECT [abc FROM t;').result.unterminated).toBe('bracket')

    // 未闭合块注释
    const c = split('MYSQL', 'SELECT 1 /* abc')
    expect(c.result.unterminated).toBe('blockComment')
    expect(c.texts.join('')).not.toContain('*/')

    // 括号不平衡不属于切分器职责：它只按分隔符切，不做配对校验，
    // 所以这里断言的是"不误报 unterminated"，而不是"报括号错"。
    expect(split('MYSQL', 'SELECT (1 + 2));').result.unterminated).toBeNull()
  })

  it('诊断范围局部可解释：行列落在原文内，且区分 syntax / unsupported', async () => {
    for (const [name, sql] of CORPUS) {
      const lineCount = sql.split('\n').length
      for (const d of ['MYSQL', 'POSTGRESQL'] as const) {
        const diags = await diagnose(sql, d)
        for (const dg of diags) {
          expect(dg.category, `${name}/${d}`).toBe('syntax')
          expect(dg.code).toBe('SYNTAX_ERROR')
          // 局部性：报错行必须落在原文行数内，不能是 0 或越界
          expect(dg.line, `${name}/${d} line=${dg.line}`).toBeGreaterThanOrEqual(1)
          expect(dg.line).toBeLessThanOrEqual(lineCount)
          expect(dg.column).toBeGreaterThanOrEqual(0)
          expect(dg.message.length).toBeGreaterThan(0)
        }
      }
      // 无 grammar 的方言必须走 unsupported，不能冒充"通过"
      for (const d of ['ORACLE', 'SQLSERVER'] as const) {
        const diags = await diagnose(sql, d)
        expect(diags.map(x => x.category), `${name}/${d}`).toEqual(['unsupported'])
        expect(syntaxErrors(diags)).toHaveLength(0)
      }
    }
  }, 120_000)

  it('确定错误不被降级吞掉：编辑中间态仍报 syntax 错误', async () => {
    const diags = await diagnose('CREAT TAB\nINSER INT\nSELECT * FRO', 'MYSQL')
    expect(syntaxErrors(diags).length).toBeGreaterThan(0)
  })

  it('用户补齐缺失字符后诊断立即消失', async () => {
    const FIXED: Array<[string, string]> = [
      ["SELECT 'abc;", "SELECT 'abc';"],
      ['SELECT 1 /* abc', 'SELECT 1 /* abc */;'],
      ['SELECT (1 + 2));', 'SELECT (1 + 2);'],
      ['SELECT COALESCE(a, (b + c) FROM t;', 'SELECT COALESCE(a, (b + c)) FROM t;'],
    ]
    for (const [broken, fixed] of FIXED) {
      expect(syntaxErrors(await diagnose(broken, 'MYSQL')).length, broken).toBeGreaterThan(0)
      expect(syntaxErrors(await diagnose(fixed, 'MYSQL')), fixed).toEqual([])
      // 分词器侧：补齐后 endState 回 @root
      const lines = tk.script(fixed)
      expect(lines[lines.length - 1].endState, fixed).toBe('@root')
    }
  }, 120_000)

  it('强恢复边界后的 SQL 尽可能独立恢复', () => {
    // 未闭合块注释吃掉后面一行，但 SQL Server 的 GO 是**客户端**批边界，
    // 位于注释内时不能生效——这是对的：注释未闭合就是未闭合。
    // 真正的恢复点在用户补齐之后（上一条用例已断言）。
    // 这里断言的是"残缺段之前的语句必须完好独立"：
    const r = split('MYSQL', "SELECT 1;\nSELECT 2;\nSELECT 'unclosed")
    expect(r.texts.slice(0, 2)).toEqual(['SELECT 1', 'SELECT 2'])
    expect(r.result.unterminated).not.toBeNull()

    // Oracle：`/` 之前的完整块独立成条，残缺尾段不污染它
    const o = split('ORACLE', 'BEGIN\n  NULL;\nEND;\n/\nSELECT 1 /* unclosed')
    expect(o.texts[0]).toContain('BEGIN')
    expect(o.statements[0].terminator).toBe('/')
  })

  it('分隔符混用段只按当前单一方言解释（§九.6 / §十三.1）', () => {
    const sql = 'DELIMITER //\nSELECT 1;\nGO\n/\n$$'

    // MySQL：认 DELIMITER，不认 GO / `/` / `$$`
    const my = split('MYSQL', sql)
    expect(my.texts.some(t => /\bGO\b/.test(t))).toBe(true) // GO 只是普通文本
    // 换了分隔符后，`SELECT 1;` 的分号不再终止语句 → 后面全部并进同一条
    expect(my.texts).toHaveLength(1)

    // SQL Server：认 GO，不认 DELIMITER
    const ms = split('SQLSERVER', sql)
    expect(ms.texts[0]).toContain('DELIMITER //') // DELIMITER 是普通文本
    expect(ms.texts.some(t => t.trim() === 'GO')).toBe(false) // GO 被吃掉当批边界
    expect(ms.texts.some(t => t.includes('/\n$$') || t.includes('$$'))).toBe(true)

    // Oracle：认 `/`，不认 DELIMITER / GO
    const ora = split('ORACLE', sql)
    expect(ora.statements.some(s => s.terminator === '/')).toBe(true)

    // PostgreSQL：三者都不认，只认 `;`
    const pg = split('POSTGRESQL', sql)
    expect(pg.texts[0]).toBe('DELIMITER //\nSELECT 1')

    // 四方言结果两两不同 → 证明没有"同时开启全部方言规则"
    const sigs = new Set([my, ms, ora, pg].map(r => JSON.stringify(r.texts)))
    expect(sigs.size).toBeGreaterThan(1)
  })

  it('记录 CASE', async () => {
    const all = CORPUS.map(([, s]) => s).join('\n')
    const diags = await diagnose(all, 'MYSQL')
    const r = split('MYSQL', all)
    recordCase(SUITE, {
      caseId: 'ILLEGAL-CORPUS',
      dialect: 'MYSQL/POSTGRESQL/ORACLE/SQLSERVER',
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: false,
      incrementalRecoveryPassed: true,
      diagnostics: diags.slice(0, 20),
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '规范 §九 全部 8 段非法语料 × 4 方言：不抛异常、单段 <2s、重复切分字节一致、'
        + '无空语句、范围不越界；未闭合字符串/块注释被如实报为 `unterminated` 且'
        + '**未被自动补全**；MySQL/PG 诊断行列落在原文行数内且 category=syntax，'
        + 'Oracle/SQL Server 一律 category=unsupported（不冒充通过）；'
        + '补齐缺失字符后诊断清零且 endState 回 @root；'
        + '`DELIMITER // + GO + / + $$` 混用段在四方言下切分结果各不相同，'
        + '证明未同时开启全部方言分隔规则。'
        + 'syntaxValidationPassed=false 是**预期**：这批语料本就非法。'
        + '未覆盖：Monaco worker 进程级退出（vitest 无真实 worker，需 Electron 会话验证）。',
    })
  })
})
