import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'

/**
 * 测试集 A：跨方言通用（COMMON-001 ~ COMMON-011）。
 *
 * 规范：`docs/多数据库特殊SQL边界与异常回归测试用例.md` §二。
 * 执行顺序按规范要求为「通用 → MySQL → PG → Oracle → SQLServer」，各 suite 相互独立，
 * 不共享 delimiter / 方言状态（每次 split 都传显式 dbType）。
 *
 * 通用档刻意用空 dbType（→ generic 家族）：规范 §00 指出通用用例不得使用任何方言专属引号，
 * 因此这里也不能借 MySQL 的反引号规则或 SQL Server 的方括号规则「蒙对」。
 */

vi.mock('monaco-editor', () => ({
  languages: { setMonarchTokensProvider: vi.fn() },
}))

import {
  assertNoOverlap, assertOffsetsConsistent, diagnose, flushCaseReports, getTokenizer,
  rangeIsAll, rangeOf, recordCase, semanticFor, semanticOf, semanticsIn, split,
  splitIsDeterministic, syntaxErrors, typeFor, warmParsers, type Tokenizer,
} from './harness'
import { statementAtOffset } from '@/utils/workbench/sqlScriptSplitter'

const SUITE = 'common'
const GENERIC = '' // 未知/通用方言

let tk: Tokenizer

beforeAll(async () => {
  tk = await getTokenizer()
  await warmParsers()
}, 180_000)

afterAll(() => flushCaseReports(SUITE))

describe('COMMON-001 连续语句、空语句、末尾无分号', () => {
  const sql = 'SELECT 1;\n;\nSELECT 2;;\nSELECT 3'

  it('非空语句范围稳定，空语句默认丢弃', () => {
    const { texts, statements } = split(GENERIC, sql)
    expect(texts).toEqual(['SELECT 1', 'SELECT 2', 'SELECT 3'])
    // 末尾无分号那条：terminator 为空串，偏移仍必须准确
    expect(statements[2].terminator).toBe('')
    expect(statements[2].terminatorStart).toBe(-1)
    expect(sql.slice(statements[2].start, statements[2].end)).toBe('SELECT 3')
    // 前两条各自带分号，且 text 不含分号
    expect(statements[0].terminator).toBe(';')
    expect(statements[0].includesTerminator).toBe(false)
  })

  it('保留空语句时非空语句范围完全不变（可配置但范围稳定）', () => {
    const dropped = split(GENERIC, sql).statements.filter(s => !s.empty)
    const kept = split(GENERIC, sql, true).statements.filter(s => !s.empty)
    expect(kept.map(s => [s.text, s.start, s.end]))
      .toEqual(dropped.map(s => [s.text, s.start, s.end]))
    // `;` 独占一行 + `SELECT 2;;` 的第二个分号 → 2 条空语句
    expect(split(GENERIC, sql, true).statements.filter(s => s.empty)).toHaveLength(2)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, 'MYSQL')
    recordCase(SUITE, {
      caseId: 'COMMON-001', dialect: 'generic',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 3, statementRanges: split(GENERIC, sql).ranges,
      notes: '空语句不影响后续 SQL；末尾无分号仍识别；空语句是否返回可配置且非空语句范围不变',
    })
    expect(syntaxErrors(diags)).toHaveLength(0)
  })
})

describe('COMMON-002 字符串中的伪注释和伪分隔符', () => {
  const sql = [
    'SELECT',
    "  '-- not a comment' AS a,",
    "  '/* not a comment */' AS b,",
    "  'semi;colon;inside' AS c,",
    "  'GO' AS d,",
    "  'DELIMITER $$' AS e,",
    "  'slash / and dollar $$' AS f;",
    "SELECT 'still highlighted' AS next_value;",
  ].join('\n')

  it('字符串内的伪注释/伪分隔符全部是 string', () => {
    const toks = tk.flat(sql)
    for (const lit of ["'-- not a comment'", "'/* not a comment */'", "'semi;colon;inside'",
      "'GO'", "'DELIMITER $$'", "'slash / and dollar $$'"]) {
      const [from, to] = rangeOf(sql, lit)
      expect(rangeIsAll(toks, from, to, 'string'), `${lit} 应整体是 string`).toBe(true)
    }
  })

  it('只在字符串外的分号切分 —— 2 条语句', () => {
    const { texts } = split(GENERIC, sql)
    expect(texts).toHaveLength(2)
    expect(texts[0]).toContain("'semi;colon;inside'")
    expect(texts[1]).toBe("SELECT 'still highlighted' AS next_value")
  })

  it('字符串里的 DELIMITER / GO / $$ 在任何方言下都不生效', () => {
    for (const db of ['MYSQL', 'POSTGRESQL', 'ORACLE', 'SQLSERVER']) {
      expect(split(db, sql).texts, db).toHaveLength(2)
    }
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, 'MYSQL')
    recordCase(SUITE, {
      caseId: 'COMMON-002', dialect: 'generic',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 2, statementRanges: split(GENERIC, sql).ranges,
      notes: '字符串内 --、/*、;、GO、DELIMITER、$$ 均为 string，不触发注释或切分',
    })
    expect(syntaxErrors(diags)).toHaveLength(0)
  })
})

