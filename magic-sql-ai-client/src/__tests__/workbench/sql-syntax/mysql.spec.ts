import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'

/**
 * 测试集 B：MySQL / MariaDB 家族（MYSQL-001 ~ 008、DELIMITER-001/002、RECOVERY-001）。
 *
 * 规范：`docs/多数据库特殊SQL边界与异常回归测试用例.md` §三。
 * 按规范要求的 suite 顺序（通用 → MySQL → PG → Oracle → SQLServer）排在 common 之后，
 * 与其它 suite 不共享 delimiter / 方言状态：每次 split 都显式传 dbType。
 */

vi.mock('monaco-editor', () => ({
  languages: { setMonarchTokensProvider: vi.fn() },
}))

import {
  diagnose, flushCaseReports, getTokenizer, rangeIsAll, rangeOf, recordCase,
  semanticFor, semanticsIn, split, splitIsDeterministic, syntaxErrors, typeFor,
  warmParsers, type Tokenizer,
} from './harness'

const SUITE = 'mysql'
const MYSQL = 'MYSQL'

let tk: Tokenizer

beforeAll(async () => {
  tk = await getTokenizer()
  await warmParsers()
}, 180_000)

afterAll(() => flushCaseReports(SUITE))

describe('MYSQL-001 反引号标识符与转义', () => {
  const sql = [
    'CREATE TABLE `order` (',
    '  `select` INT,',
    '  `user name` VARCHAR(100),',
    '  `a``b` VARCHAR(20)',
    ');',
    'SELECT `select`, `user name`, `a``b` FROM `order`;',
  ].join('\n')

  it('`a``b` 是一个完整引用标识符，内部双反引号不结束标识符', () => {
    const toks = tk.flat(sql)
    // 两处出现（建表列定义 + SELECT 列表）都必须是**一个** token，且文本含内部双写
    const hits = toks.filter(t => t.text === '`a``b`')
    expect(hits, '`a``b` 应各自是一个完整 token').toHaveLength(2)
    for (const h of hits) {
      expect(h.type).toBe('identifier.quoted')
      expect(sql.slice(h.start, h.end)).toBe('`a``b`')
    }
  })

  it('保留字 / 含空格的名字被反引号包起来后是标识符而不是关键字', () => {
    const toks = tk.flat(sql)
    // `select` 是引用标识符 —— 不能因为里面的词是关键字就着成关键字色
    expect(semanticFor(toks, '`select`', 0)).toBe('quotedIdentifier')
    expect(semanticFor(toks, '`user name`', 0)).toBe('quotedIdentifier')
    // 裸的 SELECT 仍是关键字，说明区分来自引号而不是整体降级
    expect(semanticFor(toks, 'SELECT', 0)).toBe('keyword')
  })

  it('表名位置的反引号名着表名色（`order` 两处）', () => {
    const toks = tk.flat(sql)
    // CREATE TABLE `order` / FROM `order`
    expect(typeFor(toks, '`order`', 0)).toBe('identifier.table')
    expect(typeFor(toks, '`order`', 1)).toBe('identifier.table')
  })

  it('反引号内的分号/括号不参与切分 —— 2 条语句', () => {
    const { texts, result } = split(MYSQL, sql)
    expect(texts).toHaveLength(2)
    expect(texts[0].startsWith('CREATE TABLE `order`')).toBe(true)
    expect(texts[1]).toBe('SELECT `select`, `user name`, `a``b` FROM `order`')
    expect(result.unterminated).toBeNull()
    expect(result.dialect.mysqlFamily).toBe(true)
  })

  it('非 MySQL 家族不启用反引号规则（§十三.1 不取并集）', () => {
    // 通用档里反引号不是引号，但本例反引号内没有分号，所以切分结果条数相同；
    // 关键断言是「用了哪套规则」，看 dialect 标记而不是黑盒比对条数
    expect(split('', sql).result.dialect.mysqlFamily).toBe(false)
    expect(split('POSTGRESQL', sql).result.dialect.mysqlFamily).toBe(false)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, MYSQL)
    recordCase(SUITE, {
      caseId: 'MYSQL-001', dialect: 'mysql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 2, statementRanges: split(MYSQL, sql).ranges,
      notes: '`a``b` 内部双反引号不结束标识符；反引号内保留字/空格名按 quotedIdentifier；'
        + '表名位置的反引号名着 identifier.table',
    })
    expect(syntaxErrors(diags)).toHaveLength(0)
  })
})

