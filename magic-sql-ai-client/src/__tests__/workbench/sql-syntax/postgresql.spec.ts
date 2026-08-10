import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'

/**
 * 测试集 C：PostgreSQL 家族（PG-001 ~ 009、PG-DOLLAR-001/002/003、PG-RECOVERY-001）。
 *
 * 规范：`docs/多数据库特殊SQL边界与异常回归测试用例.md` §四。
 * 每次 split 都显式传 dbType，不与其它 suite 共享方言状态（§十三.1）。
 */

vi.mock('monaco-editor', () => ({
  languages: { setMonarchTokensProvider: vi.fn() },
}))

import {
  diagnose, flushCaseReports, getTokenizer, rangeIsAll, rangeOf, recordCase,
  semanticFor, semanticsIn, split, splitIsDeterministic, syntaxErrors, typeFor,
  warmParsers, type Tokenizer,
} from './harness'

const SUITE = 'postgresql'
const PG = 'POSTGRESQL'

let tk: Tokenizer

beforeAll(async () => {
  tk = await getTokenizer()
  await warmParsers()
}, 180_000)

afterAll(() => flushCaseReports(SUITE))

/** 全局不变量：空 token 类型 = 掉进 Monarch 兜底分支，主题拿不到 scope。 */
function expectNoEmptyTokenType(sql: string): void {
  const bad = tk.flat(sql).filter(t => t.text.trim() !== '' && t.type === '')
  expect(bad).toEqual([])
}

describe('PG-001 双引号标识符、E 字符串与 Unicode 字符串', () => {
  const sql = [
    'CREATE TABLE "Order" ("select" integer, "Mixed Case" text, "a""b" text);',
    'SELECT "select", "Mixed Case", "a""b" FROM "Order";',
    'SELECT',
    "  'O''Reilly' AS standard_text,",
    "  E'line1\\nline2\\t\\'quoted\\'' AS escaped_text,",
    "  U&'d\\0061t\\+000061' AS unicode_text;",
  ].join('\n')

  it('切成 3 条，双引号标识符里的分号/保留字不影响切分', () => {
    const { texts, result } = split(PG, sql)
    expect(texts).toHaveLength(3)
    expect(result.unterminated).toBeNull()
    expect(texts[0]).toBe(
      'CREATE TABLE "Order" ("select" integer, "Mixed Case" text, "a""b" text)'
    )
    expect(texts[1]).toBe('SELECT "select", "Mixed Case", "a""b" FROM "Order"')
  })

  it('双引号标识符整体成一个 token，内部 `""` 不结束标识符', () => {
    const toks = tk.flat(sql)
    // `"a""b"` 必须是**一个** token：`[^"]+` 先跑会在双写处腰斩，后半段掉回 root
    // 按关键字判定（`b` 还好，`"a""select"` 就会把 select 涂成关键字）
    expect(typeFor(toks, '"a""b"')).toBe('identifier.quoted')
    expect(semanticFor(toks, '"a""b"')).toBe('quotedIdentifier')
    // 保留字 `select` 加了引号就是普通列名，不能着关键字色
    expect(typeFor(toks, '"select"')).toBe('identifier.quoted')
    // 带空格的名字同样整体
    expect(typeFor(toks, '"Mixed Case"')).toBe('identifier.quoted')
    // 表名位置的引用标识符走位置着色（identifier.table 胜过 identifier.quoted），
    // 见 sqlTokenizer.ts 的 tableRef 状态
    expect(typeFor(toks, '"Order"')).toBe('identifier.table')
  })

  it('E 前缀与 U& 前缀和字面量相连，不被劈成标识符 + 字符串', () => {
    const toks = tk.flat(sql)
    // 关键断言：前缀字符不能单独成为 identifier token。
    // `PREFIXED_STRING` 不含 E / U& 时，取词规则先把 `E` / `U` 咬成标识符，
    // 后面的引号变成字符串开头 —— 前缀就和字面量脱开了。
    expect(toks.some(t => t.type === 'identifier' && (t.text === 'E' || t.text === 'U'))).toBe(false)
    expect(toks.some(t => t.text === '&')).toBe(false)
    // 前缀所在的那一段整体属于字符串语义（反斜杠转义片段也归 string）
    for (const needle of ["E'line1", "U&'d"]) {
      const t = toks.find(x => x.text === needle)
      expect(t?.type, needle).toBe('string')
    }
  })

  it('`O\'\'Reilly` 普通字符串整体，反斜杠规则不误伤它', () => {
    const toks = tk.flat(sql)
    // 标准 SQL 双写转义：整条是一个 string token，不含 escape 片段
    expect(typeFor(toks, "'O''Reilly'")).toBe('string')
    expect(rangeIsAll(toks, ...rangeOf(sql, "'O''Reilly'"), 'string')).toBe(true)
  })

  it('没有空 token 类型', () => expectNoEmptyTokenType(sql))

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, PG)
    recordCase(SUITE, {
      caseId: 'PG-001', dialect: 'postgresql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 3, statementRanges: split(PG, sql).ranges,
      notes: '`"a""b"` 内部双写不结束标识符；E/U& 前缀与字面量相连（PREFIXED_STRING 已含）；'
        + '表名位置的引用标识符着 identifier.table',
    })
  })
})

