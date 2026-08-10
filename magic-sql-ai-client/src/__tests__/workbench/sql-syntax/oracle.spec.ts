/**
 * 测试集 D：Oracle / PL/SQL
 * 对应 `docs/多数据库特殊SQL边界与异常回归测试用例.md` §五（ORACLE-001..009 + RECOVERY-001）。
 *
 * ## 三条贯穿全 suite 的口径
 *
 * **① 高亮是全方言并集，切分严格按方言家族。** 见 `sqlTokenizer.ts` 头部与
 * `sqlScriptSplitter.ts`：高亮器只注册一次、不随连接方言重新分词，所以本文件里凡是
 * "高亮少认/多认"的偏差都不是漏测，是显式记录的已知偏差；而**切分**（决定哪段 SQL 会被
 * 真正发去执行）是按 `oracleFamily` 隔离的，不取并集（规范 §十三.1）。
 *
 * **② 不一致的危险方向只有一个。** "高亮说是注释、切分器却把它当代码执行"会让用户看着
 * 灰色的一行被执行；反过来"切分器当注释、高亮当代码"只是颜色不好看。所以本文件对
 * 前者一律断言修好，对后者只记录。
 *
 * **③ L4 语法诊断在 Oracle 上必然是 `unsupported`。** dt-sql-parser 不带 Oracle grammar
 * （见 `sqlValidator.ts:32` 的 `SqlDialect` 只有 mysql/postgresql）。规范要求把
 * "方言不支持"与"SQL 合法"区分开，所以每个 CASE 的 `syntaxValidationPassed` 记 null
 * 并写明理由，**不记 true**——把没跑过的校验记成通过是规范明令禁止的那类假绿。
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
  semanticOf,
  semanticsIn,
  split,
  splitIsDeterministic,
  typeFor,
  type Tokenizer,
} from './harness'

const SUITE = 'oracle'
const ORA = 'ORACLE'
/** L4 在 Oracle 上统一的跳过理由，逐条 CASE 复用。 */
const NO_GRAMMAR = 'dt-sql-parser 不提供 Oracle grammar，L4 不介入（非通过）'

let tk: Tokenizer

beforeAll(async () => {
  tk = await getTokenizer()
}, 180_000)

afterAll(() => {
  flushCaseReports(SUITE)
})

/** 全局不变量：空 token 类型 = 掉进 Monarch 兜底分支，主题拿不到 scope。 */
function expectNoEmptyTokenType(sql: string): void {
  const bad = tk.flat(sql).filter(t => t.text.trim() !== '' && t.type === '')
  expect(bad).toEqual([])
}

/** 统计语句文本里的分号数量，用来断言"块内分号没被当分隔符切走"。 */
function semis(text: string): number {
  return (text.match(/;/g) ?? []).length
}

// ─── ORACLE-001：引用标识符和 q-string ─────────────────────────