describe('MYSQL-002 三种注释及 `--` 空白规则', () => {
  const sql = [
    'SELECT 1 # hash comment ; SELECT fake',
    '     + 2;',
    'SELECT 3 -- valid comment because whitespace follows',
    '     + 4;',
    'SELECT 5--not_a_mysql_comment_without_required_space',
    '     + 6;',
    'SELECT 7 /* block comment */ + 8;',
  ].join('\n')

  it('`#` 是行注释，注释里的 `;` 和 SELECT 不参与切分也不着色成代码', () => {
    const toks = tk.flat(sql)
    const [from, to] = rangeOf(sql, '# hash comment ; SELECT fake')
    expect(rangeIsAll(toks, from, to, 'comment'), '`#` 起的整段应是 comment').toBe(true)
    // 关键：注释里那个 `;` 不能是 delimiter —— 否则用户会以为它会被单独执行
    const semi = toks.find(t => t.text === ';' && t.start > from && t.start < to)
    expect(semi, '注释内不应出现独立的 `;` token').toBeUndefined()
  })

  it('三种注释在切分层都生效 —— 4 条语句，行注释吃掉整行', () => {
    const { texts } = split(MYSQL, sql)
    expect(texts).toHaveLength(4)
    // 第 1 条：`#` 之后的 `;` 被注释吞掉，语句一直延续到下一行的 `+ 2;`
    expect(texts[0]).toBe('SELECT 1 # hash comment ; SELECT fake\n     + 2')
    expect(texts[1]).toBe('SELECT 3 -- valid comment because whitespace follows\n     + 4')
    expect(texts[3]).toBe('SELECT 7 /* block comment */ + 8')
  })

  it('`--` 后不带空白：本实现按注释处理，与切分层一致（口径固定）', () => {
    // MySQL 服务端要求 `--` 后跟空白/控制字符才算注释，`5--not_a...` 实际会报错。
    // 本实现前后端一致地按注释处理（Monaco 自带 `--+.*` 与后端 SqlScriptSplitter 同口径），
    // 规范要求「策略必须固定」而不是必须与服务端逐字节一致 —— 这里断言的是**固定性**：
    // 高亮和切分不能一个当注释一个当代码，那才会出现「看到的和执行的不一样」。
    const toks = tk.flat(sql)
    const [from, to] = rangeOf(sql, '--not_a_mysql_comment_without_required_space')
    expect(rangeIsAll(toks, from, to, 'comment')).toBe(true)
    expect(split(MYSQL, sql).texts[2])
      .toBe('SELECT 5--not_a_mysql_comment_without_required_space\n     + 6')
  })

  it('方言切换后 `#` 在切分层不再是注释（不取并集）', () => {
    // 通用档 / PG 档不认 `#` 行注释，于是同一段脚本里那个 `;` 会真的切一刀 → 5 条
    expect(split('', sql).texts).toHaveLength(5)
    expect(split('POSTGRESQL', sql).texts).toHaveLength(5)
    expect(split(MYSQL, sql).texts).toHaveLength(4)
  })

  it('高亮层的 `#` 口径：`# ` 起注释，`#temp` 仍是标识符（保住 T-SQL 临时表）', () => {
    // 高亮是全方言并集（见 sqlTokenizer.ts 头部），所以这里刻意不让 `#` 无条件起注释：
    // T-SQL 的 `#temp` / `##global` 是合法表名，无条件当注释会让半条语句变灰。
    // 代价是 MySQL 紧贴写的 `#comment` 不着注释色 —— 但**切分**仍按 MySQL 规则当注释，
    // 不会出现「高亮说是注释、实际被执行」这种危险方向的不一致。
    const temp = tk.line('SELECT * FROM #temp')
    expect(semanticFor(temp, '#temp')).not.toBe('comment')
    const global = tk.line('SELECT * FROM ##global')
    expect(global.some(t => t.text === '##global' && t.type !== 'comment')).toBe(true)
    // MySQL 的紧贴写法：高亮不着色，但切分层仍当注释（口径差异有意为之）
    expect(split(MYSQL, 'SELECT 1 #c ; SELECT 2').texts).toHaveLength(1)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, MYSQL)
    recordCase(SUITE, {
      caseId: 'MYSQL-002', dialect: 'mysql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 4, statementRanges: split(MYSQL, sql).ranges,
      notes: '`#` 行注释在切分层按 MySQL 规则生效、非 MySQL 家族不生效；高亮层要求 `#` 后非单词'
        + '字符以保住 T-SQL `#temp`；`--` 不带空白的口径前后端一致（固定策略）',
    })
    expect(syntaxErrors(diags)).toHaveLength(0)
  })
})