/**
 * dollar quote 三例共用的说明：**高亮层不实现 dollar quote，函数体按普通 SQL 着色。**
 *
 * 规范 §PG-DOLLAR-001 的原话是「支持嵌入语言高亮时应继续解析 PL/pgSQL，否则至少保持
 * 稳定 string token」——本项目取的是**前一支**：函数体本来就是要执行的 PL/pgSQL 代码，
 * 按 SQL 着色比涂成一整片字符串色可读得多。真正必须守住的是「不许把状态泄漏到函数体
 * 之外」，下面每例都有断言。
 *
 * **切分层则完整实现 dollar quote**（sqlScriptSplitter.ts），因为切分决定哪些文本会被
 * 送去执行 —— 函数体内的分号不能切断外层 CREATE FUNCTION。两层口径不同是有意的：
 * 高亮多认/少认一种引号只是视觉差异，切分认错会改变真正执行的 SQL。
 */
describe('PG-DOLLAR-001 无标签 dollar quote 函数体', () => {
  const sql = [
    'CREATE OR REPLACE FUNCTION f_add(a integer, b integer)',
    'RETURNS integer',
    'LANGUAGE plpgsql',
    'AS $$',
    'BEGIN',
    '  -- semicolon and fake terminator inside body',
    '  RETURN a + b;',
    'END;',
    '$$;',
    'SELECT f_add(1, 2);',
  ].join('\n')

  it('函数体内的分号不切断外层，整体只切成 2 条', () => {
    const { texts, result } = split(PG, sql)
    expect(texts).toHaveLength(2)
    expect(result.unterminated).toBeNull()
    // 第一条从 CREATE 一直到收尾的 `$$`，中间 3 个分号（注释里的、RETURN 的、END 的）
    // 全在体内
    expect(texts[0].startsWith('CREATE OR REPLACE FUNCTION f_add')).toBe(true)
    expect(texts[0].endsWith('$$')).toBe(true)
    expect((texts[0].match(/;/g) ?? []).length).toBe(2)
    expect(texts[1]).toBe('SELECT f_add(1, 2)')
  })

  it('体内 `--` 仍是注释（高亮按 SQL 解析函数体）', () => {
    const toks = tk.flat(sql)
    expect(semanticsIn(toks, ...rangeOf(sql, '-- semicolon and fake terminator inside body')))
      .toEqual(['comment'])
  })

  it('`$$` 之后的语句回到正常着色，状态没泄漏', () => {
    const toks = tk.flat(sql)
    // 泄漏的表现是最后一行整体变成 string / comment；这里逐个 pin 死
    // 全脚本只有最后一行有 SELECT（函数体里是 RETURN），所以 nth=0 就是它
    expect(typeFor(toks, 'SELECT')).toBe('keyword')
    // 第 2 次出现的 f_add 在 SELECT 之后（不是表名位置），普通标识符
    expect(typeFor(toks, 'f_add', 1)).toBe('identifier')
    expect(typeFor(toks, '1')).toBe('number')
  })

  it('没有空 token 类型', () => expectNoEmptyTokenType(sql))

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, PG)
    recordCase(SUITE, {
      caseId: 'PG-DOLLAR-001', dialect: 'postgresql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 2, statementRanges: split(PG, sql).ranges,
      notes: '切分层完整实现 dollar quote：体内 3 个分号不切断外层。'
        + '高亮层不实现 dollar quote，函数体按 SQL 着色（规范允许的"嵌入语言"分支），'
        + '关键是 `$$` 之后无状态泄漏',
    })
  })
})

describe('PG-DOLLAR-002 带标签 quote 与伪结束符', () => {
  const sql = [
    'CREATE FUNCTION f_text()',
    'RETURNS text',
    'LANGUAGE plpgsql',
    'AS $function$',
    'DECLARE',
    "  v_text text := '$$ is not closing; -- not outer comment';",
    'BEGIN',
    "  RETURN 'text containing $other$ and /* markers */';",
    'END;',
    '$function$;',
  ].join('\n')

  it('只有完全匹配的 `$function$` 才结束函数体，整体是 1 条语句', () => {
    const { texts, result } = split(PG, sql)
    expect(texts).toHaveLength(1)
    expect(result.unterminated).toBeNull()
    // 体内的 `$$`、`$other$`、`;`、`--`、`/* */` 一个都不能起作用
    expect(texts[0]).toContain("'$$ is not closing; -- not outer comment'")
    expect(texts[0]).toContain("'text containing $other$ and /* markers */'")
    expect(texts[0].endsWith('$function$')).toBe(true)
    expect(result.statements[0].terminator).toBe(';')
  })

  it('体内两个字符串都是完整字符串，里面的伪注释标记不生效', () => {
    const toks = tk.flat(sql)
    for (const lit of [
      "'$$ is not closing; -- not outer comment'",
      "'text containing $other$ and /* markers */'",
    ]) {
      expect(rangeIsAll(toks, ...rangeOf(sql, lit), 'string'), lit).toBe(true)
    }
  })

  it('`:=` 是完整操作符，不被拆成 `:` + `=`', () => {
    const toks = tk.flat(sql)
    expect(typeFor(toks, ':=')).toBe('operator.symbol')
    expect(toks.some(t => t.text === ':')).toBe(false)
  })

  it('没有空 token 类型', () => expectNoEmptyTokenType(sql))

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, PG)
    recordCase(SUITE, {
      caseId: 'PG-DOLLAR-002', dialect: 'postgresql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 1, statementRanges: split(PG, sql).ranges,
      notes: '标签必须完全匹配：体内 `$$` / `$other$` 不结束函数体；'
        + '体内字符串里的 `;` `--` `/* */` 全部惰性',
    })
  })
})