describe('ORACLE-001 引用标识符与 q-string', () => {
  const SQL = [
    'CREATE TABLE "Order" ("select" NUMBER, "Mixed Case" VARCHAR2(100), "a""b" VARCHAR2(20));',
    'SELECT "select", "Mixed Case", "a""b" FROM "Order";',
    'SELECT',
    "  q'[text with ''quotes'', -- and /* markers */; /]' AS a,",
    '  q\'{JSON: {"name": "Oracle"}; }\' AS b,',
    "  q'(parentheses (inside) and ;)' AS c,",
    "  q'<angle <inside> and / >' AS d,",
    "  q'!custom delimiter ! with '' quote!' AS e,",
    "  N'中文字符' AS f",
    'FROM dual;',
  ].join('\n')

  it('切成 3 条，q-string 里的分号/斜杠不参与切分', () => {
    const r = split(ORA, SQL)
    expect(r.texts).toHaveLength(3)
    expect(r.result.unterminated).toBeNull()
    // 第 3 条内部有 3 个分号（两处 q-string 内 + JSON 那条），全部在字面量里，不切开
    expect(semis(r.texts[2])).toBe(3)
    expect(r.texts[2].startsWith('SELECT')).toBe(true)
    expect(r.texts[2].endsWith('FROM dual')).toBe(true)
  })

  it('双引号是引用标识符，`""` 双写不提前结束', () => {
    const toks = tk.flat(SQL)
    // FROM/表名位置的 `"Order"` 走 identifier.table，其余引用标识符走 identifier.quoted。
    // 两者都归一到 quotedIdentifier 之外的分类，所以这里直接断原始 token 名。
    expect(typeFor(toks, '"Order"', 0)).toBe('identifier.table')
    expect(semanticFor(toks, '"select"', 0)).toBe('quotedIdentifier')
    expect(semanticFor(toks, '"Mixed Case"', 0)).toBe('quotedIdentifier')
    // 关键：`"a""b"` 是**一个** token，内部双写没被当成闭引号
    expect(semanticFor(toks, '"a""b"', 0)).toBe('quotedIdentifier')
    expect(toks.filter(t => t.text === '"a""b"')).toHaveLength(2)
  })

  it('五种 q-string 定界形态各自整段是字符串', () => {
    const toks = tk.flat(SQL)
    for (const lit of [
      "q'[text with ''quotes'', -- and /* markers */; /]'",
      'q\'{JSON: {"name": "Oracle"}; }\'',
      "q'(parentheses (inside) and ;)'",
      "q'<angle <inside> and / >'",
      "q'!custom delimiter ! with '' quote!'",
      "N'中文字符'",
    ]) {
      const [from, to] = rangeOf(SQL, lit)
      expect(rangeIsAll(toks, from, to, 'string'), `${lit} 应整段是 string`).toBe(true)
    }
    // q-string 内的注释形态**不能**产出 comment token —— 那才是"高亮说是注释"的危险方向
    const [cFrom, cTo] = rangeOf(SQL, "q'[text with ''quotes'', -- and /* markers */; /]'")
    expect(semanticsIn(toks, cFrom, cTo)).toEqual(['string'])
    // 整脚本一个 comment token 都不该有
    expect(tk.flat(SQL).filter(t => t.type.startsWith('comment'))).toEqual([])
    // `q` 前缀不再被单独咬成 identifier（修复前是 `q|identifier` + 半行错色）
    expect(toks.filter(t => t.text === 'q')).toEqual([])
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, ORA)
    const r = split(ORA, SQL)
    recordCase(SUITE, {
      caseId: 'ORACLE-001',
      dialect: ORA,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '五种 q-string 定界形态（[] {} () <> 与自配对 !）各自整段 string；'
        + 'q-string 内的 `;` `/` `--` `/* */` 不改变词法与切分状态；'
        + '`"a""b"` 双写不提前结束。q 前缀已并入字符串 token（本轮修复）。',
    })
  })
})

// ─── ORACLE-002：匿名 PL/SQL 块与独立 `/` ──────────────────────

describe('ORACLE-002 匿名块与独立斜杠', () => {
  const SQL = [
    'DECLARE',
    "  v_text VARCHAR2(100) := 'semicolon; slash / -- text';",
    '  v_count PLS_INTEGER := 0;',
    'BEGIN',
    '  SELECT COUNT(*) INTO v_count FROM user_tables;',
    "  DBMS_OUTPUT.PUT_LINE(v_text || ': ' || v_count);",
    'EXCEPTION',
    '  WHEN NO_DATA_FOUND THEN NULL;',
    '  WHEN OTHERS THEN RAISE;',
    'END;',
    '/',
    "SELECT 'after block' FROM dual;",
  ].join('\n')

  it('块内 8 个分号一个都不切，`/` 收尾，块后 SQL 独立成条', () => {
    const r = split(ORA, SQL)
    expect(r.texts).toHaveLength(2)
    expect(r.result.unterminated).toBeNull()
    expect(semis(r.texts[0])).toBe(8)
    expect(r.texts[0].startsWith('DECLARE')).toBe(true)
    expect(r.texts[0].endsWith('END;')).toBe(true)
    // 独立行 `/` 是块的终止符，不进语句正文
    expect(r.statements[0].terminator).toBe('/')
    expect(r.texts[0]).not.toContain('\n/')
    expect(r.texts[1]).toBe("SELECT 'after block' FROM dual")
  })

  it('字符串里的 `;` `/` `--` 不改变状态', () => {
    const toks = tk.flat(SQL)
    const [from, to] = rangeOf(SQL, "'semicolon; slash / -- text'")
    expect(rangeIsAll(toks, from, to, 'string')).toBe(true)
    // 后续 DECLARE 段仍在正常词法里（没被字符串吞掉）
    expect(semanticFor(toks, 'BEGIN', 0)).toBe('keyword')
    expect(semanticFor(toks, 'EXCEPTION', 0)).toBe('keyword')
  })

  it('`/` 的着色是 operator（已知偏差：不区分"块终止符"与除号）', () => {
    // 高亮层没有语句级上下文，无法知道这一行的 `/` 是终止符；切分层知道（上一条断言已验证）。
    // 偏差方向安全：颜色少了一种语义，但**执行内容**由切分层决定，已正确。
    const toks = tk.flat(SQL)
    expect(semanticFor(toks, '/', 0)).toBe('operator')
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, ORA)
    const r = split(ORA, SQL)
    recordCase(SUITE, {
      caseId: 'ORACLE-002',
      dialect: ORA,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '匿名块内 8 个分号不切分，独立行 `/` 作为 terminator 结束块，'
        + '块后 SELECT 独立成条。已知偏差：高亮层把终止符 `/` 着成 operator（无语句级上下文）。',
    })
  })
})