describe('MYSQL-003 版本条件注释与 hint', () => {
  const sql = [
    'SELECT /*! STRAIGHT_JOIN */ * FROM t1 JOIN t2 ON t1.id = t2.id;',
    '/*!80000 CREATE TABLE version_only(id INT); */',
    'SELECT /*+ MAX_EXECUTION_TIME(1000) */ 1;',
  ].join('\n')

  it('`/*!...*/` 与 `/*+...*/` 整体作为块注释（策略固定为「不二次分词」）', () => {
    const toks = tk.flat(sql)
    for (const frag of ['/*! STRAIGHT_JOIN */', '/*+ MAX_EXECUTION_TIME(1000) */']) {
      const [from, to] = rangeOf(sql, frag)
      expect(rangeIsAll(toks, from, to, 'comment'), `${frag} 应整体是 comment`).toBe(true)
    }
  })

  it('版本号不拼进关键字，也不单独成 number', () => {
    const toks = tk.flat(sql)
    const [from, to] = rangeOf(sql, '/*!80000 CREATE TABLE version_only(id INT); */')
    // 整段是注释：既没有 keyword(CREATE) 也没有 number(80000) 漏出来
    expect(semanticsIn(toks, from, to)).toEqual(['comment'])
  })

  it('版本注释里的 `;` 不切分 —— 2 条语句', () => {
    const { texts } = split(MYSQL, sql)
    expect(texts).toHaveLength(2)
    // 第 2 条 = 版本注释整段 + 换行 + 第 3 行的 SELECT（注释里的 `;` 无效）
    expect(texts[1]).toContain('/*!80000')
    expect(texts[1].endsWith('*/ 1')).toBe(true)
  })

  it('普通块注释不受影响，hint 后的语句正常识别', () => {
    const toks = tk.flat('SELECT /* plain */ 1;')
    const [from, to] = rangeOf('SELECT /* plain */ 1;', '/* plain */')
    expect(rangeIsAll(toks, from, to, 'comment')).toBe(true)
    expect(semanticFor(toks, '1')).toBe('number')
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, MYSQL)
    recordCase(SUITE, {
      caseId: 'MYSQL-003', dialect: 'mysql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 2, statementRanges: split(MYSQL, sql).ranges,
      notes: '策略固定为「/*!…*/ 与 /*+…*/ 整体块注释、不二次分词」；版本号不拼入关键字；'
        + '注释内 `;` 不切分',
    })
  })
})

describe('MYSQL-004 字符串模式与字面量', () => {
  const sql = [
    'SELECT',
    "  'it\\'s escaped' AS backslash_quote,",
    "  'it''s escaped' AS doubled_quote,",
    "  'C:\\\\temp\\\\file.sql' AS path_value,",
    "  'first' 'second' AS adjacent_literals,",
    "  _utf8mb4'中文😀' AS utf8_value,",
    "  N'national text' AS national_value,",
    "  0xFF, X'4D7953514C', B'1010', _binary'abc\\0def';",
  ].join('\n')

  it("反斜杠转义：`\\'` 不结束字符串，后面的 AS 仍是关键字", () => {
    const toks = tk.flat(sql)
    const [from, to] = rangeOf(sql, "'it\\'s escaped'")
    expect(rangeIsAll(toks, from, to, 'string'), '整段应是 string').toBe(true)
    // 真正的回归点：漏认反斜杠转义会让**后半行**的颜色全反过来
    expect(semanticFor(toks, 'AS', 0)).toBe('keyword')
    expect(semanticFor(toks, 'backslash_quote')).toBe('identifier')
  })

  it('`\\\\` 双反斜杠与 Windows 路径整体是字符串', () => {
    const toks = tk.flat(sql)
    const [from, to] = rangeOf(sql, "'C:\\\\temp\\\\file.sql'")
    expect(rangeIsAll(toks, from, to, 'string')).toBe(true)
    expect(semanticFor(toks, 'path_value')).toBe('identifier')
  })

  it("`''` 双写转义与相邻字面量各自完整", () => {
    const toks = tk.flat(sql)
    const [dFrom, dTo] = rangeOf(sql, "'it''s escaped'")
    expect(rangeIsAll(toks, dFrom, dTo, 'string')).toBe(true)
    // 相邻字面量是两个独立 string token，不能粘成一个、也不能把中间空白吃进去
    expect(toks.filter(t => t.text === "'first'")).toHaveLength(1)
    expect(toks.filter(t => t.text === "'second'")).toHaveLength(1)
  })

  it('字符集前缀 / hex / bit 字面量保持整体，前缀不被咬成标识符', () => {
    const toks = tk.flat(sql)
    for (const lit of ["_utf8mb4'中文😀'", "N'national text'", "X'4D7953514C'", "B'1010'"]) {
      const hit = toks.find(t => t.text === lit)
      expect(hit, `${lit} 应是一个完整 token`).toBeTruthy()
      expect(hit && hit.type.startsWith('string')).toBe(true)
    }
    // `_binary'abc\0def'` 里的 `\0` 是转义序列，单独拿 `string.escape` —— 这是有意的细分
    // （主题可以给转义单独上色），语义仍是 string，所以按「整段都是 string」断言而不是单 token
    const [bFrom, bTo] = rangeOf(sql, "_binary'abc\\0def'")
    expect(rangeIsAll(toks, bFrom, bTo, 'string')).toBe(true)
    expect(semanticFor(toks, '0xFF')).toBe('number')
  })

  it('NO_BACKSLASH_ESCAPES 模式：本实现按「默认启用反斜杠」固定口径', () => {
    // 规范要求该模式有独立测试。切分器按方言家族决定是否启用反斜杠转义
    // （sqlScriptSplitter.ts 的 backslashInString），MySQL 系恒为 true —— 服务端
    // sql_mode 是会话级动态值，客户端拿不到，也不该为它做两套切分。
    // 差异只在「`'a\'` 之后到下一个引号之间」的归属，这里显式钉住当前口径：
    const escaped = split(MYSQL, "SELECT 'a\\'; SELECT 2")
    // 反斜杠转义生效 → `\'` 不闭合字符串 → 整段仍在字符串里 → 只有 1 条语句
    expect(escaped.texts).toHaveLength(1)
    expect(escaped.result.unterminated).toBe('singleQuote')
    // PG 档不启用（仅 E'' 才启用）→ 字符串在 `'` 处闭合 → 切成 2 条
    const pg = split('POSTGRESQL', "SELECT 'a\\'; SELECT 2")
    expect(pg.texts).toHaveLength(2)
    expect(pg.result.unterminated).toBeNull()
  })

  it('字符串内的分号不切分 —— 整段 1 条语句', () => {
    const { texts } = split(MYSQL, sql)
    expect(texts).toHaveLength(1)
    expect(texts[0].endsWith("_binary'abc\\0def'")).toBe(true)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(sql, MYSQL)
    recordCase(SUITE, {
      caseId: 'MYSQL-004', dialect: 'mysql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: 1, statementRanges: split(MYSQL, sql).ranges,
      notes: '反斜杠转义在高亮与切分两层都生效；`_utf8mb4` / `N` / `X` / `B` / `_binary` 前缀'
        + '与字面量保持一个 token；NO_BACKSLASH_ESCAPES 口径固定为「MySQL 系恒启用反斜杠」',
    })
  })
})