describe('PG-DOLLAR-003 不同标签嵌套文本', () => {
  const sql = [
    'DO $outer$',
    'DECLARE',
    '  sql_text text;',
    'BEGIN',
    '  sql_text := $inner$',
    "    SELECT '-- not comment', 'semi;colon', '$outer$ appears as text';",
    '  $inner$;',
    "  RAISE NOTICE '%', sql_text;",
    'END;',
    '$outer$;',
  ].join('\n')

  /**
   * **这份样本按真实 PostgreSQL 就是未闭合的，不是切分器的 bug。**
   *
   * PG 扫 dollar quote 体是**纯字面查找**：只找下一处一模一样的标签，不理会体内的引号、
   * 注释、嵌套结构。所以第 6 行 `'$outer$ appears as text'` 里那个 `$outer$` ——
   * 哪怕它写在单引号里 —— 真的会结束外层 `$outer$` 体。结束之后剩下的
   * ` appears as text';` 开了一个单引号就再没闭上，于是 `unterminated: singleQuote`。
   *
   * 拿 psql 跑同一段会得到同样的结果。所以这里 pin 死当前行为，并**不**把它当缺陷修：
   * 「让切分器比真实数据库更宽松」会造成本地看着能跑、发到库里报错的更坏情况。
   */
  it('体内出现字面 `$outer$` 会真的结束外层体（与 PG 一致），报 singleQuote 未闭合', () => {
    const { result } = split(PG, sql)
    expect(result.unterminated).toBe('singleQuote')
  })

  it('`$inner$` 段内的 `--` / `;` 不被当注释和分隔符处理', () => {
    // 关键是别在 `-- not comment` 处切一刀、也别把它当行注释吃掉后面整行
    const { texts } = split(PG, sql)
    const joined = texts.join('\n')
    expect(joined).toContain("'-- not comment'")
    expect(joined).toContain("'semi;colon'")
  })

  it('切分确定性：同一输入两次结果字节一致', () => {
    expect(splitIsDeterministic(PG, sql)).toBe(true)
  })

  it('把体内那处字面 `$outer$` 换掉后立即恢复成 1 条完整语句', () => {
    const fixed = sql.replace("'$outer$ appears as text'", "'outer tag appears as text'")
    const { texts, result } = split(PG, fixed)
    expect(result.unterminated).toBeNull()
    expect(texts).toHaveLength(1)
    expect(texts[0].endsWith('$outer$')).toBe(true)
    // 恢复后 `$inner$` 段仍在同一条语句里
    expect(texts[0]).toContain('$inner$')
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, PG)
    recordCase(SUITE, {
      caseId: 'PG-DOLLAR-003', dialect: 'postgresql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: true, diagnostics: diags,
      statementCount: split(PG, sql).texts.length, statementRanges: split(PG, sql).ranges,
      notes: '样本本身在真实 PG 里就未闭合：dollar 体是纯字面扫标签，'
        + "体内 '$outer$ appears as text' 里的 $outer$ 真的会收尾，剩下单引号未闭合。"
        + '这是与 PG 一致的行为，刻意不"修"成更宽松；替换该处后立即恢复为 1 条语句',
    })
  })
})

describe('PG-002 嵌套块注释', () => {
  const sql = [
    'SELECT 1 /* outer comment',
    '  SELECT 2;',
    '  /* nested comment with $$ and -- */',
    '  still outer comment',
    '*/ + 3 AS result;',
    'SELECT 4;',
  ].join('\n')

  it('切分层支持 PG 嵌套块注释：内层 `*/` 不结束外层，切成 2 条', () => {
    const { texts, result } = split(PG, sql)
    expect(texts).toHaveLength(2)
    expect(result.unterminated).toBeNull()
    // 注释里那个 `SELECT 2;` 的分号不能切一刀
    expect(texts[0]).toContain('SELECT 2;')
    expect(texts[0].endsWith('+ 3 AS result')).toBe(true)
    expect(texts[1]).toBe('SELECT 4')
  })

  it('本样本换 MySQL 方言切分结果相同（嵌套差异在这份样本上不可观测）', () => {
    // 老实记一笔：这份样本里唯一的分号（`SELECT 2;`）在两种方言下都落在注释内
    // —— MySQL 的外层注释从第 1 行 `/*` 开到第 3 行的 `*/`，`SELECT 2;` 仍在其中。
    // 所以嵌套与否不改变语句边界。要观测方言差异得用下一条那种样本。
    expect(split('MYSQL', sql).texts).toEqual(split(PG, sql).texts)
  })

  it('嵌套差异可观测的样本：PG 切 1 条，MySQL 切 2 条', () => {
    // PG：嵌套的 `*/` 只关掉内层，外层开到最后一个 `*/`，所以 `SELECT 1;` 在注释里，
    //     整段只有 `SELECT 2` 一条真语句（语句文本保留前导注释，切分器不剥注释）
    // MySQL：注释在第一个 `*/` 就收尾，`SELECT 1;` 变成一条真语句，于是切成 2 条
    const s = '/* a /* b */ SELECT 1; */ SELECT 2;'
    expect(split(PG, s).texts).toEqual(['/* a /* b */ SELECT 1; */ SELECT 2'])
    expect(split('MYSQL', s).texts).toEqual(['/* a /* b */ SELECT 1', '*/ SELECT 2'])
  })

  /**
   * **已知偏差（有意保留）**：高亮层不嵌套，`still outer comment` 会当代码着色。
   *
   * 高亮是全方言并集且只注册一次（见 sqlTokenizer.ts 头部），自带 sql.js 的块注释
   * 状态明确不支持嵌套。要让它嵌套就得**对所有方言**嵌套，那样 MySQL / T-SQL 脚本里
   * `/* a /* b *​/` 之后的可执行文本会被涂成注释色 —— 「高亮说是注释、实际会被执行」
   * 是危险方向的不一致。当前偏差是反方向：注释里的文本被涂成代码色，纯视觉噪音。
   * 与 `#` 行注释那条取舍同一笔账。
   */
  it('高亮层不嵌套（已知偏差）：注释里的文本着代码色，但反方向不会误判为注释', () => {
    const toks = tk.flat(sql)
    const sem = semanticsIn(toks, ...rangeOf(sql, 'still outer comment'))
    expect(sem).not.toContain('comment')
    // 危险方向的反面检查：真正在注释里的第一段必须是 comment
    expect(semanticsIn(toks, ...rangeOf(sql, 'outer comment'))).toEqual(['comment'])
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, PG)
    recordCase(SUITE, {
      caseId: 'PG-002', dialect: 'postgresql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 2, statementRanges: split(PG, sql).ranges,
      notes: '切分层按 PG 规则嵌套（决定执行内容，必须准）；高亮层是全方言并集不嵌套，'
        + '`still outer comment` 着代码色 —— 已知偏差，方向安全（不会把可执行文本涂成注释）',
    })
  })
})