// ─── ORACLE-003：斜杠除法 / 字符串 / 注释 vs 分隔符 ────────────

describe('ORACLE-003 斜杠的四种身份', () => {
  const SQL = [
    'SELECT 10 / 2 AS quotient FROM dual;',
    "SELECT '/ not a separator' AS slash_text FROM dual;",
    '-- / inside comment',
    '/*',
    '/',
    '*/',
    'BEGIN',
    '  NULL;',
    'END;',
    '/',
    'SELECT 20 / 4 FROM dual;',
  ].join('\n')

  it('只有独占有效行的 `/` 是分隔符：切成 4 条', () => {
    const r = split(ORA, SQL)
    expect(r.texts).toHaveLength(4)
    expect(r.result.unterminated).toBeNull()
    expect(r.texts[0]).toBe('SELECT 10 / 2 AS quotient FROM dual')
    expect(r.texts[1]).toBe("SELECT '/ not a separator' AS slash_text FROM dual")
    // 第 3 条 = 前导注释 + 完整 PL/SQL 块。注释里的 `/` 和块注释体内独占行的 `/` 都不分隔。
    expect(r.texts[2]).toContain('-- / inside comment')
    expect(r.texts[2]).toContain('BEGIN')
    expect(r.texts[2].endsWith('END;')).toBe(true)
    expect(semis(r.texts[2])).toBe(2)
    expect(r.statements[2].terminator).toBe('/')
    expect(r.texts[3]).toBe('SELECT 20 / 4 FROM dual')
  })

  it('前导注释不得让 PL/SQL 块探测失效（本轮修复的真实缺陷）', () => {
    // 修复前：注释的第一个字符 `-` 把语句标记为"已开始"，等真正的 BEGIN 出现时块探测
    // 已经错过（只在语句首字符处做），块内 `NULL;` 的分号照切 —— 一个 PL/SQL 块被劈成
    // `... BEGIN NULL` + `END` 两条，两条都不是合法 SQL。
    const r = split(ORA, SQL)
    expect(r.texts.some(t => t.trim() === 'END')).toBe(false)
    expect(r.texts.filter(t => t.includes('BEGIN'))).toHaveLength(1)
  })

  it('三种非分隔符 `/` 的着色分别是 operator / string / comment', () => {
    const toks = tk.flat(SQL)
    // 除法
    const [d1, d2] = rangeOf(SQL, '10 / 2')
    expect(semanticsIn(toks, d1, d2).sort()).toEqual(['number', 'operator'])
    // 字符串里
    const [s1, s2] = rangeOf(SQL, "'/ not a separator'")
    expect(rangeIsAll(toks, s1, s2, 'string')).toBe(true)
    // 行注释里
    const [c1, c2] = rangeOf(SQL, '-- / inside comment')
    expect(rangeIsAll(toks, c1, c2, 'comment')).toBe(true)
    // 块注释体内独占行的 `/`
    const [b1, b2] = rangeOf(SQL, '/*\n/\n*/')
    expect(rangeIsAll(toks, b1, b2, 'comment')).toBe(true)
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, ORA)
    const r = split(ORA, SQL)
    recordCase(SUITE, {
      caseId: 'ORACLE-003',
      dialect: ORA,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '`/` 的四种身份全部区分：除法 operator、字符串内容、行/块注释内容、'
        + '独占有效行的块终止符。修复了"前导注释使 PL/SQL 块探测失效导致块被劈开"的缺陷。',
    })
  })
})

// ─── ORACLE-004：存储过程、%TYPE、异常与命名 END ───────────────