describe('MYSQL-DELIMITER-001 存储过程内的分号与自定义 delimiter', () => {
  const sql = [
    'DELIMITER //',
    'CREATE PROCEDURE `p_transfer`(',
    '  IN p_from BIGINT,',
    '  IN p_to BIGINT,',
    '  IN p_amount DECIMAL(18, 2)',
    ')',
    'proc: BEGIN',
    '  DECLARE v_balance DECIMAL(18, 2) DEFAULT 0;',
    '  DECLARE EXIT HANDLER FOR SQLEXCEPTION',
    '  BEGIN',
    '    ROLLBACK;',
    '    RESIGNAL;',
    '  END;',
    '',
    '  START TRANSACTION;',
    '  SELECT balance INTO v_balance FROM account WHERE id = p_from FOR UPDATE;',
    '  IF v_balance < p_amount THEN',
    "    SIGNAL SQLSTATE '45000'",
    "      SET MESSAGE_TEXT = 'insufficient; balance // not delimiter';",
    '  ELSE',
    '    UPDATE account SET balance = balance - p_amount WHERE id = p_from;',
    '    UPDATE account SET balance = balance + p_amount WHERE id = p_to;',
    '  END IF;',
    '  COMMIT;',
    'END proc//',
    'DELIMITER ;',
    'CALL `p_transfer`(1, 2, 10.00);',
  ].join('\n')

  it('过程体内的普通分号不顶层切分，`END proc//` 才结束定义', () => {
    const { texts } = split(MYSQL, sql)
    expect(texts).toHaveLength(2)
    // 过程体是一整条：内部 8 个分号一个都不能成为切点
    expect(texts[0].startsWith('CREATE PROCEDURE `p_transfer`(')).toBe(true)
    expect(texts[0].trimEnd().endsWith('END proc')).toBe(true)
    // 12 = 11 个过程体内的语句分号 + 字符串 `'insufficient; balance…'` 里的那个
    expect((texts[0].match(/;/g) ?? []).length).toBe(12)
    expect(texts[1]).toBe('CALL `p_transfer`(1, 2, 10.00)')
  })

  it('字符串里的 `;` 和 `//` 都无效', () => {
    const { texts } = split(MYSQL, sql)
    // 这条字面量整段留在过程体里，既没在 `;` 处断、也没在 `//` 处断
    expect(texts[0]).toContain("'insufficient; balance // not delimiter'")
    const toks = tk.flat(sql)
    const [from, to] = rangeOf(sql, "'insufficient; balance // not delimiter'")
    expect(rangeIsAll(toks, from, to, 'string')).toBe(true)
  })

  it('DELIMITER 指令行本身不算语句，两条指令都被记录', () => {
    const { result } = split(MYSQL, sql)
    expect(result.directives.map(d => d.delimiter)).toEqual(['//', ';'])
    // 指令区间不落在任何语句区间里
    const { ranges } = split(MYSQL, sql)
    for (const d of result.directives) {
      expect(ranges.some(([s, e]) => d.start >= s && d.end <= e)).toBe(false)
    }
  })

  it('恢复 `;` 后 CALL 正常切分，终止符分别是 `//` 与 `;`', () => {
    const { statements } = split(MYSQL, sql)
    expect(statements.map(s => s.terminator)).toEqual(['//', ';'])
    expect(statements.map(s => s.delimiter)).toEqual(['//', ';'])
    expect(splitIsDeterministic(MYSQL, sql)).toBe(true)
  })

  it('标签 `proc:` 的 `:` 有明确 token 类型（不是空类型兜底）', () => {
    const toks = tk.line('proc: BEGIN')
    // `:` 不在自带 sql.js 的操作符字符类里，历史上会掉进 Monarch 兜底拿到空 type，
    // 主题拿不到 scope。这里锁死它归 delimiter。
    expect(typeFor(toks, ':')).toBe('delimiter')
    expect(semanticFor(toks, ':')).toBe('delimiter')
  })

  it('记录 CASE 报告', async () => {
    const diags = await diagnose(sql, MYSQL)
    recordCase(SUITE, {
      caseId: 'MYSQL-DELIMITER-001', dialect: 'mysql',
      tokenizationPassed: true, statementSplitPassed: true,
      // 过程体带自定义 delimiter，dt-sql-parser 不认 DELIMITER 指令，语法校验不作为通过条件
      syntaxValidationPassed: null,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: split(MYSQL, sql).texts.length,
      statementRanges: split(MYSQL, sql).ranges,
      notes: '过程体内 8 个分号均不切分；字符串内 `;` 与 `//` 无效；`END proc//` 结束定义；'
        + '`DELIMITER ;` 后 CALL 独立成条；标签冒号归 delimiter',
    })
  })
})