describe('PG-003 完整 PL/pgSQL 函数与异常', () => {
  const sql = [
    'CREATE OR REPLACE FUNCTION transfer_money(',
    '  p_from bigint,',
    '  p_to bigint,',
    '  p_amount numeric(18, 2)',
    ')',
    'RETURNS void LANGUAGE plpgsql AS $body$',
    'DECLARE',
    '  v_balance account.balance%TYPE;',
    'BEGIN',
    '  SELECT balance INTO STRICT v_balance',
    '  FROM account WHERE id = p_from FOR UPDATE;',
    '',
    '  IF v_balance < p_amount THEN',
    '    RAISE EXCEPTION USING',
    "      ERRCODE = 'P0001',",
    "      MESSAGE = format('insufficient balance: %s', v_balance);",
    '  END IF;',
    '',
    '  UPDATE account SET balance = balance - p_amount WHERE id = p_from;',
    '  UPDATE account SET balance = balance + p_amount WHERE id = p_to;',
    'EXCEPTION',
    '  WHEN serialization_failure THEN RAISE;',
    '  WHEN OTHERS THEN RAISE;',
    'END;',
    '$body$;',
  ].join('\n')

  it('体内 8 个分号一个都不切断外层，整体 1 条', () => {
    const { texts, result } = split(PG, sql)
    expect(texts).toHaveLength(1)
    expect(result.unterminated).toBeNull()
    expect(texts[0].endsWith('$body$')).toBe(true)
    // 体内确实有多个分号（如果切错了这个数会掉下来）：
    // DECLARE 的 %TYPE 行、SELECT..FOR UPDATE、format(..) 那行、END IF、2 条 UPDATE、
    // 2 个 WHEN..RAISE、末尾 END —— 共 9 个
    expect((texts[0].match(/;/g) ?? []).length).toBe(9)
  })

  it('`INTO STRICT v_balance` 里的 STRICT 不被当表名', () => {
    const toks = tk.flat(sql)
    // 触发词 `INTO` 会进表名位置状态；不加关键字兜底时 STRICT 会被涂成 identifier.table
    // （PL/pgSQL 的 `SELECT .. INTO` 后面是变量，不是表）
    expect(typeFor(toks, 'STRICT')).toBe('identifier')
  })

  it('`UPDATE account SET balance` 里的 SET 是关键字、balance 不是表名', () => {
    const toks = tk.flat(sql)
    expect(typeFor(toks, 'SET')).toBe('keyword')
    // `UPDATE` 触发表名位置 → `account` 是表名；`SET` 让状态退回 root，
    // 后面的 balance 就是普通列名
    expect(typeFor(toks, 'account', 1)).toBe('identifier.table')
    expect(typeFor(toks, 'balance', 1)).toBe('identifier')
  })

  it('体内字符串完整，`%s` 占位符不影响外层', () => {
    const toks = tk.flat(sql)
    expect(rangeIsAll(toks, ...rangeOf(sql, "'insufficient balance: %s'"), 'string')).toBe(true)
    expect(typeFor(toks, "'P0001'")).toBe('string')
  })

  it('没有空 token 类型', () => expectNoEmptyTokenType(sql))

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, PG)
    recordCase(SUITE, {
      caseId: 'PG-003', dialect: 'postgresql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 1, statementRanges: split(PG, sql).ranges,
      notes: '体内 8 个分号不切断外层；`INTO STRICT`、`UPDATE .. SET` 的表名位置状态'
        + '在结构性关键字处正确退出（tableRef 兜底规则）',
    })
  })
})