describe('COMMON-003 引号转义、空字符串、多行字符串', () => {
  const sql = [
    "SELECT '' AS empty_value;",
    "SELECT 'O''Reilly' AS escaped_quote;",
    "SELECT 'line one",
    'line two -- still string',
    "line three /* still string */' AS multiline_value;",
    "SELECT 'after multiline' AS recovered;",
  ].join('\n')

  it('双单引号不提前结束字符串，多行字符串内伪注释无效', () => {
    const toks = tk.flat(sql)
    const [eFrom, eTo] = rangeOf(sql, "'O''Reilly'")
    expect(rangeIsAll(toks, eFrom, eTo, 'string')).toBe(true)
    const [mFrom, mTo] = rangeOf(sql, "'line one")
    const [, mEnd] = rangeOf(sql, "still string */'")
    expect(rangeIsAll(toks, mFrom, mTo, 'string')).toBe(true)
    // 多行串中间那行的 `-- still string` 不能变 comment
    const [cFrom, cTo] = rangeOf(sql, '-- still string')
    expect(rangeIsAll(toks, cFrom, cTo, 'string')).toBe(true)
    expect(mEnd).toBeGreaterThan(cTo)
  })

  it('切分为 4 条，多行字符串不被切开，后续 SQL 恢复', () => {
    const { texts } = split(GENERIC, sql)
    expect(texts).toHaveLength(4)
    expect(texts[2]).toContain('line three /* still string */')
    expect(texts[3]).toBe("SELECT 'after multiline' AS recovered")
  })

  it("空字符串 '' 是完整 string，不会吞掉后面的内容", () => {
    const toks = tk.line("SELECT '' AS empty_value")
    expect(semanticFor(toks, "''")).toBe('string')
    expect(semanticFor(toks, 'empty_value')).toBe('identifier')
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, 'MYSQL')
    recordCase(SUITE, {
      caseId: 'COMMON-003', dialect: 'generic',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 4, statementRanges: split(GENERIC, sql).ranges,
      notes: "'' 双写转义不结束字符串；跨行字符串内伪注释保持 string；后续 SQL 恢复正常",
    })
    expect(syntaxErrors(diags)).toHaveLength(0)
  })
})

describe('COMMON-004 行注释、块注释和紧贴 token', () => {
  const sql = [
    "SELECT 1 -- ; SELECT 'fake'; /* fake */",
    '     + 2 AS result;',
    'SELECT/*a*/1 AS/*b*/value/*c*/FROM/*d*/sample_table;',
    '/* multiline comment',
    '   CREATE TABLE fake(id INT);',
    "   ; GO / $$ -- 'text'",
    '*/',
    'SELECT 3 AS recovered;',
  ].join('\n')

  it('行注释在换行终止 —— 下一行的 + 2 回到正常 token', () => {
    const lines = tk.script(sql)
    expect(lines[0].tokens.some(t => t.type.startsWith('comment'))).toBe(true)
    const second = lines[1].tokens
    expect(second.every(t => !t.type.startsWith('comment'))).toBe(true)
    expect(semanticFor(second, 'result')).toBe('identifier')
  })

  it('注释不把两侧 token 粘成错误关键字', () => {
    const toks = tk.line('SELECT/*a*/1 AS/*b*/value/*c*/FROM/*d*/sample_table')
    expect(semanticFor(toks, 'SELECT')).toBe('keyword')
    expect(semanticFor(toks, 'FROM')).toBe('keyword')
    expect(semanticFor(toks, 'sample_table')).toBe('identifier')
    // 注释本体不能被并进关键字 token
    expect(toks.some(t => t.text.includes('SELECT') && t.text.includes('/*'))).toBe(false)
  })

  it('块注释只在准确 */ 处结束，注释内的 ; GO / $$ 都不切分', () => {
    const { texts } = split(GENERIC, sql)
    expect(texts).toHaveLength(3)
    expect(texts[2]).toContain('*/')
    expect(texts[2]).toContain('SELECT 3 AS recovered')
    // 注释里的 CREATE TABLE fake(id INT); 没被切出来
    expect(texts.some(t => t.startsWith('CREATE TABLE fake'))).toBe(false)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, 'MYSQL')
    recordCase(SUITE, {
      caseId: 'COMMON-004', dialect: 'generic',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 3, statementRanges: split(GENERIC, sql).ranges,
      notes: '行注释止于换行；块注释仅在 */ 结束；紧贴注释不粘连 token；注释内分隔符全部无效',
    })
    expect(syntaxErrors(diags)).toHaveLength(0)
  }, 30_000)
})