describe('ORACLE-004 存储过程与 %TYPE', () => {
  const SQL = [
    'CREATE OR REPLACE PROCEDURE transfer_money(',
    '  p_from IN account.id%TYPE,',
    '  p_to IN account.id%TYPE,',
    '  p_amount IN NUMBER',
    ') AS',
    '  v_balance account.balance%TYPE;',
    'BEGIN',
    '  SELECT balance INTO v_balance FROM account WHERE id = p_from FOR UPDATE;',
    '  IF v_balance < p_amount THEN',
    "    RAISE_APPLICATION_ERROR(-20001, 'insufficient; balance / not separator');",
    '  END IF;',
    '  UPDATE account SET balance = balance - p_amount WHERE id = p_from;',
    '  UPDATE account SET balance = balance + p_amount WHERE id = p_to;',
    'EXCEPTION',
    '  WHEN OTHERS THEN RAISE;',
    'END transfer_money;',
    '/',
  ].join('\n')

  it('整个过程是一条语句，9 个内部分号不切分', () => {
    const r = split(ORA, SQL)
    expect(r.texts).toHaveLength(1)
    expect(r.result.unterminated).toBeNull()
    expect(semis(r.texts[0])).toBe(9)
    expect(r.texts[0].endsWith('END transfer_money;')).toBe(true)
    expect(r.statements[0].terminator).toBe('/')
  })

  it('字符串里的 `;` 与 `/` 不参与切分也不改变着色', () => {
    const toks = tk.flat(SQL)
    const [from, to] = rangeOf(SQL, "'insufficient; balance / not separator'")
    expect(rangeIsAll(toks, from, to, 'string')).toBe(true)
  })

  it('`%TYPE` 的 `%` 是 operator，命名 END 后的过程名是 identifier', () => {
    const toks = tk.flat(SQL)
    const [from, to] = rangeOf(SQL, 'account.id%TYPE')
    // 已知偏差：`TYPE` 落在 identifier（自带关键字表里没有），`%` 是 operator。
    // 关注点是**边界正确**——`%TYPE` 没有被吞进相邻 token，也没有产生空类型。
    expect(semanticsIn(toks, from, to).sort()).toEqual(['delimiter', 'identifier', 'operator'])
    expect(typeFor(toks, '%', 0)).toBe('operator.symbol')
    // END 后跟过程名（命名 END），两者都要被认出来
    expect(typeFor(toks, 'END', 0)).toBe('keyword.block')
    expect(semanticFor(toks, 'transfer_money', 1)).toBe('identifier')
  })

  it('异常块关键字被识别', () => {
    const toks = tk.flat(SQL)
    expect(semanticFor(toks, 'EXCEPTION', 0)).toBe('keyword')
    expect(semanticFor(toks, 'WHEN', 0)).toBe('keyword')
    expect(semanticFor(toks, 'RAISE', 0)).toBe('keyword')
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, ORA)
    const r = split(ORA, SQL)
    recordCase(SUITE, {
      caseId: 'ORACLE-004',
      dialect: ORA,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '过程体 9 个分号 + `END IF;` + 命名 `END transfer_money;` 均不切分，'
        + '仅末尾独占 `/` 终止。已知偏差：`%TYPE` 的 TYPE 着色为 identifier（自带关键字表缺失）。',
    })
  })
})

// ─── ORACLE-005：函数、包规范与包体 ────────────────────────────