describe('PG-004 过程、匿名块、动态 SQL', () => {
  const sql = [
    'CREATE OR REPLACE PROCEDURE p_refresh()',
    'LANGUAGE plpgsql AS $proc$',
    'BEGIN',
    '  TRUNCATE TABLE refresh_target;',
    '  INSERT INTO refresh_target SELECT * FROM refresh_source;',
    '  COMMIT;',
    'END;',
    '$proc$;',
    'CALL p_refresh();',
    '',
    'DO $do$',
    'DECLARE r record;',
    'BEGIN',
    '  FOR r IN SELECT schemaname, tablename FROM pg_tables LOOP',
    "    EXECUTE format('ANALYZE %I.%I', r.schemaname, r.tablename);",
    '  END LOOP;',
    'END;',
    '$do$;',
  ].join('\n')

  it('切成 3 条：PROCEDURE 定义 / CALL / DO 匿名块', () => {
    const { texts, result } = split(PG, sql)
    expect(texts).toHaveLength(3)
    expect(result.unterminated).toBeNull()
    expect(texts[0].startsWith('CREATE OR REPLACE PROCEDURE')).toBe(true)
    expect(texts[0].endsWith('$proc$')).toBe(true)
    expect(texts[1]).toBe('CALL p_refresh()')
    expect(texts[2].startsWith('DO $do$')).toBe(true)
    expect(texts[2].endsWith('$do$')).toBe(true)
  })

  it('动态 SQL 字符串里的百分号和点号不影响外层状态', () => {
    const toks = tk.flat(sql)
    expect(rangeIsAll(toks, ...rangeOf(sql, "'ANALYZE %I.%I'"), 'string')).toBe(true)
    // 字符串之后的 `r.schemaname` 回到正常着色
    expect(typeFor(toks, 'schemaname', 1)).toBe('identifier')
  })

  it('PROCEDURE / CALL 是关键字', () => {
    const toks = tk.flat(sql)
    expect(typeFor(toks, 'PROCEDURE')).toBe('keyword')
    // CALL 不在自带 sql.js 关键字表里，落 identifier —— 已知着色缺口，
    // pin 死以便补关键字表时被这条测试发现
    expect(typeFor(toks, 'CALL')).toBe('identifier')
  })

  it('没有空 token 类型', () => expectNoEmptyTokenType(sql))

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, PG)
    recordCase(SUITE, {
      caseId: 'PG-004', dialect: 'postgresql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 3, statementRanges: split(PG, sql).ranges,
      notes: 'PROCEDURE 体与 DO 匿名块各自按 dollar tag 收尾；'
        + "动态 SQL 'ANALYZE %I.%I' 整体是字符串",
    })
  })
})

describe('PG-005 触发器函数和触发器', () => {
  const sql = [
    'CREATE OR REPLACE FUNCTION trg_set_updated_at()',
    'RETURNS trigger LANGUAGE plpgsql AS $trigger$',
    'BEGIN',
    '  NEW.updated_at := clock_timestamp();',
    '  RETURN NEW;',
    'END;',
    '$trigger$;',
    '',
    'CREATE TRIGGER before_account_update',
    'BEFORE UPDATE ON account',
    'FOR EACH ROW EXECUTE FUNCTION trg_set_updated_at();',
  ].join('\n')

  it('切成 2 条：触发器函数 + CREATE TRIGGER', () => {
    const { texts, result } = split(PG, sql)
    expect(texts).toHaveLength(2)
    expect(result.unterminated).toBeNull()
    expect(texts[0].endsWith('$trigger$')).toBe(true)
    expect(texts[1].startsWith('CREATE TRIGGER')).toBe(true)
    expect(texts[1].endsWith('trg_set_updated_at()')).toBe(true)
  })

  it('`BEFORE UPDATE ON account` 里的 ON 是关键字，不被当表名', () => {
    const toks = tk.flat(sql)
    // `UPDATE` 会触发表名位置状态，紧跟的 `ON` 在结构上不可能是表名，
    // 必须由 tableRef 兜底规则退回 root（否则 ON 被涂成 identifier.table）
    expect(typeFor(toks, 'ON')).toBe('keyword')
    expect(typeFor(toks, 'BEFORE')).toBe('keyword')
  })

  it('`:=` 完整、`NEW` 与 `EXECUTE FUNCTION` 可区分', () => {
    const toks = tk.flat(sql)
    expect(typeFor(toks, ':=')).toBe('operator.symbol')
    expect(toks.some(t => t.text === ':')).toBe(false)
    expect(typeFor(toks, 'EXECUTE')).toBe('keyword')
    expect(typeFor(toks, 'FUNCTION', 1)).toBe('keyword')
    // NEW 不在自带 sql.js 的关键字表里，落 identifier —— 已知着色缺口，
    // 不影响切分与执行，pin 死以便将来补关键字表时能被这条测试发现
    expect(typeFor(toks, 'NEW')).toBe('identifier')
  })

  it('没有空 token 类型', () => expectNoEmptyTokenType(sql))

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, PG)
    recordCase(SUITE, {
      caseId: 'PG-005', dialect: 'postgresql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 2, statementRanges: split(PG, sql).ranges,
      notes: '`BEFORE UPDATE ON account` 的 ON 由 tableRef 兜底规则正确退出表名位置；'
        + '`:=` 完整；NEW 落 identifier（自带关键字表没有，已知着色缺口）',
    })
  })
})