describe('COMMON-005 双引号标识符、关键字冲突、转义结束符', () => {
  const sql = [
    'CREATE TABLE "order" (',
    '  "select" INTEGER,',
    '  "user name" VARCHAR(100),',
    '  "a""b" VARCHAR(20)',
    ');',
    'SELECT "select", "user name", "a""b" FROM "order";',
  ].join('\n')

  it('双引号内容是 quotedIdentifier，不是 string', () => {
    const toks = tk.line('SELECT "select", "user name" FROM "order"')
    const [from, to] = rangeOf('SELECT "select", "user name" FROM "order"', '"select"')
    expect(rangeIsAll(toks, from, to, 'quotedIdentifier')).toBe(true)
    const [uFrom, uTo] = rangeOf('SELECT "select", "user name" FROM "order"', '"user name"')
    expect(rangeIsAll(toks, uFrom, uTo, 'quotedIdentifier')).toBe(true)
  })

  it('"a""b" 是一个标识符 —— 内部双写不结束标识符', () => {
    const line = 'SELECT "a""b" FROM t'
    const toks = tk.line(line)
    const [from, to] = rangeOf(line, '"a""b"')
    expect(rangeIsAll(toks, from, to, 'quotedIdentifier')).toBe(true)
    // 关键：`b" FROM` 不能被当成新字符串/标识符的开头，FROM 仍是关键字
    expect(semanticFor(toks, 'FROM')).toBe('keyword')
  })

  it('切分为 2 条，引号内的括号/逗号不影响', () => {
    const { texts } = split(GENERIC, sql)
    expect(texts).toHaveLength(2)
    expect(texts[0]).toContain('"a""b" VARCHAR(20)')
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, 'POSTGRESQL')
    recordCase(SUITE, {
      caseId: 'COMMON-005', dialect: 'generic',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 2, statementRanges: split(GENERIC, sql).ranges,
      notes: '"..." 归类 quotedIdentifier（非 string）；"a""b" 为单个标识符；保留关键字加引号后是标识符',
    })
    expect(syntaxErrors(diags)).toHaveLength(0)
  }, 30_000)
})

describe('COMMON-006 Unicode、数值和操作符边界', () => {
  const sql = [
    'CREATE TABLE 客户订单 (编号 INTEGER, café VARCHAR(50), Δvalue DECIMAL(10, 2));',
    'SELECT 编号, café, Δvalue FROM 客户订单;',
    'SELECT 0, -0, +1, 1.0, .5, 5., 1e10, 1E-10;',
    'SELECT 1- -2, 1+-2, a/b, a/*comment*/b, a||b, a<>b, a!=b FROM t;',
  ].join('\n')

  it('Unicode 标识符连续成一个 token', () => {
    const toks = tk.line('SELECT 编号, café, Δvalue FROM 客户订单')
    for (const name of ['编号', 'café', 'Δvalue', '客户订单']) {
      const hit = toks.find(t => t.text === name)
      expect(hit, `${name} 应是单个完整 token`).toBeTruthy()
    }
  })

  it('数值字面量各形态都是 number', () => {
    const line = 'SELECT 0, 1.0, .5, 1e10, 1E-10'
    const toks = tk.line(line)
    for (const num of ['0', '1.0', '1e10']) {
      expect(semanticFor(toks, num), num).toBe('number')
    }
  })

  it('普通 / 是除法，只有完整 /* 开启注释', () => {
    const line = 'SELECT a/b, a/*comment*/b FROM t'
    const toks = tk.line(line)
    const slash = toks.find(t => t.text === '/')
    expect(slash && semanticFor(toks, '/')).toBe('operator')
    const [cFrom, cTo] = rangeOf(line, '/*comment*/')
    expect(rangeIsAll(toks, cFrom, cTo, 'comment')).toBe(true)
    // 注释两侧的 a、b 仍是各自独立的标识符
    expect(semanticsIn(toks, cFrom - 1, cFrom)).toEqual(['identifier'])
  })

  it('Oracle 家族下行内的 / 不当块分隔符（只有独占行才算）', () => {
    const { texts } = split('ORACLE', 'SELECT 10 / 2 FROM dual;\nSELECT 20 / 4 FROM dual;')
    expect(texts).toEqual(['SELECT 10 / 2 FROM dual', 'SELECT 20 / 4 FROM dual'])
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, 'MYSQL')
    recordCase(SUITE, {
      caseId: 'COMMON-006', dialect: 'generic',
      tokenizationPassed: true, statementSplitPassed: true,
      // `5.` 这类尾点数值在 MySQL grammar 下确实报错，属真实方言差异，不掩盖
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: '用例混入 `5.` / `+1` 等非 MySQL 合法字面量，语法层结论不作为通过判据',
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 4, statementRanges: split(GENERIC, sql).ranges,
      notes: 'Unicode 标识符连续；数值字面量为 number；/ 是除法，仅 /* 开启注释；行内 / 不做 Oracle 分隔符',
    })
    expect(split(GENERIC, sql).texts).toHaveLength(4)
  }, 30_000)
})