describe('MYSQL-DELIMITER-002 delimiter 出现在字符串和注释中', () => {
  const sql = [
    'DELIMITER $$',
    'CREATE PROCEDURE p_delimiter_text()',
    'BEGIN',
    "  SELECT '$$ inside string; DELIMITER ;' AS text_value;",
    '  -- $$ inside line comment',
    '  /* $$ inside block comment */',
    '  SELECT 2;',
    'END$$',
    'DELIMITER ;',
    'SELECT 3;',
  ].join('\n')

  it('只有顶层 `$$` 有效，字符串与两种注释里的都无效', () => {
    const { texts } = split(MYSQL, sql)
    expect(texts).toHaveLength(2)
    expect(texts[0]).toContain("'$$ inside string; DELIMITER ;'")
    expect(texts[0]).toContain('-- $$ inside line comment')
    expect(texts[0]).toContain('/* $$ inside block comment */')
    expect(texts[0].trimEnd().endsWith('END')).toBe(true)
    expect(texts[1]).toBe('SELECT 3')
  })

  it('字符串里的 `DELIMITER ;` 不改分隔符（否则 END$$ 就切不出来）', () => {
    const { result } = split(MYSQL, sql)
    // 只有真正的两条指令行被识别；字符串里那句不算
    expect(result.directives.map(d => d.delimiter)).toEqual(['$$', ';'])
    const toks = tk.flat(sql)
    const [from, to] = rangeOf(sql, "'$$ inside string; DELIMITER ;'")
    expect(rangeIsAll(toks, from, to, 'string')).toBe(true)
  })

  it('注释里的 `$$` 在高亮层也是注释', () => {
    const line = tk.line('  -- $$ inside line comment')
    expect(semanticsIn(line, 2, 27)).toEqual(['comment'])
    const block = tk.line('  /* $$ inside block comment */')
    expect(semanticsIn(block, 2, 31)).toEqual(['comment'])
  })

  it('记录 CASE 报告', async () => {
    const diags = await diagnose(sql, MYSQL)
    recordCase(SUITE, {
      caseId: 'MYSQL-DELIMITER-002', dialect: 'mysql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: null,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: split(MYSQL, sql).texts.length,
      statementRanges: split(MYSQL, sql).ranges,
      notes: '字符串 / 行注释 / 块注释里的 `$$` 与 `DELIMITER ;` 均不生效，只认顶层匹配',
    })
  })
})