describe('ORACLE-005 函数与包规范/包体', () => {
  const SQL = [
    'CREATE OR REPLACE FUNCTION f_tax(p_amount NUMBER, p_rate NUMBER)',
    'RETURN NUMBER DETERMINISTIC RESULT_CACHE IS',
    'BEGIN',
    '  RETURN ROUND(p_amount * p_rate, 2);',
    'END f_tax;',
    '/',
    '',
    'CREATE OR REPLACE PACKAGE account_api AS',
    '  PROCEDURE transfer_money(p_from NUMBER, p_to NUMBER, p_amount NUMBER);',
    '  FUNCTION current_balance(p_id NUMBER) RETURN NUMBER;',
    'END account_api;',
    '/',
    '',
    'CREATE OR REPLACE PACKAGE BODY account_api AS',
    '  PROCEDURE transfer_money(p_from NUMBER, p_to NUMBER, p_amount NUMBER) IS',
    '  BEGIN',
    '    UPDATE account SET balance = balance - p_amount WHERE id = p_from;',
    '    UPDATE account SET balance = balance + p_amount WHERE id = p_to;',
    '  END transfer_money;',
    '',
    '  FUNCTION current_balance(p_id NUMBER) RETURN NUMBER IS',
    '    v_balance NUMBER;',
    '  BEGIN',
    '    SELECT balance INTO v_balance FROM account WHERE id = p_id;',
    '    RETURN v_balance;',
    '  END current_balance;',
    'END account_api;',
    '/',
  ].join('\n')

  it('三个对象各成一条，包规范/包体内部分号不结束外层 CREATE', () => {
    const r = split(ORA, SQL)
    expect(r.texts).toHaveLength(3)
    expect(r.result.unterminated).toBeNull()
    // 函数体 2 个分号；包规范 3 个（两条声明 + 命名 END）；包体 8 个
    expect(semis(r.texts[0])).toBe(2)
    expect(semis(r.texts[1])).toBe(3)
    expect(semis(r.texts[2])).toBe(8)
    expect(r.texts[0].endsWith('END f_tax;')).toBe(true)
    expect(r.texts[1].endsWith('END account_api;')).toBe(true)
    expect(r.texts[2].endsWith('END account_api;')).toBe(true)
    for (const s of r.statements) expect(s.terminator).toBe('/')
  })

  it('包体里嵌套的过程/函数 END 层级不提前结束外层', () => {
    const r = split(ORA, SQL)
    const body = r.texts[2]
    // 三个 END 全在同一条里：内层两个具名 END + 外层 END account_api
    expect(body.match(/\bEND\b/g)).toHaveLength(3)
    expect(body).toContain('END transfer_money;')
    expect(body).toContain('END current_balance;')
  })

  it('PACKAGE / BODY 着色为 identifier（已知偏差，纯颜色）', () => {
    const toks = tk.flat(SQL)
    // 自带 sql.js 关键字表没有 PACKAGE / BODY / DETERMINISTIC / RESULT_CACHE。
    // 记录而不修：补关键字要动并集清单，会让别的方言把这些词也当关键字着色，
    // 收益（四个词的颜色）小于代价（并集污染）。执行语义完全不受影响。
    expect(semanticFor(toks, 'PACKAGE', 0)).toBe('identifier')
    expect(semanticFor(toks, 'BODY', 0)).toBe('identifier')
    expect(semanticFor(toks, 'DETERMINISTIC', 0)).toBe('identifier')
    // 对比：FUNCTION / PROCEDURE / RETURN 是关键字
    expect(semanticFor(toks, 'FUNCTION', 0)).toBe('keyword')
    expect(semanticFor(toks, 'PROCEDURE', 0)).toBe('keyword')
    expect(semanticFor(toks, 'RETURN', 0)).toBe('keyword')
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, ORA)
    const r = split(ORA, SQL)
    recordCase(SUITE, {
      caseId: 'ORACLE-005',
      dialect: ORA,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '函数/包规范/包体各一条（2/3/8 个内部分号均不切分），包体内嵌套过程与函数的 '
        + '3 个 END 保持在同一条。已知偏差：PACKAGE / BODY / DETERMINISTIC 着色为 identifier。',
    })
  })
})

// ─── ORACLE-006：行级触发器与复合触发器 ────────────────────────

describe('ORACLE-006 触发器与关联变量', () => {
  const SQL = [
    'CREATE OR REPLACE TRIGGER trg_account_audit',
    'BEFORE UPDATE OF balance ON account',
    'FOR EACH ROW',
    'WHEN (NEW.id IS NOT NULL)',
    'BEGIN',
    '  INSERT INTO account_audit(account_id, old_balance, new_balance)',
    '  VALUES (:OLD.id, :OLD.balance, :NEW.balance);',
    'END;',
    '/',
    '',
    'CREATE OR REPLACE TRIGGER trg_compound',
    'FOR INSERT OR UPDATE ON account',
    'COMPOUND TRIGGER',
    '  g_count PLS_INTEGER := 0;',
    '  BEFORE STATEMENT IS',
    '  BEGIN g_count := 0; END BEFORE STATEMENT;',
    '  AFTER EACH ROW IS',
    '  BEGIN g_count := g_count + 1; END AFTER EACH ROW;',
    '  AFTER STATEMENT IS',
    "  BEGIN DBMS_OUTPUT.PUT_LINE('rows=' || g_count); END AFTER STATEMENT;",
    'END trg_compound;',
    '/',
  ].join('\n')

  it('两个触发器各一条；复合触发器多个 timing section 不提前结束', () => {
    const r = split(ORA, SQL)
    expect(r.texts).toHaveLength(2)
    expect(r.result.unterminated).toBeNull()
    expect(semis(r.texts[0])).toBe(2)
    // 复合触发器 8 个分号：声明 1 + 三个 section 各 2 + 收尾命名 END 1
    expect(semis(r.texts[1])).toBe(8)
    expect(r.texts[1].endsWith('END trg_compound;')).toBe(true)
    // 三个 timing section 全在同一条里
    for (const marker of ['BEFORE STATEMENT', 'AFTER EACH ROW', 'AFTER STATEMENT']) {
      expect(r.texts[1]).toContain(marker)
    }
  })

  it('`:OLD` / `:NEW` 关联变量：`:` 是 delimiter，名字是 identifier', () => {
    const toks = tk.flat(SQL)
    const [from, to] = rangeOf(SQL, ':OLD.id')
    expect(semanticsIn(toks, from, to).sort()).toEqual(['delimiter', 'identifier'])
    expect(typeFor(toks, ':', 0)).toBe('delimiter')
    // 三处关联变量都被切出来（不是被吞进相邻 token）
    expect(toks.filter(t => t.text === 'OLD')).toHaveLength(2)
    expect(toks.filter(t => t.text === 'NEW')).toHaveLength(2)
  })

  it('`:=` 赋值不被拆成 `:` + `=`', () => {
    const toks = tk.flat(SQL)
    expect(typeFor(toks, ':=', 0)).toBe('operator.symbol')
    // `g_count := 0` 里没有裸 `:` 参与
    const [from, to] = rangeOf(SQL, 'g_count := 0;')
    expect(toks.filter(t => t.start >= from && t.end <= to && t.text === ':')).toEqual([])
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, ORA)
    const r = split(ORA, SQL)
    recordCase(SUITE, {
      caseId: 'ORACLE-006',
      dialect: ORA,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '行级触发器 2 个分号、复合触发器 8 个分号均不切分；三个 timing section 保持在'
        + '同一条内；`:OLD`/`:NEW` 关联变量与 `:=` 赋值符边界正确（`:=` 不被拆开）。',
    })
  })
})