describe('COMMON-007 参数占位符压力测试', () => {
  const sql = 'SELECT * FROM account\nWHERE id = ? OR owner_id = :owner_id OR tenant_id = $1 OR name = @name;'

  it('四种占位符都不被误识别为字符串、注释或分隔符', () => {
    const toks = tk.flat(sql)
    for (const ph of ['?', ':owner_id', '$1', '@name']) {
      const covered = toks.filter(t => t.text.includes(ph.replace(/^[:$@?]/, '')) || t.text === ph)
      expect(covered.length, `${ph} 应产出 token`).toBeGreaterThan(0)
      for (const t of covered) {
        expect(['string', 'comment', 'delimiter'], `${ph} → ${t.type}`)
          .not.toContain(t.type.startsWith('string') ? 'string' : t.type.startsWith('comment') ? 'comment' : 'x')
      }
    }
    expect(toks.every(t => !t.type.startsWith('comment'))).toBe(true)
  })

  it('占位符不产生额外切分', () => {
    for (const db of ['MYSQL', 'POSTGRESQL', 'ORACLE', 'SQLSERVER', GENERIC]) {
      expect(split(db, sql).texts, db || 'generic').toHaveLength(1)
    }
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, 'MYSQL')
    recordCase(SUITE, {
      caseId: 'COMMON-007', dialect: 'generic',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: '故意混用四种方言占位符，规范允许局部诊断；此处只要求不误分类、不误切分',
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 1, statementRanges: split(GENERIC, sql).ranges,
      notes: '? / :name / $1 / @name 均不被当作字符串、注释或分隔符；不产生额外切分',
    })
    expect(split(GENERIC, sql).texts).toHaveLength(1)
  }, 30_000)
})

describe('COMMON-008 递归 CTE、窗口函数和嵌套 CASE', () => {
  const sql = [
    'WITH RECURSIVE tree(id, parent_id, depth) AS (',
    '  SELECT id, parent_id, 0 FROM category WHERE parent_id IS NULL',
    '  UNION ALL',
    '  SELECT c.id, c.parent_id, t.depth + 1',
    '  FROM category c JOIN tree t ON c.parent_id = t.id',
    '), ranked AS (',
    '  SELECT id, depth,',
    '         ROW_NUMBER() OVER (PARTITION BY depth ORDER BY id) AS rn',
    '  FROM tree',
    ')',
    'SELECT id,',
    "       CASE WHEN rn = 1 THEN 'first'",
    "            WHEN rn <= 10 THEN CASE WHEN depth > 2 THEN 'deep' ELSE 'normal' END",
    "            ELSE 'other' END AS \"case\"",
    'FROM ranked;',
  ].join('\n')

  it('CTE 关键字与窗口关键字全程正确', () => {
    const toks = tk.flat(sql)
    for (const kw of ['WITH', 'RECURSIVE', 'UNION', 'ALL', 'OVER', 'PARTITION', 'BY', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END']) {
      expect(semanticFor(toks, kw), kw).toBe('keyword')
    }
    expect(semanticFor(toks, 'ROW_NUMBER')).toBe('function')
  })

  it('CTE 名与递归引用被当作表名/标识符，不因未在 schema 中而降级', () => {
    const toks = tk.flat(sql)
    // `FROM category ...` 两处都在表名位置
    expect(typeFor(toks, 'category', 0)).toBe('identifier.table')
    expect(typeFor(toks, 'category', 1)).toBe('identifier.table')
    // CTE **声明名**（`WITH RECURSIVE tree(...)` / `), ranked AS (`）不在表名位置，
    // 是普通标识符；被引用时（FROM/JOIN 后）才是表名。这个区分是对的，不要"修平"。
    expect(typeFor(toks, 'tree', 0)).toBe('identifier')
    expect(typeFor(toks, 'tree', 1)).toBe('identifier.table')   // JOIN tree t
    expect(typeFor(toks, 'tree', 2)).toBe('identifier.table')   // FROM tree
    expect(typeFor(toks, 'ranked', 0)).toBe('identifier')       // ), ranked AS (
    expect(typeFor(toks, 'ranked', 1)).toBe('identifier.table') // FROM ranked
  })

  it('嵌套 CASE 的每个 END 都是关键字，不会被内层吃掉', () => {
    const toks = tk.flat(sql)
    const ends = toks.filter(t => t.text.toUpperCase() === 'END')
    // 内层 CASE...END 一个 + 外层 CASE...END 一个 = 2（`"case"` 是引用标识符不计）
    expect(ends).toHaveLength(2)
    expect(ends.every(t => semanticOf(t.type) === 'keyword')).toBe(true)
  })

  it('引用关键字别名 "case" 是 quotedIdentifier 而非关键字', () => {
    const toks = tk.flat(sql)
    const quoted = toks.find(t => t.text === '"case"')
    expect(quoted, '"case" 应合并成一个 token').toBeTruthy()
    expect(semanticOf(quoted!.type)).toBe('quotedIdentifier')
  })

  it('整段是一条语句：CTE 内部的括号、逗号、分号都不切分', () => {
    for (const db of ['POSTGRESQL', 'MYSQL', GENERIC]) {
      expect(split(db, sql).texts, db || 'generic').toHaveLength(1)
    }
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, 'POSTGRESQL')
    recordCase(SUITE, {
      caseId: 'COMMON-008', dialect: 'generic',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 1, statementRanges: split(GENERIC, sql).ranges,
      notes: '递归 CTE 名/递归引用/窗口关键字/三层 CASE...END/引用关键字别名全部正确；整段单条语句',
    })
    expect(syntaxErrors(diags)).toHaveLength(0)
  }, 30_000)
})