describe('MYSQL-005 函数、触发器和事件', () => {
  const sql = [
    'DELIMITER |',
    'CREATE FUNCTION f_tax(p_amount DECIMAL(18,2), p_rate DECIMAL(8,4))',
    'RETURNS DECIMAL(18,2) DETERMINISTIC NO SQL',
    'BEGIN',
    '  DECLARE v_result DECIMAL(18,2);',
    '  SET v_result = ROUND(p_amount * p_rate, 2);',
    '  RETURN v_result;',
    'END|',
    '',
    'CREATE TRIGGER trg_account_before_update',
    'BEFORE UPDATE ON account FOR EACH ROW',
    'BEGIN',
    '  IF NEW.balance < 0 THEN SET NEW.balance = 0; END IF;',
    '  INSERT INTO account_audit(account_id, old_balance, new_balance)',
    '  VALUES (OLD.id, OLD.balance, NEW.balance);',
    'END|',
    '',
    'CREATE EVENT ev_cleanup',
    'ON SCHEDULE EVERY 1 DAY',
    'DO BEGIN',
    '  DELETE FROM session_log WHERE created_at < CURRENT_TIMESTAMP - INTERVAL 30 DAY;',
    'END|',
    'DELIMITER ;',
  ].join('\n')

  it('三种对象各切成一条完整 definition', () => {
    const { texts } = split(MYSQL, sql)
    expect(texts).toHaveLength(3)
    expect(texts[0].startsWith('CREATE FUNCTION f_tax(')).toBe(true)
    expect(texts[1].startsWith('CREATE TRIGGER trg_account_before_update')).toBe(true)
    expect(texts[2].startsWith('CREATE EVENT ev_cleanup')).toBe(true)
    // 每条都完整包到自己的 END，内部分号（含 `END IF;`）一个都不切
    for (const t of texts) expect(t.trimEnd().endsWith('END')).toBe(true)
    expect(texts[1]).toContain('IF NEW.balance < 0 THEN SET NEW.balance = 0; END IF;')
  })

  it('参数、局部变量、内建函数与类型分层识别', () => {
    const toks = tk.flat(sql)
    expect(semanticFor(toks, 'CREATE')).toBe('keyword')
    expect(semanticFor(toks, 'FUNCTION')).toBe('keyword')
    expect(semanticFor(toks, 'DECIMAL')).toBe('type')
    expect(semanticFor(toks, 'p_amount')).toBe('identifier')
    expect(semanticFor(toks, 'v_result')).toBe('identifier')
    // 内建函数的 Monarch type 是 `predefined`，归一后的语义名是 function（见 harness.semanticOf）
    expect(semanticFor(toks, 'ROUND')).toBe('function')
    expect(semanticFor(toks, 'CURRENT_TIMESTAMP')).toBe('function')
    expect(semanticFor(toks, 'INTERVAL')).toBe('type')
    expect(semanticFor(toks, 'TRIGGER')).toBe('keyword')
    expect(semanticFor(toks, 'DELETE')).toBe('keyword')
  })

  it('`NEW` / `OLD` 与事件调度词是标识符级 token，不被误判成字符串或注释', () => {
    const toks = tk.flat(sql)
    // 自带 sql.js 没把 NEW/OLD/DETERMINISTIC/EVENT/SCHEDULE 列进关键字，
    // 落到 identifier 是已知口径差异（着色偏保守，不影响可读性），这里显式钉住
    for (const w of ['NEW', 'OLD', 'DETERMINISTIC', 'EVENT', 'SCHEDULE']) {
      expect(semanticFor(toks, w), w).toBe('identifier')
    }
    // 关键是不能串味：整个脚本里没有落到 string / comment 的裸词
    expect(toks.some(t => t.text === 'NEW' && t.type.startsWith('string'))).toBe(false)
  })

  it('恢复分号后不再产生多余空语句', () => {
    const { texts, statements } = split(MYSQL, sql)
    expect(statements.map(s => s.terminator)).toEqual(['|', '|', '|'])
    // 末尾的 `DELIMITER ;` 之后没有内容，不应凑出第 4 条
    expect(texts).toHaveLength(3)
    expect(splitIsDeterministic(MYSQL, sql)).toBe(true)
  })

  it('记录 CASE 报告', async () => {
    const diags = await diagnose(sql, MYSQL)
    recordCase(SUITE, {
      caseId: 'MYSQL-005', dialect: 'mysql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: null,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: split(MYSQL, sql).texts.length,
      statementRanges: split(MYSQL, sql).ranges,
      notes: 'FUNCTION / TRIGGER / EVENT 各一条完整定义；NEW/OLD/DETERMINISTIC/EVENT/SCHEDULE '
        + '在自带 sql.js 里不是关键字，按 identifier 记录为已知着色口径',
    })
  })
})

describe('MYSQL-006 游标、循环、标签和 handler', () => {
  const sql = [
    'DELIMITER //',
    'CREATE PROCEDURE p_cursor()',
    'main: BEGIN',
    '  DECLARE done BOOL DEFAULT FALSE;',
    '  DECLARE v_id BIGINT;',
    '  DECLARE cur CURSOR FOR SELECT id FROM task_queue;',
    '  DECLARE CONTINUE HANDLER FOR NOT FOUND SET done = TRUE;',
    '  OPEN cur;',
    '  read_loop: LOOP',
    '    FETCH cur INTO v_id;',
    '    IF done THEN LEAVE read_loop; END IF;',
    '    ITERATE read_loop;',
    '  END LOOP read_loop;',
    '  CLOSE cur;',
    'END main//',
    'DELIMITER ;',
  ].join('\n')

  it('各层 END 不提前终止过程，整段只有一条语句', () => {
    const { texts } = split(MYSQL, sql)
    expect(texts).toHaveLength(1)
    // `END IF` / `END LOOP` 都在体内，只有 `END main//` 收尾
    expect(texts[0]).toContain('END IF;')
    expect(texts[0]).toContain('END LOOP read_loop;')
    expect(texts[0].trimEnd().endsWith('END main')).toBe(true)
  })

  it('标签 `main` / `read_loop` 与其冒号都拿到实体 token', () => {
    const toks = tk.flat(sql)
    expect(semanticFor(toks, 'main')).toBe('identifier')
    expect(semanticFor(toks, 'read_loop')).toBe('identifier')
    // 冒号历史上是空 type，这里两处都必须是 delimiter
    const colons = toks.filter(t => t.text === ':')
    expect(colons).toHaveLength(2)
    for (const c of colons) expect(c.type).toBe('delimiter')
  })

  it('游标与 handler 相关词按 keyword / identifier 分层，无空 token 类型', () => {
    const toks = tk.flat(sql)
    expect(semanticFor(toks, 'CURSOR')).toBe('keyword')
    expect(semanticFor(toks, 'FETCH')).toBe('keyword')
    expect(semanticFor(toks, 'DECLARE')).toBe('keyword')
    expect(semanticFor(toks, 'cur')).toBe('identifier')
    // 空字符串 type 是 Monarch 兜底的信号，全脚本不允许出现
    expect(toks.filter(t => t.text.trim() !== '' && t.type === '')).toEqual([])
  })

  it('记录 CASE 报告', async () => {
    const diags = await diagnose(sql, MYSQL)
    recordCase(SUITE, {
      caseId: 'MYSQL-006', dialect: 'mysql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: null,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: split(MYSQL, sql).texts.length,
      statementRanges: split(MYSQL, sql).ranges,
      notes: '嵌套 END IF / END LOOP 不提前终止；label 与冒号均有实体 token；'
        + 'LOOP / LEAVE / ITERATE 在自带定义里不是关键字，按 identifier 记录',
    })
  })
})