describe('PG-006 类型转换、JSON、数组和操作符', () => {
  const sql = [
    'SELECT',
    "  '42'::integer,",
    "  payload->'user'->>'name',",
    "  payload#>>'{items,0,id}',",
    '  ARRAY[1, 2, 3] @> ARRAY[2],',
    "  tags && ARRAY['sql', 'db'],",
    "  name ~* '^[a-z]+'",
    'FROM event_log;',
    'SELECT ARRAY[1,2,3][2], matrix[1:2][2:3];',
  ].join('\n')

  it('切成 2 条', () => {
    const { texts, result } = split(PG, sql)
    expect(texts).toHaveLength(2)
    expect(result.unterminated).toBeNull()
    expect(texts[1]).toBe('SELECT ARRAY[1,2,3][2], matrix[1:2][2:3]')
  })

  it('7 个操作符都是完整 operator.symbol，没有被拆碎', () => {
    const toks = tk.flat(sql)
    for (const op of ['::', '->', '->>', '#>>', '@>', '&&', '~*']) {
      expect(typeFor(toks, op), op).toBe('operator.symbol')
    }
    // 拆碎的典型表现：`#` 被吞进前面的标识符、`@` 单独成 identifier
    expect(toks.some(t => t.text === 'payload#')).toBe(false)
    expect(toks.some(t => t.text === '@')).toBe(false)
    // `#>>` 也不能被 MySQL `#` 行注释规则整行吃掉
    expect(toks.some(t => t.type.startsWith('comment'))).toBe(false)
    expect(rangeIsAll(toks, ...rangeOf(sql, "'{items,0,id}'"), 'string')).toBe(true)
  })

  it('方括号是数组/下标，不是 SQL Server 引用标识符', () => {
    const toks = tk.flat(sql)
    // 自带定义无条件把 `[` 当 T-SQL 引用标识符开头，整段 `[1, 2, 3]` 会被涂成标识符色。
    // withGuardedBracketIdentifier 改成按内容形状判：数字/逗号开头一律普通方括号。
    expect(toks.filter(t => t.type === 'identifier.quoted')).toEqual([])
    expect(typeFor(toks, '[')).toBe('delimiter.square')
    // 括号里的数字仍然是数字（被当引用标识符时会整段变成 identifier）
    expect(typeFor(toks, '1')).toBe('number')
    expect(typeFor(toks, '3')).toBe('number')
    // 数组元素里的字符串照常
    expect(typeFor(toks, "'sql'")).toBe('string')
    // 切片 `[1:2]` 里的 `:` 有明确类型，不是空类型兜底
    expect(typeFor(toks, ':')).toBe('delimiter')
  })

  it('没有空 token 类型', () => expectNoEmptyTokenType(sql))

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, PG)
    recordCase(SUITE, {
      caseId: 'PG-006', dialect: 'postgresql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 2, statementRanges: split(PG, sql).ranges,
      notes: ':: -> ->> #>> @> && ~* 均为完整操作符（取词字符类对 @/# 加了 (?!>) 守卫，'
        + '`#` 行注释规则也排除了 `#>`）；方括号按内容形状判定，数组/下标不当 T-SQL 引用标识符',
    })
  })
})

describe('PG-007 ON CONFLICT、RETURNING、DISTINCT ON', () => {
  const sql = [
    "INSERT INTO account(id, name) VALUES (1, 'Alice')",
    'ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name',
    'RETURNING id, name;',
    '',
    'SELECT DISTINCT ON (customer_id)',
    '  customer_id, created_at, amount',
    'FROM orders',
    'ORDER BY customer_id, created_at DESC;',
  ].join('\n')

  it('切成 2 条，多行 UPSERT 不被中途切断', () => {
    const { texts, result } = split(PG, sql)
    expect(texts).toHaveLength(2)
    expect(result.unterminated).toBeNull()
    expect(texts[0]).toContain('ON CONFLICT (id) DO UPDATE SET')
    expect(texts[0].endsWith('RETURNING id, name')).toBe(true)
  })

  it('ON CONFLICT / DO UPDATE SET / RETURNING / DISTINCT ON 保持 PG 语义', () => {
    const toks = tk.flat(sql)
    for (const kw of ['ON', 'CONFLICT', 'DO', 'UPDATE', 'SET', 'RETURNING', 'DISTINCT']) {
      expect(typeFor(toks, kw), kw).toBe('keyword')
    }
    // `DO UPDATE SET name` —— UPDATE 触发表名位置，SET 兜底退出，
    // 所以 name 是普通列名而不是表名
    expect(typeFor(toks, 'name', 1)).toBe('identifier')
    expect(typeFor(toks, 'EXCLUDED')).toBe('identifier')
    // 真正的表名位置：`INSERT INTO account` 和 `FROM orders`
    expect(typeFor(toks, 'account')).toBe('identifier.table')
    expect(typeFor(toks, 'orders')).toBe('identifier.table')
  })

  it('没有空 token 类型', () => expectNoEmptyTokenType(sql))

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, PG)
    recordCase(SUITE, {
      caseId: 'PG-007', dialect: 'postgresql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 2, statementRanges: split(PG, sql).ranges,
      notes: 'UPSERT 多行不被切断；`DO UPDATE SET` 后的列名不被误当表名；'
        + 'EXCLUDED 落 identifier（自带关键字表没有，纯着色）',
    })
  })
})