// ─── ORACLE-007：标签、范围、动态 SQL 与绑定变量 ────────────────

describe('ORACLE-007 标签/范围/动态 SQL', () => {
  const SQL = [
    'DECLARE',
    '  v_total NUMBER := 0;',
    '  v_sql VARCHAR2(4000);',
    '  v_id NUMBER := :bind_id;',
    'BEGIN',
    '  <<outer_loop>>',
    '  FOR i IN 1..10 LOOP',
    '    CONTINUE outer_loop WHEN MOD(i, 2) = 0;',
    '    v_total := v_total + i;',
    '    EXIT outer_loop WHEN v_total > 20;',
    '  END LOOP outer_loop;',
    '',
    "  v_sql := q'[",
    '    UPDATE "Order" SET "select" = :value',
    "    WHERE id = :id AND note = '-- not a comment'",
    "  ]';",
    '  EXECUTE IMMEDIATE v_sql USING 10, v_id;',
    'END;',
    '/',
  ].join('\n')

  it('整块一条语句，内部分号（含 q-string 里的）都不切分', () => {
    const r = split(ORA, SQL)
    expect(r.texts).toHaveLength(1)
    expect(r.result.unterminated).toBeNull()
    expect(semis(r.texts[0])).toBe(10)
    expect(r.statements[0].terminator).toBe('/')
  })

  it('跨行 q-string 整体是字符串：内部 `--` 与引用标识符不改变状态', () => {
    const toks = tk.flat(SQL)
    const from = SQL.indexOf("q'[")
    const to = SQL.indexOf("]'", from) + 2
    expect(rangeIsAll(toks, from, to, 'string')).toBe(true)
    // q-string 之后必须回到正常着色（状态确实退了出来）
    expect(semanticFor(toks, 'EXECUTE', 0)).toBe('keyword')
    // 整脚本无 comment token —— q-string 里的 `-- not a comment` 没被当注释
    expect(toks.filter(t => semanticOf(t.type) === 'comment')).toEqual([])
  })

  it('`<<outer_loop>>` 标签成对识别，标签名不被吞进相邻 token', () => {
    const toks = tk.flat(SQL)
    // 已知偏差：Monarch 自带表没有 label 语义，`<<`/`>>` 落在 operator.symbol。
    // 关注点是边界——标签名 4 次出现都独立成 token。
    expect(typeFor(toks, '<<', 0)).toBe('operator.symbol')
    expect(typeFor(toks, '>>', 0)).toBe('operator.symbol')
    expect(toks.filter(t => t.text === 'outer_loop')).toHaveLength(4)
  })

  it('`1..10` 范围是单个 number token，不是 `1.` + `.10`', () => {
    const toks = tk.flat(SQL)
    const [from, to] = rangeOf(SQL, '1..10')
    const inside = toks.filter(t => t.start >= from && t.end <= to && t.text.trim() !== '')
    expect(inside.map(t => t.text)).toEqual(['1..10'])
    expect(rangeIsAll(toks, from, to, 'number')).toBe(true)
  })

  it('绑定变量 `:bind_id` 被识别为 `:` + 名字', () => {
    const toks = tk.flat(SQL)
    const [from, to] = rangeOf(SQL, ':bind_id')
    expect(semanticsIn(toks, from, to)).toEqual(['delimiter', 'identifier'])
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, ORA)
    const r = split(ORA, SQL)
    recordCase(SUITE, {
      caseId: 'ORACLE-007',
      dialect: ORA,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '跨行 q-string 内的 `--`、引用标识符与分号都不改变外层状态；`1..10` 为单个 '
        + 'number token；`<<label>>` 成对识别（已知偏差：着色为 operator.symbol，无 label 语义）。',
    })
  })
})