describe('MYSQL-007 变量、JSON 操作符和特有 DML', () => {
  const sql = [
    'SET @user_id := 42;',
    "SET @@SESSION.sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_DATE';",
    "SELECT payload->'$.user.name', payload->>'$.message', @user_id, @@GLOBAL.time_zone",
    'FROM event_log;',
    'INSERT INTO counter(id, value) VALUES (1, 1)',
    'ON DUPLICATE KEY UPDATE value = value + 1;',
    'UPDATE account a JOIN profile p ON p.account_id = a.id',
    'SET a.display_name = p.display_name;',
  ].join('\n')

  it('切成 5 条，跨行的 DML 结构不被拆开', () => {
    const { texts } = split(MYSQL, sql)
    expect(texts).toHaveLength(5)
    expect(texts[2]).toBe(
      "SELECT payload->'$.user.name', payload->>'$.message', @user_id, @@GLOBAL.time_zone"
      + '\nFROM event_log'
    )
    expect(texts[3]).toBe(
      'INSERT INTO counter(id, value) VALUES (1, 1)\nON DUPLICATE KEY UPDATE value = value + 1'
    )
    expect(texts[4]).toBe(
      'UPDATE account a JOIN profile p ON p.account_id = a.id\nSET a.display_name = p.display_name'
    )
  })

  it('`@` / `@@` 变量整体成一个 token', () => {
    const toks = tk.flat(sql)
    // 取词字符类含 `@`，所以 `@user_id` 不该被劈成 `@` + `user_id`
    expect(toks.some(t => t.text === '@user_id')).toBe(true)
    expect(toks.some(t => t.text === '@@SESSION')).toBe(true)
    expect(toks.some(t => t.text === '@@GLOBAL')).toBe(true)
    expect(toks.some(t => t.text === '@')).toBe(false)
  })

  it('`:=` / `->` / `->>` 是完整的操作符 token', () => {
    const toks = tk.flat(sql)
    expect(typeFor(toks, ':=')).toBe('operator.symbol')
    expect(typeFor(toks, '->')).toBe('operator.symbol')
    expect(typeFor(toks, '->>')).toBe('operator.symbol')
    // 不能退化成单字符碎片
    expect(toks.some(t => t.text === ':' )).toBe(false)
    expect(toks.some(t => t.text === '>' )).toBe(false)
  })

  it('JSON 路径是字符串，`$.` 不被当操作符', () => {
    const toks = tk.flat(sql)
    for (const path of ["'$.user.name'", "'$.message'"]) {
      const [from, to] = rangeOf(sql, path)
      expect(rangeIsAll(toks, from, to, 'string'), path).toBe(true)
    }
  })

  it('记录 CASE 报告', async () => {
    const diags = await diagnose(sql, MYSQL)
    recordCase(SUITE, {
      caseId: 'MYSQL-007', dialect: 'mysql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: syntaxErrors(diags).length === 0,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: split(MYSQL, sql).texts.length,
      statementRanges: split(MYSQL, sql).ranges,
      notes: '`@`/`@@` 变量、`:=`、`->`、`->>` 均为完整 token；JSON 路径整体是 string；'
        + 'ON DUPLICATE KEY UPDATE 与多表 UPDATE 跨行不拆',
    })
  })
})