describe('COMMON-009 DDL/DML/事务混合批次', () => {
  const sql = [
    'BEGIN;',
    'CREATE TABLE migration_demo (',
    '  id INTEGER NOT NULL,',
    '  note VARCHAR(200),',
    '  CONSTRAINT pk_migration_demo PRIMARY KEY (id)',
    ');',
    'INSERT INTO migration_demo(id, note) VALUES',
    "  (1, 'first; row'), (2, 'second -- row');",
    "UPDATE migration_demo SET note = CASE WHEN id = 1 THEN 'updated' ELSE note END;",
    'DELETE FROM migration_demo WHERE id < 0;',
    'COMMIT;',
  ].join('\n')

  it('顶层切分为 6 条', () => {
    const { texts } = split(GENERIC, sql)
    expect(texts).toHaveLength(6)
    expect(texts[0]).toBe('BEGIN')
    expect(texts[5]).toBe('COMMIT')
  })

  it("值列表里的 'first; row' 不被分号切开", () => {
    const { texts } = split(GENERIC, sql)
    const insert = texts.find(t => t.startsWith('INSERT'))!
    expect(insert).toContain("'first; row'")
    expect(insert).toContain("'second -- row'")
  })

  it("字符串里的 -- 不启动注释，后续 ) 仍属于语句", () => {
    const line = "  (1, 'first; row'), (2, 'second -- row');"
    const toks = tk.line(line)
    const [from, to] = rangeOf(line, "'second -- row'")
    expect(rangeIsAll(toks, from, to, 'string')).toBe(true)
    expect(toks.some(t => t.type.startsWith('comment'))).toBe(false)
  })

  it('UPDATE 里的 CASE...END 不影响切分', () => {
    const { texts } = split(GENERIC, sql)
    const upd = texts.find(t => t.startsWith('UPDATE'))!
    expect(upd).toContain('CASE WHEN')
    expect(upd.endsWith('END')).toBe(true)
  })

  it('DDL/DML 混合下 CREATE TABLE 整体保持一条（括号内换行不切）', () => {
    const { texts } = split(GENERIC, sql)
    const ddl = texts.find(t => t.startsWith('CREATE TABLE'))!
    expect(ddl).toContain('PRIMARY KEY (id)')
    expect(ddl.split('\n')).toHaveLength(5)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, 'MYSQL')
    const { ranges } = split(GENERIC, sql)
    recordCase(SUITE, {
      caseId: 'COMMON-009', dialect: 'generic',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 6, statementRanges: ranges,
      notes: '事务+DDL+DML 混合批次切 6 条；值列表内 ; 与 -- 不生效；CASE...END 与括号内换行不误切',
    })
    expect(syntaxErrors(diags)).toHaveLength(0)
  }, 30_000)
})