// ─── ORACLE-008：SQL*Plus 命令、层次查询与旧式外连接 ────────────

describe('ORACLE-008 SQL*Plus 命令与 Oracle 专属结构', () => {
  const SQL = [
    'DEFINE table_name = account',
    'VARIABLE result NUMBER',
    'SELECT COUNT(*) INTO :result FROM &table_name;',
    'PRINT result',
    '',
    'SELECT LEVEL, employee_id, manager_id',
    'FROM employee',
    'START WITH manager_id IS NULL',
    'CONNECT BY PRIOR employee_id = manager_id',
    'ORDER SIBLINGS BY employee_id;',
    '',
    'SELECT a.id, b.value FROM a, b WHERE a.id = b.id(+);',
  ].join('\n')

  it('三条客户端命令单独识别，不与相邻 SQL 粘连', () => {
    const r = split(ORA, SQL)
    const client = r.result.clientRegions.filter(x => x.kind === 'sqlplusCommand')
    expect(client.map(x => x.text)).toEqual([
      'DEFINE table_name = account',
      'VARIABLE result NUMBER',
      'PRINT result',
    ])
    // 只剩三条真 SQL。`PRINT result` 没有分号，不识别就会和下一条 SELECT 粘成一条 ——
    // 这条断言是那个粘连回归的守门人。
    expect(r.texts).toHaveLength(3)
    expect(r.texts[0].startsWith('SELECT COUNT(*)')).toBe(true)
    expect(r.texts[1].startsWith('SELECT LEVEL')).toBe(true)
    expect(r.texts[2].startsWith('SELECT a.id')).toBe(true)
    expect(r.texts[1]).not.toContain('PRINT')
  })

  it('替换变量 `&table_name` 只报告不展开，且归属到正确语句', () => {
    const r = split(ORA, SQL)
    expect(r.result.substitutions).toHaveLength(1)
    const sub = r.result.substitutions[0]
    expect(sub.text).toBe('&table_name')
    expect(sub.name).toBe('table_name')
    expect(sub.statementIndex).toBe(0)
    // 语句正文保持原样：展开是客户端行为，切分器不越界
    expect(r.texts[0]).toContain('&table_name')
    expect(SQL.slice(sub.start, sub.end)).toBe('&table_name')
  })

  it('层次查询关键字保持 Oracle 语义', () => {
    const toks = tk.flat(SQL)
    for (const kw of ['CONNECT', 'BY', 'PRIOR', 'START', 'WITH', 'LEVEL', 'ORDER', 'SIBLINGS']) {
      expect(semanticFor(toks, kw, 0)).toBe('keyword')
    }
  })

  it('旧式外连接 `(+)` 的括号与 `+` 分别成 token', () => {
    const toks = tk.flat(SQL)
    const [from, to] = rangeOf(SQL, '(+)')
    const inside = toks.filter(t => t.start >= from && t.end <= to && t.text.trim() !== '')
    expect(inside.map(t => t.text)).toEqual(['(', '+', ')'])
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, ORA)
    const r = split(ORA, SQL)
    recordCase(SUITE, {
      caseId: 'ORACLE-008',
      dialect: ORA,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: 'DEFINE / VARIABLE / PRINT 三行归入 clientRegions（本轮新增能力：此前 `PRINT result` '
        + '因无分号会与下一条 SELECT 粘连）；`&table_name` 记入 substitutions 但不展开；'
        + 'CONNECT BY / ORDER SIBLINGS BY / `(+)` 结构完整。',
    })
  })
})

// ─── ORACLE-009：DUAL、序列与 Oracle MERGE ─────────────────────