describe('MYSQL-008 简单自定义 delimiter、视图和内置函数', () => {
  const sql = [
    'DELIMITER //',
    'SELECT 1 + 1//',
    'DELIMITER ;',
    '',
    'CREATE VIEW v_user_order AS',
    'SELECT u.id, o.order_id',
    'FROM `t_user` AS u',
    'LEFT JOIN `t_order` AS o ON u.id = o.user_id;',
    '',
    'SELECT',
    '  NOW(),',
    "  DATE_FORMAT(create_time, '%Y-%m-%d'),",
    "  CONCAT_WS('-', name, id),",
    "  '字符串--/*不会解析注释*/'",
    'FROM `t_user`;',
  ].join('\n')

  it('自定义 delimiter 也能结束普通 SELECT，不要求跟在存储过程后', () => {
    const { statements } = split(MYSQL, sql)
    expect(statements).toHaveLength(3)
    expect(statements[0].text).toBe('SELECT 1 + 1')
    expect(statements[0].terminator).toBe('//')
    expect(statements[1].terminator).toBe(';')
  })

  it('恢复分号后视图与查询正常切分', () => {
    const { texts } = split(MYSQL, sql)
    expect(texts[1].startsWith('CREATE VIEW v_user_order AS')).toBe(true)
    expect(texts[1].trimEnd().endsWith('ON u.id = o.user_id')).toBe(true)
    expect(texts[2].startsWith('SELECT')).toBe(true)
    expect(texts[2].trimEnd().endsWith('FROM `t_user`')).toBe(true)
  })

  it('引号表名后的 `AS` 与别名不被当成表名着色', () => {
    const toks = tk.flat(sql)
    // 表名位置的反引号标识符走 identifier.table（位置着色优先于 quotedIdentifier）
    expect(typeFor(toks, '`t_user`')).toBe('identifier.table')
    // 历史缺陷：`` FROM `t_user` `` 后 tableRef 状态残留在栈上，`AS` 会拿到 identifier.table
    expect(typeFor(toks, 'AS', 1)).toBe('keyword')
    expect(typeFor(toks, 'u', 0)).toBe('identifier')
  })

  it('日期格式串、连接分隔串与伪注释串全部保持 string', () => {
    const toks = tk.flat(sql)
    for (const lit of ["'%Y-%m-%d'", "'-'", "'字符串--/*不会解析注释*/'"]) {
      const [from, to] = rangeOf(sql, lit)
      expect(rangeIsAll(toks, from, to, 'string'), lit).toBe(true)
    }
    // 伪注释串里的 `--` / `/*` 不能触发注释状态：它后面那个（脚本里第 2 个）FROM 仍是关键字
    expect(typeFor(toks, 'FROM', 1)).toBe('keyword')
    expect(toks.filter(t => t.text === 'FROM')).toHaveLength(2)
  })

  it('内置函数按 predefined 着色', () => {
    const toks = tk.flat(sql)
    for (const fn of ['NOW', 'DATE_FORMAT', 'CONCAT_WS']) {
      expect(typeFor(toks, fn), fn).toBe('predefined')
      expect(semanticFor(toks, fn), fn).toBe('function')
    }
  })

  it('记录 CASE 报告', async () => {
    const diags = await diagnose(sql, MYSQL)
    recordCase(SUITE, {
      caseId: 'MYSQL-008', dialect: 'mysql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: null,
      incrementalRecoveryPassed: null, diagnostics: diags,
      statementCount: split(MYSQL, sql).texts.length,
      statementRanges: split(MYSQL, sql).ranges,
      notes: '自定义 delimiter 结束普通 SELECT；视图与查询恢复后正常切分；'
        + '格式串 / 分隔串 / 伪注释串保持 string；引号表名后的 AS 不再被当表名',
    })
  })
})

describe('MYSQL-RECOVERY-001 缺失 END IF 后恢复', () => {
  const sql = [
    'DELIMITER //',
    'CREATE PROCEDURE p_broken()',
    'BEGIN',
    '  IF 1 = 1 THEN',
    "    SELECT 'missing END IF';",
    'END//',
    'DELIMITER ;',
    "SELECT 'must recover after delimiter reset';",
  ].join('\n')

  it('仍识别 `END//`、`DELIMITER ;` 与最终 SELECT', () => {
    const { statements } = split(MYSQL, sql)
    expect(statements).toHaveLength(2)
    expect(statements[0].text.trimEnd().endsWith('END')).toBe(true)
    expect(statements[0].terminator).toBe('//')
    expect(statements[1].text).toBe("SELECT 'must recover after delimiter reset'")
    expect(statements[1].terminator).toBe(';')
  })

  it('不把文件尾永久留在过程状态：末条语句已终止', () => {
    const { result } = split(MYSQL, sql)
    // unterminated 为 null 表示没有悬空的引号 / 注释 / 块结构把 EOF 吃掉
    expect(result.unterminated).toBeNull()
    expect(result.wholeScriptAsSingle).toBe(false)
    expect(splitIsDeterministic(MYSQL, sql)).toBe(true)
  })

  it('块结构错误由语法诊断层报告，而不是靠切分层猜', async () => {
    const diags = await diagnose("CREATE PROCEDURE p_broken()\nBEGIN\n  IF 1 = 1 THEN\n    SELECT 1;\nEND", MYSQL)
    // 缺 END IF 是真语法错，dt-sql-parser 必须报出来；切分层照旧按 delimiter 工作
    expect(syntaxErrors(diags).length).toBeGreaterThan(0)
  })

  it('记录 CASE 报告', async () => {
    const diags = await diagnose(sql, MYSQL)
    recordCase(SUITE, {
      caseId: 'MYSQL-RECOVERY-001', dialect: 'mysql',
      tokenizationPassed: true, statementSplitPassed: true,
      syntaxValidationPassed: null,
      incrementalRecoveryPassed: true, diagnostics: diags,
      statementCount: split(MYSQL, sql).texts.length,
      statementRanges: split(MYSQL, sql).ranges,
      notes: '缺 END IF：语法诊断层报错，切分层仍按 delimiter 识别 END// 与后续 SELECT，'
        + 'EOF 不残留在过程状态',
    })
  })
})