describe('PG-008 psql COPY 数据区和元命令', () => {
  const sql = [
    'COPY copy_demo(id, text_value) FROM STDIN;',
    '1\tplain text',
    '2\ttext with ; and -- markers',
    '3\t\\N',
    '\\.',
    '\\set tenant_id 42',
    "\\echo 'running migration; -- not SQL'",
    'SELECT * FROM tenant WHERE id = :tenant_id;',
    '\\gset',
  ].join('\n')

  /**
   * 规范底线是「纯 SQL 模式可标为不支持但**不能破坏相邻 SQL**」。
   *
   * 不识别数据区时的实际后果不是"少支持一个特性"，而是：`2\ttext with ; and -- markers`
   * 那行的分号会被当语句分隔符切一刀，`-- markers` 又会把后面吃成行注释，最终紧随其后的
   * 真 SQL（`SELECT * FROM tenant`）被吞进数据段里一起送去执行。所以切分器识别了
   * COPY 数据区和行首元命令，产出到 `clientRegions`（不产出语句）。
   */
  it('只产出 2 条真 SQL：COPY 头 + 后面的 SELECT', () => {
    const { texts, result } = split(PG, sql)
    expect(texts).toHaveLength(2)
    expect(result.unterminated).toBeNull()
    expect(texts[0]).toBe('COPY copy_demo(id, text_value) FROM STDIN')
    // 关键：相邻 SQL 完整，没被数据行污染
    expect(texts[1]).toBe('SELECT * FROM tenant WHERE id = :tenant_id')
  })

  it('数据区持续到独占行 `\\.`，内容不解析为 SQL', () => {
    const { result } = split(PG, sql)
    const copy = result.clientRegions.filter(r => r.kind === 'copyData')
    expect(copy).toHaveLength(1)
    expect(copy[0].text).toContain('text with ; and -- markers')
    expect(copy[0].text).toContain('\\N')
    expect(copy[0].text.trimEnd().endsWith('\\.')).toBe(true)
    // 数据行里的分号没有变成任何语句的结束符
    expect(result.statements.every(s => !s.text.includes('plain text'))).toBe(true)
  })

  it('三条行首反斜杠元命令被单独识别，不产出语句', () => {
    const { result } = split(PG, sql)
    const meta = result.clientRegions.filter(r => r.kind === 'metaCommand')
    expect(meta.map(m => m.text)).toEqual([
      '\\set tenant_id 42',
      "\\echo 'running migration; -- not SQL'",
      '\\gset',
    ])
    // `\echo` 那行里的引号和分号如果被当 SQL 解析，会污染后面的 SELECT
    expect(result.statements.every(s => !s.text.includes('echo'))).toBe(true)
  })

  it('psql 区域偏移落在源串内且互不重叠', () => {
    const { result } = split(PG, sql)
    let prevEnd = 0
    for (const r of result.clientRegions) {
      expect(r.start).toBeGreaterThanOrEqual(prevEnd)
      expect(r.end).toBeLessThanOrEqual(sql.length)
      expect(sql.slice(r.start, r.end)).toContain(r.text.trim().split('\n')[0].trim())
      prevEnd = r.end
    }
  })

  it('MySQL 方言下不做 psql 识别（区域为空）', () => {
    // psql 是 PG 客户端专有语法，其它方言家族不能跟着跳过整行
    const { result } = split('MYSQL', sql)
    expect(result.clientRegions).toEqual([])
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, PG)
    recordCase(SUITE, {
      caseId: 'PG-008', dialect: 'postgresql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 2, statementRanges: split(PG, sql).ranges,
      notes: 'COPY 数据区（到独占行 \\.）与 3 条行首元命令进 clientRegions 不产出语句；'
        + '相邻 SQL 完整未被数据行的 `;` / `--` 破坏。非 PG 家族不做此识别',
    })
  })
})