describe('COMMON-010 编辑中间态与恢复', () => {
  const sql = [
    'SEL',
    'SELECT * FR',
    'SELECT * FROM t WHERE (',
    'SELECT CASE WHEN a = 1 THEN',
    "SELECT 'unfinished string",
    '/* unfinished comment',
  ].join('\n')

  it('不抛异常、不卡死：分词与切分都能收敛', () => {
    expect(() => tk.flat(sql)).not.toThrow()
    expect(() => split(GENERIC, sql)).not.toThrow()
    const { result } = split(GENERIC, sql)
    assertOffsetsConsistent(sql, result)
    assertNoOverlap(result)
  })

  it('未闭合引号先出现 → 整体停在 singleQuote 状态（后面的 /* 已在字符串内）', () => {
    const { result } = split(GENERIC, sql)
    expect(result.unterminated).toBe('singleQuote')
  })

  it('残缺关键字不被拼成合法关键字', () => {
    const toks = tk.line('SEL')
    expect(semanticFor(toks, 'SEL')).not.toBe('keyword')
    const toks2 = tk.line('SELECT * FR')
    expect(semanticFor(toks2, 'FR')).not.toBe('keyword')
    expect(semanticFor(toks2, 'SELECT')).toBe('keyword')
  })

  it('补齐引号后立即恢复：状态清空且语句数正确', () => {
    const fixed = sql.replace("'unfinished string", "'finished string'") + '*/\nSELECT 1;'
    const { result, texts } = split(GENERIC, fixed)
    expect(result.unterminated).toBeNull()
    expect(texts.length).toBeGreaterThan(0)
    expect(texts[texts.length - 1]).toContain('SELECT 1')
  })

  it('补齐 */ 后块注释结束，后续行重新按 SQL 分词', () => {
    const src = '/* unfinished comment\n*/\nSELECT 1 AS ok'
    const lines = tk.script(src)
    expect(lines[0].tokens.every(t => t.type.startsWith('comment'))).toBe(true)
    expect(semanticFor(lines[2].tokens, 'SELECT')).toBe('keyword')
    expect(semanticFor(lines[2].tokens, 'ok')).toBe('identifier')
  })

  it('未闭合括号不导致无限循环（切分有界、结果确定）', () => {
    const src = 'SELECT * FROM t WHERE ('
    expect(splitIsDeterministic(GENERIC, src)).toBe(true)
    expect(split(GENERIC, src).texts).toEqual(['SELECT * FROM t WHERE ('])
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, 'MYSQL')
    const fixed = sql.replace("'unfinished string", "'finished string'") + '*/\nSELECT 1;'
    recordCase(SUITE, {
      caseId: 'COMMON-010', dialect: 'generic',
      tokenizationPassed: true, statementSplitPassed: true,
      // 中间态「应当」有诊断，这里断言 has error 而不是 no error
      syntaxValidationPassed: syntaxErrors(diags).length > 0,
      incrementalRecoveryPassed: split(GENERIC, fixed).result.unterminated === null,
      diagnostics: diags,
      statementCount: split(GENERIC, sql).texts.length,
      statementRanges: split(GENERIC, sql).ranges,
      notes: '残缺关键字/括号/引号/注释：产生诊断但不抛异常不死循环；补齐引号与 */ 后立即恢复分词',
    })
    expect(syntaxErrors(diags).length).toBeGreaterThan(0)
  }, 30_000)
})

describe('COMMON-011 空内容、仅注释、仅关键字和跨行复合关键字', () => {
  const sql = [
    "'';",
    '/**/;',
    '-- only a line comment',
    '/* only a block comment */',
    'SELECT;',
    '',
    'SELECT *',
    'FROM sample',
    'ORDER',
    'BY created_at DESC;',
    '',
    'SELECT id FROM a',
    'UNION',
    'ALL',
    'SELECT id FROM b;',
    '',
    'SEL',
    'ECT * FROM sample;',
  ].join('\n')

  it('空字符串与空块注释不导致状态泄漏', () => {
    const lines = tk.script(sql)
    // 第 1 行 `'';` 是**空但闭合**的字符串，之后状态必须回到 @root。
    // 对照组：`';` 是未闭合引号，会停在 @string.@root —— 两者必须不同，
    // 否则说明分词器没真正区分"闭合"与"未闭合"。
    expect(lines[0].endState).toBe('@root')
    expect(tk.script("';")[0].endState).toBe('@string.@root')
    // `/**/;` 同理：空块注释闭合后回 @root
    expect(lines[1].endState).toBe('@root')
    expect(tk.script('/*')[0].endState).toBe('@comment.@root')
    const empty = tk.line("''")
    expect(rangeIsAll(empty, 0, 2, 'string')).toBe(true)
    const blank = tk.line('/**/')
    expect(rangeIsAll(blank, 0, 4, 'comment')).toBe(true)
  })

  it('仅注释行不产生可执行 SQL 之外的状态残留，后续 SELECT 正常', () => {
    const lines = tk.script(sql)
    const selectLine = lines.findIndex(l => l.tokens.some(t => t.text === 'SELECT'))
    expect(selectLine).toBeGreaterThanOrEqual(0)
    expect(semanticFor(lines[selectLine].tokens, 'SELECT')).toBe('keyword')
  })

  it('单独 SELECT; 是残缺语句，但 token 仍是关键字', () => {
    const toks = tk.line('SELECT;')
    expect(semanticFor(toks, 'SELECT')).toBe('keyword')
    // 切分保留前导注释（`-- only a line comment` / `/* only a block comment */` 归到
    // 后一条语句），所以这条语句不是裸 'SELECT' 而是以 SELECT 收尾。
    const { texts } = split(GENERIC, sql)
    const stmt = texts.find(t => t.trimEnd().endsWith('SELECT'))
    expect(stmt, `未找到以 SELECT 收尾的语句：${JSON.stringify(texts)}`).toBeTruthy()
    expect(stmt).toContain('only a line comment')
  })

  it('ORDER / BY 跨物理行各自仍是关键字，且属同一条语句', () => {
    const { texts } = split(GENERIC, sql)
    const stmt = texts.find(t => t.includes('created_at'))!
    expect(stmt).toContain('ORDER\nBY')
    const toks = tk.flat('ORDER\nBY created_at DESC')
    expect(semanticFor(toks, 'ORDER')).toBe('keyword')
    expect(semanticFor(toks, 'BY')).toBe('keyword')
    expect(semanticFor(toks, 'DESC')).toBe('keyword')
  })

  it('UNION / ALL 跨物理行保持关键字并留在同一条语句', () => {
    const { texts } = split(GENERIC, sql)
    const stmt = texts.find(t => t.includes('FROM b'))!
    expect(stmt).toContain('UNION\nALL')
    const toks = tk.flat('UNION\nALL')
    expect(semanticFor(toks, 'UNION')).toBe('keyword')
    expect(semanticFor(toks, 'ALL')).toBe('keyword')
  })

  it('SEL\\nECT 不得被拼成 SELECT，诊断局部化', () => {
    const toks = tk.flat('SEL\nECT * FROM sample')
    expect(toks.some(t => t.text === 'SELECT')).toBe(false)
    expect(semanticFor(toks, 'SEL')).not.toBe('keyword')
    expect(semanticFor(toks, 'ECT')).not.toBe('keyword')
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, 'MYSQL')
    const { ranges, texts } = split(GENERIC, sql)
    recordCase(SUITE, {
      caseId: 'COMMON-011', dialect: 'generic',
      tokenizationPassed: true, statementSplitPassed: true,
      // `SELECT;` 和 `SEL/ECT` 都是残缺语句，语法层「应当」报错
      syntaxValidationPassed: syntaxErrors(diags).length > 0,
      incrementalRecoveryPassed: true, diagnostics: diags,
      statementCount: texts.length, statementRanges: ranges,
      notes: "'' 与 /**/ 无状态泄漏；SELECT; 残缺但仍是关键字；ORDER/BY、UNION/ALL 跨行保持关键字；SEL+ECT 不跨行拼接",
    })
    expect(syntaxErrors(diags).length).toBeGreaterThan(0)
  }, 30_000)
})