describe('ORACLE-009 DUAL/序列/MERGE', () => {
  const SQL = [
    "SELECT SYSDATE, TO_CHAR(SYSDATE, 'YYYY-MM-DD') FROM dual;",
    '',
    'CREATE SEQUENCE seq_user_id',
    '  START WITH 1',
    '  INCREMENT BY 1',
    '  NOCYCLE;',
    '',
    'SELECT seq_user_id.NEXTVAL FROM dual;',
    '',
    'MERGE INTO t_goods g',
    'USING t_temp t',
    'ON (g.id = t.id)',
    'WHEN MATCHED THEN',
    '  UPDATE SET g.name = t.name',
    'WHEN NOT MATCHED THEN',
    '  INSERT (id, name) VALUES (t.id, t.name);',
  ].join('\n')

  it('四条语句；MERGE 多分支保持一条完整语句', () => {
    const r = split(ORA, SQL)
    expect(r.texts).toHaveLength(4)
    expect(r.result.unterminated).toBeNull()
    const merge = r.texts[3]
    expect(merge.startsWith('MERGE INTO')).toBe(true)
    expect(merge).toContain('WHEN MATCHED THEN')
    expect(merge).toContain('WHEN NOT MATCHED THEN')
    expect(merge).toContain('INSERT (id, name)')
  })

  it('普通 SQL 由 `;` 终止，不产生 `/`，也没有客户端命令误判', () => {
    const r = split(ORA, SQL)
    // 若这里出现 `/`，SQL*Plus 语义下会重复执行 buffer。
    for (const s of r.statements) expect(s.terminator).toBe(';')
    // `START WITH 1` 是序列子句：SQL*Plus 白名单刻意不收 START，正是为了不误吞它
    expect(r.result.clientRegions).toEqual([])
    expect(r.texts[1]).toContain('START WITH 1')
  })

  it('Oracle 内置函数与序列伪列被识别', () => {
    const toks = tk.flat(SQL)
    expect(semanticFor(toks, 'SYSDATE', 0)).toBe('function')
    expect(semanticFor(toks, 'TO_CHAR', 0)).toBe('function')
    expect(semanticFor(toks, 'NEXTVAL', 0)).toBe('keyword')
    expect(semanticFor(toks, 'SEQUENCE', 0)).toBe('keyword')
    expect(semanticFor(toks, 'NOCYCLE', 0)).toBe('keyword')
    // 已知偏差（纯颜色，不影响切分与执行）：INCREMENT→identifier、MATCHED→operator
    expect(semanticFor(toks, 'INCREMENT', 0)).toBe('identifier')
    expect(semanticFor(toks, 'MATCHED', 0)).toBe('operator')
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, ORA)
    const r = split(ORA, SQL)
    recordCase(SUITE, {
      caseId: 'ORACLE-009',
      dialect: ORA,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: 'MERGE 的 WHEN MATCHED / WHEN NOT MATCHED 双分支保持一条；四条普通 SQL 全部以 `;` '
        + '终止、不产生 `/`；序列的 `START WITH` 未被 SQL*Plus 白名单误吞。'
        + '已知偏差：INCREMENT→identifier、MATCHED→operator。',
    })
  })
})

// ─── ORACLE-RECOVERY-001：缺失 END IF 后由 `/` 恢复 ──────────────

describe('ORACLE-RECOVERY-001 缺失 END IF 的恢复', () => {
  const SQL = [
    'BEGIN',
    '  IF 1 = 1 THEN',
    "    DBMS_OUTPUT.PUT_LINE('broken');",
    'END;',
    '/',
    "SELECT 'must recover' FROM dual;",
  ].join('\n')

  it('结构错误不影响切分边界：`/` 之后的 SELECT 独立成条', () => {
    const r = split(ORA, SQL)
    expect(r.texts).toHaveLength(2)
    expect(r.result.unterminated).toBeNull()
    expect(r.texts[0].startsWith('BEGIN')).toBe(true)
    expect(semis(r.texts[0])).toBe(2)
    expect(r.statements[0].terminator).toBe('/')
    expect(r.texts[1]).toBe("SELECT 'must recover' FROM dual")
    expect(r.statements[1].terminator).toBe(';')
  })

  it('缺失的 `END IF` 不被自动补全（规范 §九：不得先修复再测试）', () => {
    const r = split(ORA, SQL)
    // 切分器只切不改：原文缺 `END IF`，产出必须照样缺，真正的报错留给数据库。
    expect(r.texts.join('\n')).not.toContain('END IF')
  })

  it('增量 tokenizer 不卡死：逐行着色全部完成且无空类型', () => {
    const lines = SQL.split('\n')
    const perLine = tk.script(SQL)
    expect(perLine).toHaveLength(lines.length)
    expectNoEmptyTokenType(SQL)
    // 恢复后的最后一行重新拿到正常着色（不是残留在字符串/注释状态里）
    const toks = tk.flat(SQL)
    const [from, to] = rangeOf(SQL, "'must recover'")
    expect(rangeIsAll(toks, from, to, 'string')).toBe(true)
    expect(semanticFor(toks, 'SELECT', 0)).toBe('keyword')
  })

  it('切分幂等', () => {
    expect(splitIsDeterministic(ORA, SQL)).toBe(true)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, ORA)
    const r = split(ORA, SQL)
    recordCase(SUITE, {
      caseId: 'ORACLE-RECOVERY-001',
      dialect: ORA,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: true,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '缺失 `END IF` 的块保持原样（未自动补全），独立 `/` 之后的 SELECT 重新获得'
        + '独立 statement 范围与正常着色，逐行 tokenize 无残留状态、无卡死。',
    })
  })
})