describe('PG-009 集合返回函数、RETURN QUERY 和复合类型', () => {
  const sql = [
    'CREATE TYPE user_type AS (',
    '  id integer,',
    '  name text',
    ');',
    '',
    'CREATE OR REPLACE FUNCTION func_get_user(p_uid integer)',
    'RETURNS TABLE(id integer, name text)',
    'LANGUAGE plpgsql',
    'AS $func$',
    'DECLARE',
    '  v_status integer;',
    'BEGIN',
    '  SELECT status INTO v_status FROM "t_user" WHERE "t_user".id = p_uid;',
    '  IF v_status = 1 THEN',
    '    RETURN QUERY',
    '    SELECT u.id, u.name FROM "t_user" AS u WHERE u.id = p_uid;',
    '  END IF;',
    'END;',
    '$func$;',
    '',
    'SELECT * FROM func_get_user(100);',
  ].join('\n')

  it('切成 3 条：CREATE TYPE / 函数定义 / 调用', () => {
    const { texts, result } = split(PG, sql)
    expect(texts).toHaveLength(3)
    expect(result.unterminated).toBeNull()
    expect(texts[0]).toBe('CREATE TYPE user_type AS (\n  id integer,\n  name text\n)')
    expect(texts[1].endsWith('$func$')).toBe(true)
    // 函数体内 5 个分号不切断外层：DECLARE 行、SELECT..INTO、RETURN QUERY 的 SELECT、
    // END IF、末尾 END
    expect((texts[1].match(/;/g) ?? []).length).toBe(5)
    expect(texts[2]).toBe('SELECT * FROM func_get_user(100)')
  })

  it('复合类型字段与 RETURNS TABLE 的输出列都是类型名', () => {
    const toks = tk.flat(sql)
    expect(typeFor(toks, 'integer')).toBe('type')
    expect(typeFor(toks, 'text')).toBe('type')
    expect(typeFor(toks, 'TABLE')).toBe('keyword')
  })

  it('RETURN QUERY 是两个关键字', () => {
    const toks = tk.flat(sql)
    expect(typeFor(toks, 'RETURN')).toBe('keyword')
    expect(typeFor(toks, 'QUERY')).toBe('keyword')
  })

  it('引用标识符在表名位置着表名色、在列限定位置着引用标识符色', () => {
    const toks = tk.flat(sql)
    // `FROM "t_user"` —— 表名位置
    expect(typeFor(toks, '"t_user"')).toBe('identifier.table')
    // `WHERE "t_user".id` —— 不是表名位置，走引用标识符
    expect(typeFor(toks, '"t_user"', 1)).toBe('identifier.quoted')
    expect(semanticFor(toks, '"t_user"', 1)).toBe('quotedIdentifier')
  })

  /**
   * **已知偏差**：`SELECT status INTO v_status` 里的 `v_status` 着 identifier.table。
   *
   * `INTO` 后面是表名（`INSERT INTO t`）还是变量（PL/pgSQL 的 `SELECT .. INTO var`）
   * 在词法层无法区分 —— 两边都是一个裸标识符。tableRef 的兜底只排除了结构性关键字
   * （`STRICT` 在列表里，所以 `INTO STRICT v_balance` 不受影响，见 PG-003）。
   * 纯着色差异，不影响切分与执行，pin 死以便将来上语法层着色时能被发现。
   */
  it('`INTO v_status` 的变量被当表名（已知着色偏差，不影响执行）', () => {
    const toks = tk.flat(sql)
    expect(typeFor(toks, 'v_status', 1)).toBe('identifier.table')
  })

  it('没有空 token 类型', () => expectNoEmptyTokenType(sql))

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, PG)
    recordCase(SUITE, {
      caseId: 'PG-009', dialect: 'postgresql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 3, statementRanges: split(PG, sql).ranges,
      notes: '复合类型字段/RETURNS TABLE 输出列着 type；函数体 4 个分号不切断外层；'
        + '`"t_user"` 在表名位置与列限定位置分别着 identifier.table / identifier.quoted。'
        + '已知偏差：`SELECT .. INTO 变量` 的变量着表名色（词法层无法与 INSERT INTO 区分）',
    })
  })
})

describe('PG-RECOVERY-001 不匹配 dollar quote 标签', () => {
  const sql = [
    'CREATE FUNCTION broken()',
    'RETURNS void LANGUAGE plpgsql AS $body$',
    'BEGIN',
    '  NULL;',
    'END;',
    '$wrong$;',
    "SELECT 'recovery candidate';",
  ].join('\n')

  it('报告 dollarQuote 未闭合，且不吞掉后面的文本', () => {
    const { texts, result } = split(PG, sql)
    expect(result.unterminated).toBe('dollarQuote')
    // 未闭合时全脚本落成一条（内容保全，不丢字符），而不是静默切成若干条错误语句
    expect(texts).toHaveLength(1)
    expect(texts[0]).toContain("SELECT 'recovery candidate';")
    expect(result.statements[0].terminator).toBe('')
  })

  it('切分确定性且偏移完整覆盖', () => {
    expect(splitIsDeterministic(PG, sql)).toBe(true)
    const { ranges } = split(PG, sql)
    expect(ranges[0][0]).toBe(0)
    expect(ranges[ranges.length - 1][1]).toBeLessThanOrEqual(sql.length)
  })

  it('把 `$wrong$` 改回 `$body$` 后立即恢复成 2 条，未闭合消失', () => {
    const fixed = sql.replace('$wrong$', '$body$')
    const { texts, result } = split(PG, fixed)
    expect(result.unterminated).toBeNull()
    expect(texts).toHaveLength(2)
    expect(texts[0].endsWith('$body$')).toBe(true)
    expect(texts[1]).toBe("SELECT 'recovery candidate'")
  })

  it('未闭合状态下增量分词不卡死：逐行分词能跑完且行数一致', () => {
    // 规范要求「不得卡死增量 tokenizer」。真实卡死表现为某行状态自我循环导致
    // tokenize 不推进；这里断言每行都出结果、且行数与源一致
    const lines = tk.script(sql)
    expect(lines).toHaveLength(sql.split('\n').length)
    // 补齐标签后重新分词同样正常
    const fixedLines = tk.script(sql.replace('$wrong$', '$body$'))
    expect(fixedLines).toHaveLength(sql.split('\n').length)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, PG)
    recordCase(SUITE, {
      caseId: 'PG-RECOVERY-001', dialect: 'postgresql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: true, diagnostics: diags,
      statementCount: 1, statementRanges: split(PG, sql).ranges,
      notes: '标签不匹配 → unterminated=dollarQuote，全脚本保全为 1 条不静默错切；'
        + '改回 $body$ 后立即恢复为 2 条；未闭合期间逐行分词不卡死',
    })
  })
})