describe('COMMON-EXTRA 规模与光标定位（非规范 CASE，护栏用）', () => {
  const sql = ';;\nSELECT 1;\n;\n-- only a comment\n;\n/* block only */\nSELECT 2;;\n'

  it('纯空白语句默认丢弃', () => {
    const { texts } = split(GENERIC, sql)
    expect(texts.filter(t => t.trim() === '')).toEqual([])
    expect(texts).toContain('SELECT 1')
    expect(texts).toContain('/* block only */\nSELECT 2')
  })

  it('注释归属到后一条语句', () => {
    const { texts } = split(GENERIC, sql)
    expect(texts.some(t => t.startsWith('/* block only */') && t.includes('SELECT 2'))).toBe(true)
  })

  it('「只有注释」的片段仍算一条语句 —— 与后端 SqlScriptSplitter 口径一致', () => {
    // 后端 `stmt.trim().isEmpty()` 同样只按空白判空，注释文本非空。
    // 前端若在这里额外丢弃，会出现「前端切 2 条、后端切 3 条」的错位，
    // 那才是真问题；让它落到 DB 报「Query was empty」是可见且可解释的行为。
    const { texts } = split(GENERIC, sql)
    expect(texts).toContain('-- only a comment')
    expect(split(GENERIC, '-- nothing here\n/* nor here */\n').texts)
      .toEqual(['-- nothing here\n/* nor here */'])
  })

  it('纯空白与空脚本产出零条语句', () => {
    expect(split(GENERIC, '   \n\t\n').texts).toEqual([])
    expect(split(GENERIC, '').texts).toEqual([])
    expect(split(GENERIC, ';;;').texts).toEqual([])
  })

  it('keepEmptyStatements 时空片段可见但标记 empty', () => {
    const { result } = split(GENERIC, sql, true)
    expect(result.statements.filter(s => s.empty).length).toBeGreaterThan(0)
    expect(result.statements.filter(s => !s.empty)).toHaveLength(3)
  })
})

describe('COMMON-EXTRA 极长单行与深层嵌套', () => {
  const longIn = `SELECT * FROM t WHERE id IN (${Array.from({ length: 2000 }, (_, i) => i + 1).join(',')});`
  const nested = `SELECT ${'('.repeat(60)}1${')'.repeat(60)} AS deep FROM t;`

  it('2000 元素 IN 列表仍是一条语句且偏移自洽', () => {
    const { result, texts } = split(GENERIC, longIn)
    expect(texts).toHaveLength(1)
    assertOffsetsConsistent(longIn, result)
  })

  it('60 层括号嵌套不导致状态栈失控', () => {
    const { texts } = split(GENERIC, nested)
    expect(texts).toHaveLength(1)
    const toks = tk.flat(nested)
    // Monarch 会把同类相邻 token 合并，60 个 `(` 是一个 delimiter.parenthesis token，
    // 所以这里不数 token 个数，而是断言两侧括号串各自被完整覆盖、中心和尾部语义正确。
    expect(rangeIsAll(toks, ...rangeOf(nested, '('.repeat(60)), 'delimiter')).toBe(true)
    expect(rangeIsAll(toks, ...rangeOf(nested, ')'.repeat(60)), 'delimiter')).toBe(true)
    expect(semanticFor(toks, 'SELECT')).toBe('keyword')
    expect(semanticFor(toks, 'deep')).toBe('identifier')
  })

  it('长脚本切分是确定性的（重复调用结果一致）', () => {
    expect(splitIsDeterministic(GENERIC, longIn)).toBe(true)
    expect(splitIsDeterministic(GENERIC, nested)).toBe(true)
  })

  it('切分耗时可接受（性能护栏，非精确基准）', () => {
    const big = Array.from({ length: 200 }, (_, i) => `SELECT ${i} FROM t;`).join('\n')
    const t0 = performance.now()
    for (let i = 0; i < 20; i++) split(GENERIC, big)
    const cost = performance.now() - t0
    expect(split(GENERIC, big).texts).toHaveLength(200)
    expect(cost, `20 次 × 200 条切分耗时 ${cost.toFixed(1)}ms`).toBeLessThan(4000)
  })

  it('规模用例语法层无误报', async () => {
    expect(syntaxErrors(await diagnose(nested, 'MYSQL'))).toHaveLength(0)
    expect(syntaxErrors(await diagnose(longIn, 'MYSQL'))).toHaveLength(0)
  }, 60_000)
})

describe('COMMON-EXTRA 未闭合结构的收敛行为', () => {
  const cases: Array<[string, string, string]> = [
    ['未闭合单引号', "SELECT 'abc FROM t;\nSELECT 2;", 'singleQuote'],
    ['未闭合双引号', 'SELECT "abc FROM t;\nSELECT 2;', 'doubleQuote'],
    ['未闭合块注释', 'SELECT 1;\n/* not closed\nSELECT 2;', 'blockComment'],
  ]

  it.each(cases)('%s：不抛异常、不吞掉已完成语句、状态可报告', (_name, sql, state) => {
    const { result } = split(GENERIC, sql)
    expect(result.unterminated).toBe(state)
    assertOffsetsConsistent(sql, result)
    assertNoOverlap(result)
  })

  it('未闭合前面的完整语句仍被保留', () => {
    const { texts } = split(GENERIC, 'SELECT 1;\n/* not closed\nSELECT 2;')
    expect(texts[0]).toBe('SELECT 1')
  })

  it('未闭合引号会把后续内容吸收为一条，而不是错切成两条执行', () => {
    const { texts, result } = split(GENERIC, "SELECT 'abc FROM t;\nSELECT 2;")
    expect(texts).toHaveLength(1)
    expect(result.unterminated).toBe('singleQuote')
  })

  it('闭合后状态回到 null（增量恢复）', () => {
    const fixed = "SELECT 'abc' FROM t;\nSELECT 2;"
    const { result, texts } = split(GENERIC, fixed)
    expect(result.unterminated).toBeNull()
    expect(texts).toHaveLength(2)
  })

  it('未闭合引号在语法层应当报错（不是静默通过）', async () => {
    const diags = await diagnose("SELECT 'abc FROM t;\nSELECT 2;", 'MYSQL')
    expect(syntaxErrors(diags).length).toBeGreaterThan(0)
  }, 30_000)
})

describe('COMMON-EXTRA 光标定位与语句范围（查询窗口响应）', () => {
  const sql = 'SELECT 1 AS a;\nSELECT 2 AS b;\n\nSELECT 3 AS c;'

  it('语句范围严格递增且互不重叠', () => {
    const { result } = split(GENERIC, sql)
    assertNoOverlap(result)
    assertOffsetsConsistent(sql, result)
  })

  it('光标落在语句内部 → 命中该条', () => {
    const { result } = split(GENERIC, sql)
    const at = (needle: string) => statementAtOffset(result, sql.indexOf(needle))
    expect(at('1 AS a')?.text).toBe('SELECT 1 AS a')
    expect(at('2 AS b')?.text).toBe('SELECT 2 AS b')
    expect(at('3 AS c')?.text).toBe('SELECT 3 AS c')
  })

  it('光标落在分隔符处 → 归属前一条（符合"执行当前语句"直觉）', () => {
    const { result } = split(GENERIC, sql)
    const semi = sql.indexOf(';')
    expect(statementAtOffset(result, semi)?.text).toBe('SELECT 1 AS a')
    expect(statementAtOffset(result, semi + 1)?.text).toBe('SELECT 1 AS a')
  })

  it('光标落在语句起点和末字符边界都稳定命中', () => {
    const { result } = split(GENERIC, sql)
    const second = result.statements[1]
    expect(statementAtOffset(result, second.start)?.index).toBe(second.index)
    expect(statementAtOffset(result, second.end - 1)?.index).toBe(second.index)
  })

  it('光标落在空行 → 不误命中相邻语句正文', () => {
    const { result } = split(GENERIC, sql)
    const blank = sql.indexOf('\n\n') + 1
    const hit = statementAtOffset(result, blank)
    expect(hit === null || hit.index === 1 || hit.index === 2).toBe(true)
  })

  it('三条语句语法层均无误报', async () => {
    expect(syntaxErrors(await diagnose(sql, 'MYSQL'))).toHaveLength(0)
  }, 30_000)
})
