/**
 * 测试集 E：SQL Server / T-SQL
 * 对应 `docs/多数据库特殊SQL边界与异常回归测试用例.md` §六
 * （MSSQL-001..009 + GO-001/002 + RECOVERY-001）。
 *
 * ## 三条贯穿全 suite 的口径（与 oracle.spec.ts 一致）
 *
 * **① 高亮是全方言并集，切分严格按方言家族。** 高亮器只注册一次、不随连接方言重新分词，
 * 所以本文件里"高亮少认/多认"的偏差是显式记录的已知偏差；而**切分**按 `goBatchFamily`
 * 隔离——`GO` 批分隔、sqlcmd 行命令、批级例程体内分号不切分这三件事只在 SQL Server 生效，
 * 不泄漏到 MySQL/PG/Oracle（规范 §十三.1）。
 *
 * **② 不一致的危险方向只有一个。** "高亮说是注释/字符串、切分器却把它当代码执行"必须修；
 * 反过来只是颜色不好看，只记录。
 *
 * **③ L4 语法诊断在 SQL Server 上必然是 `unsupported`。** dt-sql-parser 不带 T-SQL
 * grammar（`sqlValidator.ts:32` 的 `SqlDialect` 只有 mysql/postgresql），所以每个 CASE 的
 * `syntaxValidationPassed` 记 null 并写明理由，**不记 true**。
 *
 * ## 本轮由本 suite 的探针发现并修复的 4 个真实缺陷
 * 1. `GO n` 不被识别 → 整段进 SQL 文本，T-SQL 无 `GO` 语句，必然语法错。
 * 2. sqlcmd 行命令（`:setvar` / `:r` / `:out`）粘到后面的 SQL 上一起发去执行。
 * 3. `CREATE/ALTER PROC|FUNCTION|TRIGGER|VIEW` 体内分号把批级例程切碎。
 * 4. `\` `{` `}` 拿到**空 token 类型**（掉进 Monarch 兜底），主题无 scope。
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

const SUITE = 'sqlserver'
const MS = 'SQLSERVER'
/** L4 在 T-SQL 上统一的跳过理由，逐条 CASE 复用。 */
const NO_GRAMMAR = 'dt-sql-parser 不提供 T-SQL grammar，L4 不介入（非通过）'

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

/** 统计语句文本里的分号数量，用来断言"批级例程体内分号没被当分隔符切走"。 */
function semis(text: string): number {
  return (text.match(/;/g) ?? []).length
}

// ─── MSSQL-001：方括号标识符与右括号转义 ───────────────────────

describe('MSSQL-001 方括号标识符与 ]] 转义', () => {
  const SQL = [
    'CREATE TABLE [order] (',
    '  [select] int,',
    '  [user name] nvarchar(100),',
    '  [a]]b] nvarchar(20)',
    ');',
    'SELECT [select], [user name], [a]]b] FROM [order];',
  ].join('\n')

  it('切成 2 条', () => {
    const r = split(MS, SQL)
    expect(r.texts).toHaveLength(2)
    expect(r.result.unterminated).toBeNull()
    expect(r.statements.map(s => s.terminator)).toEqual([';', ';'])
  })

  it('`[a]]b]` 是一个引用标识符，内部 `]]` 不提前结束', () => {
    const toks = tk.flat(SQL)
    // 表名位置的 `[order]` 走 identifier.table，其余方括号标识符走 identifier.quoted
    expect(typeFor(toks, '[order]', 0)).toBe('identifier.table')
    expect(semanticFor(toks, '[select]', 0)).toBe('quotedIdentifier')
    expect(semanticFor(toks, '[user name]', 0)).toBe('quotedIdentifier')
    // 关键：`[a]]b]` 是**一个** token
    expect(semanticFor(toks, '[a]]b]', 0)).toBe('quotedIdentifier')
    expect(toks.filter(t => t.text === '[a]]b]')).toHaveLength(2)
  })

  it('方括号规则不泄漏到 PostgreSQL 数组语法（切分层）', () => {
    // 同一段文本在 PG 家族下 `[1]` 是数组下标，不能被吞成"未闭合标识符"导致不切分
    const pg = split('POSTGRESQL', "SELECT (ARRAY['a','b'])[1] AS x;\nSELECT 2;")
    expect(pg.texts).toHaveLength(2)
    expect(pg.result.unterminated).toBeNull()
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, MS)
    const r = split(MS, SQL)
    recordCase(SUITE, {
      caseId: 'MSSQL-001',
      dialect: MS,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '`[a]]b]` 整段一个 quotedIdentifier，`]]` 双写不提前结束；'
        + '方括号标识符规则不影响 PG 家族的数组下标切分。',
    })
  })
})

// ─── MSSQL-002：Unicode 字符串与 QUOTED_IDENTIFIER ─────────────

describe('MSSQL-002 Unicode 字符串与 QUOTED_IDENTIFIER', () => {
  const SQL = [
    "SELECT N'中文😀', 'O''Reilly', 'GO; -- /* not comment */';",
    'GO',
    'SET QUOTED_IDENTIFIER ON;',
    'SELECT "Mixed Case" FROM "Order";',
    'GO',
    'SET QUOTED_IDENTIFIER OFF;',
    'SELECT "text under OFF mode";',
    'GO',
  ].join('\n')

  it('切成 5 条，字符串内的 `GO;` 与注释形态不参与切分', () => {
    const r = split(MS, SQL)
    expect(r.texts).toHaveLength(5)
    expect(r.result.unterminated).toBeNull()
    // 第 1 条完整保留字符串里的 `GO;`——若被当成批分隔符或语句结束就会被截断
    expect(r.texts[0]).toContain("'GO; -- /* not comment */'")
  })

  it("N 前缀字符串、单引号双写、字符串内伪注释各自整段是 string", () => {
    const toks = tk.flat(SQL)
    for (const lit of ["N'中文😀'", "'O''Reilly'", "'GO; -- /* not comment */'"]) {
      const [from, to] = rangeOf(SQL, lit)
      expect(rangeIsAll(toks, from, to, 'string'), `${lit} 应整段是 string`).toBe(true)
    }
    // 危险方向断言：字符串内的 `--` / `/* */` 绝不能产出 comment token
    const [from, to] = rangeOf(SQL, "'GO; -- /* not comment */'")
    expect(semanticsIn(toks, from, to)).toEqual(['string'])
  })

  it('双引号标识符：固定策略且有文档（不随 QUOTED_IDENTIFIER 会话模式变化）', () => {
    const toks = tk.flat(SQL)
    // 已知固定策略：无论 ON 还是 OFF，双引号一律当引用标识符处理。
    // T-SQL 在 OFF 模式下双引号其实是字符串字面量，这里是**显式记录的偏差**：
    // 高亮器不跟踪会话状态（无连接上下文），但策略固定、不随机变化，符合规范要求。
    expect(typeFor(toks, '"Order"', 0)).toBe('identifier.table')
    expect(semanticFor(toks, '"Mixed Case"', 0)).toBe('quotedIdentifier')
    expect(semanticFor(toks, '"text under OFF mode"', 0)).toBe('quotedIdentifier')
    expect(semanticFor(toks, 'QUOTED_IDENTIFIER', 0)).toBe('identifier')
  })

  it('独立行的 GO 是批分隔符，高亮为 keyword', () => {
    const toks = tk.flat(SQL)
    expect(semanticFor(toks, 'GO', 0)).toBe('keyword')
    const r = split(MS, SQL)
    // 每条都自带分号，先被分号刷出去了，GO 那轮缓冲是空的 → 终止符全是 `;`。
    // GO 只在"批里最后一条没写分号"时才会成为终止符（见 MSSQL-004）。
    expect(r.statements.map(s => s.terminator)).toEqual([';', ';', ';', ';', ';'])
    // 3 个 GO 都没进语句文本（第 1 条字符串字面量里的 `GO;` 是内容，不算）
    expect(r.texts.filter(t => /\bGO\b/i.test(t))).toEqual([r.texts[0]])
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, MS)
    const r = split(MS, SQL)
    recordCase(SUITE, {
      caseId: 'MSSQL-002',
      dialect: MS,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: 'N 前缀 + emoji 整段 string；`GO; -- /* */` 在字符串内不切分、不产 comment。'
        + '已知偏差（固定策略）：双引号一律按引用标识符处理，不跟踪 QUOTED_IDENTIFIER '
        + '会话模式——高亮器无连接上下文，策略固定且不随机变化。',
    })
  })
})

// ─── MSSQL-GO-001：基本批次、计数与大小写 ──────────────────────

describe('MSSQL-GO-001 批次、GO n 计数与大小写', () => {
  const SQL = [
    'CREATE TABLE dbo.BatchDemo(id int NOT NULL);',
    'GO',
    'INSERT INTO dbo.BatchDemo(id) VALUES (1);',
    'GO',
    "PRINT 'repeat batch';",
    'GO 3',
    'SELECT 1;',
    '  go',
    'SELECT 2;',
    'Go',
  ].join('\n')

  it('切成 5 条，`GO` / `go` / `Go` 一律作为批分隔符（大小写不敏感）', () => {
    const r = split(MS, SQL)
    expect(r.texts).toHaveLength(5)
    expect(r.result.unterminated).toBeNull()
    expect(r.texts[0]).toBe('CREATE TABLE dbo.BatchDemo(id int NOT NULL)')
    expect(r.texts[1]).toBe('INSERT INTO dbo.BatchDemo(id) VALUES (1)')
    expect(r.texts[2]).toBe("PRINT 'repeat batch'")
    expect(r.texts[3]).toBe('SELECT 1')
    expect(r.texts[4]).toBe('SELECT 2')
    // GO 从不作为语句文本的一部分出现——修复前 `GO 3` 会整段进 SQL，T-SQL 无 GO 语句必报错
    for (const t of r.texts) expect(t).not.toMatch(/\bGO\b/i)
  })

  it('`GO 3` 的重复次数单独识别，落在它要重复的那条上', () => {
    const r = split(MS, SQL)
    // 语义：切分层只把次数原样报上来，**不做重复展开**（展开是执行层策略）
    expect(r.statements.map(s => s.batchCount)).toEqual([1, 1, 3, 1, 1])
    // `PRINT 'repeat batch';` 的分号先把语句刷出去了，`GO 3` 那轮缓冲是空的，
    // 计数由回填补到上一条——这里就是回填结果
    expect(r.statements[2].batchCount).toBe(3)
  })

  it('批分隔符不进入语句范围，偏移自洽且切分幂等', () => {
    const r = split(MS, SQL)
    expect(splitIsDeterministic(MS, SQL)).toBe(true)
    // 每条语句的 range 都不覆盖 GO 行
    for (const [from, to] of r.ranges) {
      expect(SQL.slice(from, to)).not.toMatch(/^\s*go\b/i)
    }
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, MS)
    const r = split(MS, SQL)
    recordCase(SUITE, {
      caseId: 'MSSQL-GO-001',
      dialect: MS,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '本轮修复：`GO n` 原先不被识别、整段进 SQL 文本（T-SQL 无 GO 语句，必然语法错）。'
        + '现在 `GO` 是客户端批分隔符、大小写不敏感、允许行首缩进与行尾 `--` 注释；'
        + '计数记在 `batchCount` 上，切分层不做重复展开。'
        + '已知近似：一批含多条语句时（`SELECT 1; SELECT 2;` + `GO 3`）T-SQL 重复整批，'
        + '这里只标到最后一条。',
    })
  })
})

// ─── MSSQL-GO-002：字符串、注释、标识符中的伪 GO ───────────────

describe('MSSQL-GO-002 伪 GO 不切分', () => {
  const SQL = [
    "SELECT 'GO' AS string_value, [GO] AS [GO] FROM dbo.Sample;",
    '-- GO',
    '/*',
    'GO',
    '*/',
    "SELECT 'line before word GO after text' AS value;",
    'SELECT 1 AS GO;',
    'GO',
  ].join('\n')

  it('只有最后独立成行的 GO 切分批次', () => {
    const r = split(MS, SQL)
    expect(r.texts).toHaveLength(3)
    expect(r.result.unterminated).toBeNull()
    expect(r.texts[0]).toContain("'GO'")
    expect(r.texts[1]).toContain('word GO after text')
    expect(r.texts[2]).toContain('AS GO')
    // 块注释内的 GO 行：不切分
    expect(r.statements.map(s => s.terminator)).toEqual([';', ';', ';'])
  })

  it('字符串 / 方括号标识符 / 行注释 / 块注释 里的 GO 都无效', () => {
    const toks = tk.flat(SQL)
    expect(semanticFor(toks, "'GO'", 0)).toBe('string')
    // `[GO]` 出现两次（列引用 + 别名），都是一个完整的引用标识符 token
    expect(toks.filter(t => t.text === '[GO]')).toHaveLength(2)
    expect(semanticFor(toks, '[GO]', 0)).toBe('quotedIdentifier')
    expect(semanticFor(toks, '-- GO', 0)).toBe('comment')
    // 块注释里的裸 GO 行归 comment（危险方向：若归 keyword 就意味着可能被当分隔符）
    const [bFrom, bTo] = rangeOf(SQL, '/*')
    expect(semanticsIn(toks, bFrom, bTo + 1)).toEqual(['comment'])
    const goInBlock = SQL.indexOf('\nGO\n*/') + 1
    expect(semanticOf(tk.flat(SQL).find(t => t.start === goInBlock)?.type ?? '')).toBe('comment')
  })

  it('`SELECT 1 AS GO` 里的 GO 是普通别名，不切分', () => {
    const r = split(MS, SQL)
    expect(r.texts[2]).toBe('SELECT 1 AS GO')
    // 别名位置的 GO 仍走 keyword（并集词法表里 GO 是关键字），但**切分层**不理它
    const toks = tk.line('SELECT 1 AS GO;')
    expect(semanticFor(toks, 'GO', 0)).toBe('keyword')
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, MS)
    const r = split(MS, SQL)
    recordCase(SUITE, {
      caseId: 'MSSQL-GO-002',
      dialect: MS,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '字符串 / `[GO]` / `-- GO` / 块注释内 GO 行 / `AS GO` 别名一律不切分，'
        + '只有最后独立有效行的 GO 生效。别名位置 GO 仍高亮 keyword（并集词法表），'
        + '但切分层按"独立成行"判定，两层不冲突。',
    })
  })
})

// ─── MSSQL-003：存储过程、事务与 TRY/CATCH ─────────────────────

describe('MSSQL-003 存储过程、事务与 TRY/CATCH', () => {
  const SQL = [
    'CREATE OR ALTER PROCEDURE dbo.TransferMoney',
    '  @FromId bigint,',
    '  @ToId bigint,',
    '  @Amount decimal(18, 2),',
    '  @Message nvarchar(200) OUTPUT',
    'AS',
    'BEGIN',
    '  SET NOCOUNT ON;',
    '  SET XACT_ABORT ON;',
    '  BEGIN TRY',
    '    BEGIN TRANSACTION;',
    '    UPDATE dbo.Account SET Balance = Balance - @Amount WHERE Id = @FromId;',
    '    IF @@ROWCOUNT <> 1',
    "      THROW 50001, 'source account not found; GO is text', 1;",
    '    UPDATE dbo.Account SET Balance = Balance + @Amount WHERE Id = @ToId;',
    '    COMMIT TRANSACTION;',
    "    SET @Message = N'ok';",
    '  END TRY',
    '  BEGIN CATCH',
    '    IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;',
    '    SET @Message = ERROR_MESSAGE();',
    '    THROW;',
    '  END CATCH;',
    'END;',
    'GO',
    '',
    'DECLARE @msg nvarchar(200);',
    'EXEC dbo.TransferMoney 1, 2, 10.00, @msg OUTPUT;',
    'SELECT @msg;',
    'GO',
  ].join('\n')

  it('过程体内 13 个分号一个都不切，`GO` 收尾，后续批次独立成条', () => {
    const r = split(MS, SQL)
    expect(r.texts).toHaveLength(4)
    expect(r.result.unterminated).toBeNull()
    // 本轮修复的核心：批级例程体内的分号不再切碎语句
    expect(r.texts[0].startsWith('CREATE OR ALTER PROCEDURE')).toBe(true)
    expect(r.texts[0].endsWith('END;')).toBe(true)
    // 14 = 13 个语句分隔分号 + `'...not found; GO is text'` 字面量里的 1 个
    expect(semis(r.texts[0])).toBe(14)
    expect(r.statements[0].terminator).toBe('GO')
    // GO 之后恢复常规按分号切分
    expect(r.texts[1]).toBe('DECLARE @msg nvarchar(200)')
    expect(r.texts[2]).toBe('EXEC dbo.TransferMoney 1, 2, 10.00, @msg OUTPUT')
    expect(r.texts[3]).toBe('SELECT @msg')
    expect(r.statements.slice(1).map(s => s.terminator)).toEqual([';', ';', ';'])
  })

  it('字符串里的 `; GO` 不切分、不当批分隔符', () => {
    const toks = tk.flat(SQL)
    const lit = "'source account not found; GO is text'"
    const [from, to] = rangeOf(SQL, lit)
    expect(rangeIsAll(toks, from, to, 'string')).toBe(true)
    expect(split(MS, SQL).texts[0]).toContain(lit)
  })

  it('局部变量 / 系统变量 / TRY-CATCH 块 / OUTPUT 分层正确', () => {
    const toks = tk.flat(SQL)
    // `@x` 局部变量与 `@@x` 系统变量必须分开
    expect(semanticFor(toks, '@Amount', 0)).toBe('identifier')
    expect(typeFor(toks, '@@ROWCOUNT', 0)).toBe('predefined')
    // BEGIN TRY / END TRY / BEGIN CATCH / END CATCH 是复合块 token
    expect(typeFor(toks, 'BEGIN TRY', 0)).toBe('keyword.try')
    expect(typeFor(toks, 'END TRY', 0)).toBe('keyword.try')
    expect(typeFor(toks, 'BEGIN CATCH', 0)).toBe('keyword.catch')
    expect(typeFor(toks, 'END CATCH', 0)).toBe('keyword.catch')
    expect(typeFor(toks, 'BEGIN', 0)).toBe('keyword.block')
    expect(typeFor(toks, 'END', 0)).toBe('keyword.block')
    expect(semanticFor(toks, 'OUTPUT', 0)).toBe('keyword')
    expect(typeFor(toks, 'XACT_STATE', 0)).toBe('predefined')
    expect(typeFor(toks, 'ERROR_MESSAGE', 0)).toBe('predefined')
    // 已知偏差：`THROW` 未进并集关键字表，落 identifier（只影响颜色）
    expect(semanticFor(toks, 'THROW', 0)).toBe('identifier')
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, MS)
    const r = split(MS, SQL)
    recordCase(SUITE, {
      caseId: 'MSSQL-003',
      dialect: MS,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '本轮修复：`CREATE/ALTER PROC|FUNCTION|TRIGGER|VIEW` 体内分号原先会把批级例程'
        + '切碎（过程被截成半截 + 裸 END）。现在这类例程只由 `GO`（或脚本结束）终止，'
        + '体内 13 个分号全部保留。`@x`/`@@x` 分层、TRY/CATCH 复合块 token 正确。'
        + '已知偏差：`THROW` 落 identifier（并集关键字表未收录，仅颜色）。',
    })
  })
})

// ─── MSSQL-004：函数与触发器各自成批 ───────────────────────────

describe('MSSQL-004 函数与触发器', () => {
  const SQL = [
    'CREATE OR ALTER FUNCTION dbo.Tax(',
    '  @Amount decimal(18, 2),',
    '  @Rate decimal(8, 4)',
    ')',
    'RETURNS decimal(18, 2)',
    'AS',
    'BEGIN',
    '  RETURN ROUND(@Amount * @Rate, 2);',
    'END;',
    'GO',
    '',
    'CREATE OR ALTER TRIGGER dbo.trg_AccountAudit',
    'ON dbo.Account AFTER UPDATE',
    'AS',
    'BEGIN',
    '  SET NOCOUNT ON;',
    '  INSERT dbo.AccountAudit(AccountId, OldBalance, NewBalance, ChangedAt)',
    '  SELECT d.Id, d.Balance, i.Balance, SYSDATETIME()',
    '  FROM deleted d JOIN inserted i ON i.Id = d.Id;',
    'END;',
    'GO',
  ].join('\n')

  it('函数与触发器各自是一条完整语句，均由 GO 终止', () => {
    const r = split(MS, SQL)
    expect(r.texts).toHaveLength(2)
    expect(r.result.unterminated).toBeNull()
    expect(r.statements.map(s => s.terminator)).toEqual(['GO', 'GO'])
    expect(r.texts[0].startsWith('CREATE OR ALTER FUNCTION')).toBe(true)
    expect(r.texts[0].endsWith('END;')).toBe(true)
    expect(semis(r.texts[0])).toBe(2)
    expect(r.texts[1].startsWith('CREATE OR ALTER TRIGGER')).toBe(true)
    expect(r.texts[1].endsWith('END;')).toBe(true)
    expect(semis(r.texts[1])).toBe(3)
  })

  it('`inserted` / `deleted` 是触发器伪表', () => {
    const toks = tk.flat(SQL)
    expect(typeFor(toks, 'deleted', 0)).toBe('identifier.table')
    expect(typeFor(toks, 'inserted', 0)).toBe('identifier.table')
    expect(typeFor(toks, 'SYSDATETIME', 0)).toBe('predefined')
    expect(typeFor(toks, 'ROUND', 0)).toBe('predefined')
    expect(semanticFor(toks, 'FUNCTION', 0)).toBe('keyword')
    expect(semanticFor(toks, 'TRIGGER', 0)).toBe('keyword')
    // 已知偏差：`RETURNS`（带 S）未进并集关键字表，落 identifier；`RETURN` 是 keyword
    expect(semanticFor(toks, 'RETURNS', 0)).toBe('identifier')
    expect(semanticFor(toks, 'RETURN', 0)).toBe('keyword')
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, MS)
    const r = split(MS, SQL)
    recordCase(SUITE, {
      caseId: 'MSSQL-004',
      dialect: MS,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: 'FUNCTION / TRIGGER 各自整批（体内分号保留），终止符均为 GO；'
        + '`inserted`/`deleted` 识别为触发器伪表。'
        + '已知偏差：`RETURNS` 落 identifier（`RETURN` 正常 keyword）。',
    })
  })
})

// ─── MSSQL-005：变量、临时表、标签与 GOTO ──────────────────────

describe('MSSQL-005 变量、临时表、标签与 GOTO', () => {
  const SQL = [
    'DECLARE @i int = 0;',
    'CREATE TABLE #LocalTemp(id int);',
    'CREATE TABLE ##GlobalTemp(id int);',
    'retry_point:',
    'SET @i += 1;',
    'INSERT INTO #LocalTemp(id) VALUES (@i);',
    'IF @i < 3 GOTO retry_point;',
    'SELECT @@SPID, @@ROWCOUNT, @i FROM #LocalTemp;',
    'GO',
  ].join('\n')

  it('按分号切成 7 条，标签行并入其后的语句', () => {
    const r = split(MS, SQL)
    expect(r.texts).toHaveLength(7)
    expect(r.result.unterminated).toBeNull()
    // 标签 `retry_point:` 自身不带分号，切分层没有理由把它单独成条——
    // 它和下一条 `SET @i += 1;` 合成一条。这是**记录的近似**：
    // T-SQL 里标签是独立语法项，但合并后整体仍是合法可执行文本，不影响执行语义。
    expect(r.texts[3]).toContain('retry_point:')
    expect(r.texts[3]).toContain('SET @i += 1')
  })

  it('`#` / `##` 是临时对象前缀，不是注释', () => {
    const toks = tk.flat(SQL)
    // 危险方向断言：若 `#` 被当行注释（MySQL 语义），整行都会变灰但仍被执行
    expect(typeFor(toks, '#LocalTemp', 0)).toBe('identifier.table')
    expect(typeFor(toks, '##GlobalTemp', 0)).toBe('identifier.table')
    expect(tk.flat(SQL).filter(t => t.type.startsWith('comment'))).toEqual([])
    // 且切分层没把 `#` 后的内容吞掉
    const r = split(MS, SQL)
    expect(r.texts[1]).toBe('CREATE TABLE #LocalTemp(id int)')
    expect(r.texts[2]).toBe('CREATE TABLE ##GlobalTemp(id int)')
  })

  it('`@` 局部变量与 `@@` 系统变量区分，`+=` 是复合运算符', () => {
    const toks = tk.flat(SQL)
    expect(semanticFor(toks, '@i', 0)).toBe('identifier')
    expect(typeFor(toks, '@@SPID', 0)).toBe('predefined')
    expect(typeFor(toks, '@@ROWCOUNT', 0)).toBe('predefined')
    expect(typeFor(toks, '+=', 0)).toBe('operator.symbol')
  })

  it('标签冒号不被误认命名参数', () => {
    const toks = tk.line('retry_point:')
    expect(semanticFor(toks, 'retry_point', 0)).toBe('identifier')
    expect(typeFor(toks, ':', 0)).toBe('delimiter')
    // Oracle 的 `:bind` 绑定变量语义不能泄漏成"整个 retry_point 是一个参数 token"
    expect(toks.filter(t => t.text.trim() !== '')).toHaveLength(2)
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, MS)
    const r = split(MS, SQL)
    recordCase(SUITE, {
      caseId: 'MSSQL-005',
      dialect: MS,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '`#`/`##` 识别为临时对象前缀（全脚本零 comment token），不走 MySQL 的 `#` 行注释；'
        + '`@i` vs `@@SPID`/`@@ROWCOUNT` 分层；`+=` 复合运算符；标签冒号是 delimiter，'
        + '不当 Oracle 绑定变量。记录的近似：标签行 `retry_point:` 与其后语句合并成一条'
        + '（切分层按分号，标签自身无终止符），合并文本仍合法可执行。',
    })
  })
})

// ─── MSSQL-006：CTE、窗口、APPLY 与 TOP ────────────────────────

describe('MSSQL-006 CTE / 窗口 / APPLY / TOP', () => {
  const SQL = [
    ';WITH ranked AS (',
    '  SELECT a.Id, x.LastAmount,',
    '         ROW_NUMBER() OVER (PARTITION BY a.TenantId ORDER BY x.LastAmount DESC) rn',
    '  FROM dbo.Account a',
    '  OUTER APPLY (',
    '    SELECT TOP (1) o.Amount LastAmount',
    '    FROM dbo.[Order] o',
    '    WHERE o.AccountId = a.Id',
    '    ORDER BY o.CreatedAt DESC',
    '  ) x',
    ')',
    'SELECT TOP (10) WITH TIES * FROM ranked ORDER BY LastAmount DESC;',
    'GO',
  ].join('\n')

  it('CTE 前的防御性分号不产生空语句，整段是一条', () => {
    const r = split(MS, SQL)
    expect(r.texts).toHaveLength(1)
    expect(r.result.unterminated).toBeNull()
    expect(r.texts[0].startsWith('WITH ranked AS (')).toBe(true)
    expect(r.texts[0].endsWith('ORDER BY LastAmount DESC')).toBe(true)
    // keepEmpty=true 时前导分号才可见，默认不产出空条目
    expect(r.texts.some(t => t.trim() === '')).toBe(false)
  })

  it('前导 `;` 自成一个 delimiter token', () => {
    const toks = tk.line(';WITH ranked AS (')
    expect(typeFor(toks, ';', 0)).toBe('delimiter')
    expect(semanticFor(toks, 'WITH', 0)).toBe('keyword')
  })

  it('`OUTER APPLY` / `TOP (...) WITH TIES` / 窗口函数完整识别', () => {
    const toks = tk.flat(SQL)
    expect(typeFor(toks, 'ROW_NUMBER', 0)).toBe('predefined')
    expect(semanticFor(toks, 'OVER', 0)).toBe('keyword')
    expect(semanticFor(toks, 'PARTITION', 0)).toBe('keyword')
    expect(semanticFor(toks, 'TOP', 0)).toBe('keyword')
    expect(semanticFor(toks, 'TIES', 0)).toBe('keyword')
    // OUTER / APPLY 走 operator（并集词法表把连接类词归 operator）
    expect(semanticFor(toks, 'OUTER', 0)).toBe('operator')
    expect(semanticFor(toks, 'APPLY', 0)).toBe('operator')
    expect(typeFor(toks, '[Order]', 0)).toBe('identifier.table')
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, MS)
    const r = split(MS, SQL)
    recordCase(SUITE, {
      caseId: 'MSSQL-006',
      dialect: MS,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: 'CTE 前防御性 `;` 不产出空语句；`OUTER APPLY`、`TOP (n) WITH TIES`、'
        + 'ROW_NUMBER OVER(PARTITION BY ...) 完整识别；`dbo.[Order]` 走表名 token。',
    })
  })
})

// ─── MSSQL-007：MERGE / OUTPUT / 表变量 / $action ──────────────

describe('MSSQL-007 MERGE / OUTPUT / 表变量 / $action', () => {
  const SQL = [
    'DECLARE @Changed TABLE(id bigint, action_name nvarchar(10));',
    'MERGE dbo.Target AS t',
    'USING dbo.Source AS s',
    'ON t.Id = s.Id',
    'WHEN MATCHED THEN UPDATE SET t.Value = s.Value',
    'WHEN NOT MATCHED BY TARGET THEN INSERT (Id, Value) VALUES (s.Id, s.Value)',
    'WHEN NOT MATCHED BY SOURCE THEN DELETE',
    'OUTPUT inserted.Id, $action INTO @Changed(id, action_name);',
    'SELECT * FROM @Changed;',
    'GO',
  ].join('\n')

  it('MERGE 三个 WHEN 分支同属一条语句', () => {
    const r = split(MS, SQL)
    expect(r.texts).toHaveLength(3)
    expect(r.result.unterminated).toBeNull()
    expect(r.texts[1].startsWith('MERGE dbo.Target')).toBe(true)
    expect((r.texts[1].match(/WHEN/g) ?? [])).toHaveLength(3)
    expect(r.texts[1]).toContain('OUTPUT inserted.Id, $action')
    expect(r.texts[2]).toBe('SELECT * FROM @Changed')
  })

  it('`$action` 不当 PostgreSQL 参数/美元引用', () => {
    const toks = tk.flat(SQL)
    // 危险方向：PG 的 `$$` 美元引用状态若被触发，`$action` 之后整段会变成字符串，
    // 高亮成字符串而切分器照旧执行 —— 这里断言它是单个 predefined token
    expect(typeFor(toks, '$action', 0)).toBe('predefined')
    expect(tk.flat(SQL).filter(t => t.type.startsWith('string'))).toEqual([])
  })

  it('`inserted` 伪表、表变量与 MERGE 分支关键字分层', () => {
    const toks = tk.flat(SQL)
    expect(semanticFor(toks, 'inserted', 0)).toBe('identifier')
    expect(semanticFor(toks, '@Changed', 0)).toBe('identifier')
    expect(typeFor(toks, 'WHEN', 0)).toBe('keyword.choice')
    expect(typeFor(toks, 'THEN', 0)).toBe('keyword.choice')
    expect(semanticFor(toks, 'MERGE', 0)).toBe('keyword')
    expect(semanticFor(toks, 'USING', 0)).toBe('keyword')
    // 已知偏差（仅颜色）：MATCHED / NOT 走 operator；`Value` 命中并集关键字表
    expect(semanticFor(toks, 'MATCHED', 0)).toBe('operator')
    expect(semanticFor(toks, 'NOT', 0)).toBe('operator')
    expect(semanticFor(toks, 'Value', 0)).toBe('keyword')
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, MS)
    const r = split(MS, SQL)
    recordCase(SUITE, {
      caseId: 'MSSQL-007',
      dialect: MS,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: 'MERGE 三分支同一条语句；`$action` 是单个 predefined token，不触发 PG 美元引用'
        + '（全脚本零 string token）；`inserted` 伪表与 `@Changed` 表变量保持 identifier。'
        + '已知偏差（仅颜色）：`MATCHED`/`NOT` 归 operator，`Value` 命中并集关键字表。',
    })
  })
})

// ─── MSSQL-008：sqlcmd 命令与 $(...) 变量 ──────────────────────

describe('MSSQL-008 sqlcmd 命令与变量', () => {
  const SQL = [
    ':setvar DatabaseName "DemoDb"',
    'USE [$(DatabaseName)];',
    'GO',
    ':r .\\seed-data.sql',
    ':out .\\query-result.txt',
    'SELECT DB_NAME();',
    'GO',
  ].join('\n')

  it('行首 `:` 命令不进 SQL 文本，只剩 2 条真语句', () => {
    const r = split(MS, SQL)
    // 本轮修复：修复前 `:setvar ...` 会粘在 `USE [$(DatabaseName)]` 前面一起发去执行
    expect(r.texts).toEqual(['USE [$(DatabaseName)]', 'SELECT DB_NAME()'])
    expect(r.result.unterminated).toBeNull()
  })

  it('三个 sqlcmd 命令各自登记为 sqlcmdCommand 客户端区域', () => {
    const r = split(MS, SQL)
    const cmds = r.result.clientRegions.filter(c => c.kind === 'sqlcmdCommand')
    expect(cmds.map(c => c.text)).toEqual([
      ':setvar DatabaseName "DemoDb"',
      ':r .\\seed-data.sql',
      ':out .\\query-result.txt',
    ])
    // 区域偏移必须能在原文里精确切回同一段文本
    for (const c of cmds) expect(SQL.slice(c.start, c.end)).toBe(c.text)
  })

  it('`$(DatabaseName)` 登记为替换变量，含方括号内的用法', () => {
    const r = split(MS, SQL)
    const subs = r.result.substitutions
    expect(subs).toHaveLength(1)
    expect(subs[0].text).toBe('$(DatabaseName)')
    expect(subs[0].name).toBe('DatabaseName')
    expect(SQL.slice(subs[0].start, subs[0].end)).toBe('$(DatabaseName)')
  })

  it('`[$(DatabaseName)]` 高亮为一个引用标识符，与切分层一致', () => {
    const toks = tk.line('USE [$(DatabaseName)];')
    // 修复前这里被打散成 6 个 token（`[`/`$`/`(`/…），而切分器把 `[...]` 当一个标识符 —— 两层不一致
    expect(typeFor(toks, '[$(DatabaseName)]', 0)).toBe('identifier.quoted')
    expect(typeFor(toks, ';', 0)).toBe('delimiter')
  })

  it('`.\\path\\x.sql` 里的反斜杠不产生空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
    const toks = tk.line(':r .\\seed-data.sql')
    expect(typeFor(toks, '.\\', 0)).toBe('delimiter')
  })

  it('GO 之后必须恢复正常切分', () => {
    const r = split(MS, SQL)
    expect(r.texts[1]).toBe('SELECT DB_NAME()')
    expect(splitIsDeterministic(MS, SQL)).toBe(true)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, MS)
    const r = split(MS, SQL)
    recordCase(SUITE, {
      caseId: 'MSSQL-008',
      dialect: MS,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: true,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '本轮修复 2 项：① sqlcmd 行命令（`:setvar`/`:r`/`:out`）原先粘到后面的 SQL 上'
        + '一起发去执行，现在整行跳过并登记为 sqlcmdCommand 客户端区域；'
        + '② `[$(DatabaseName)]` 原先被打散成 6 个 token（与切分器"方括号是一个标识符"'
        + '不一致），现在整段是一个 identifier.quoted。`$(...)` 登记为替换变量，'
        + 'GO 之后恢复正常切分。',
    })
  })
})

// ─── MSSQL-009：SELECT 变量赋值 / ISNULL / PROC 简写 ───────────

describe('MSSQL-009 SELECT 变量赋值、ISNULL 与 PROC 简写', () => {
  const SQL = [
    'CREATE PROC dbo.proc_query_user',
    '  @p_uid int,',
    '  @p_name nvarchar(64) OUTPUT',
    'AS',
    'BEGIN',
    '  DECLARE @v_id int;',
    '  SELECT',
    '    @v_id = id,',
    "    @p_name = ISNULL(name, N'空')",
    '  FROM dbo.[t_user]',
    '  WHERE id = @p_uid;',
    '',
    '  IF @v_id > 0',
    '  BEGIN',
    '    SELECT COUNT(*) FROM dbo.[t_order] WHERE user_id = @v_id;',
    '  END;',
    'END;',
    'GO',
    '',
    'DECLARE @out_name nvarchar(64);',
    'EXEC dbo.proc_query_user 100, @out_name OUTPUT;',
    'SELECT @out_name;',
    'GO',
  ].join('\n')

  it('`CREATE PROC` 简写与 `CREATE PROCEDURE` 等价：体内分号不切分', () => {
    const r = split(MS, SQL)
    expect(r.texts).toHaveLength(4)
    expect(r.result.unterminated).toBeNull()
    expect(r.texts[0].startsWith('CREATE PROC dbo.proc_query_user')).toBe(true)
    expect(r.texts[0].endsWith('END;')).toBe(true)
    expect(semis(r.texts[0])).toBe(5)
    expect(r.statements[0].terminator).toBe('GO')
    expect(r.texts.slice(1)).toEqual([
      'DECLARE @out_name nvarchar(64)',
      'EXEC dbo.proc_query_user 100, @out_name OUTPUT',
      'SELECT @out_name',
    ])
  })

  it('`SELECT @变量 = 列` 是赋值：变量、`=`、列各自独立', () => {
    const toks = tk.flat(SQL)
    expect(semanticFor(toks, '@v_id', 0)).toBe('identifier')
    expect(typeFor(toks, '=', 0)).toBe('operator.symbol')
    expect(semanticFor(toks, 'id', 0)).toBe('identifier')
    expect(semanticFor(toks, '@p_name', 0)).toBe('identifier')
  })

  it('`ISNULL` 是函数，`N\'空\'` 是 Unicode 字符串', () => {
    const toks = tk.flat(SQL)
    expect(typeFor(toks, 'ISNULL', 0)).toBe('predefined')
    expect(typeFor(toks, 'COUNT', 0)).toBe('predefined')
    const [from, to] = rangeOf(SQL, "N'空'")
    expect(rangeIsAll(toks, from, to, 'string')).toBe(true)
  })

  it('OUTPUT 形参与实参都保持变量 token；PROC 是关键字', () => {
    const toks = tk.flat(SQL)
    expect(semanticFor(toks, 'PROC', 0)).toBe('keyword')
    expect(semanticFor(toks, 'OUTPUT', 0)).toBe('keyword')
    // 形参 `@p_name ... OUTPUT` 与实参 `@out_name OUTPUT` 都是 identifier
    expect(semanticFor(toks, '@out_name', 0)).toBe('identifier')
    expect(semanticFor(toks, 'EXEC', 0)).toBe('keyword')
    expect(typeFor(toks, '[t_user]', 0)).toBe('identifier.table')
    expect(typeFor(toks, '[t_order]', 0)).toBe('identifier.table')
  })

  it('没有空 token 类型', () => {
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, MS)
    const r = split(MS, SQL)
    recordCase(SUITE, {
      caseId: 'MSSQL-009',
      dialect: MS,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: null,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '`CREATE PROC` 简写与 `CREATE PROCEDURE` 走同一条批级例程规则（体内 5 个分号'
        + '不切分、GO 终止）；`SELECT @v = col` 赋值形态、`ISNULL` 函数、`N\'空\'` Unicode'
        + '字符串、OUTPUT 形参/实参变量 token 均正确。'
        + '记录：`user_id` 命中并集 predefined 表（仅颜色偏差）。',
    })
  })
})

// ─── MSSQL-RECOVERY-001：错误块由下一批次恢复 ──────────────────

describe('MSSQL-RECOVERY-001 GO 是强恢复边界', () => {
  const SQL = [
    'CREATE OR ALTER PROCEDURE dbo.Broken',
    'AS',
    'BEGIN',
    '  IF 1 = 1',
    '  BEGIN',
    "    SELECT 'missing END';",
    'END;',
    'GO',
    "SELECT 'must recover in next batch';",
    'GO',
  ].join('\n')

  it('第一批次保留原样（块不平衡不自动补全），第二批次正常独立', () => {
    const r = split(MS, SQL)
    expect(r.texts).toHaveLength(2)
    expect(r.statements.map(s => s.terminator)).toEqual(['GO', ';'])
    expect(r.texts[0].startsWith('CREATE OR ALTER PROCEDURE dbo.Broken')).toBe(true)
    // 规范 §九：不得先自动修复再测试——切分器绝不能替用户补上缺失的 END
    const added = r.texts[0].match(/\bEND\b/g) ?? []
    expect(added).toHaveLength(2) // 原文就只有 `END;` ×1 与 `BEGIN...END` 的那 1 个
    expect(r.texts[1]).toBe("SELECT 'must recover in next batch'")
  })

  it('GO 之后的批次高亮与词法状态完全恢复', () => {
    const lines = tk.script(SQL)
    expect(lines).toHaveLength(SQL.split('\n').length)
    const toks = tk.flat(SQL)
    const [from, to] = rangeOf(SQL, "'must recover in next batch'")
    expect(rangeIsAll(toks, from, to, 'string')).toBe(true)
    expect(semanticFor(tk.line("SELECT 'must recover in next batch';"), 'SELECT', 0)).toBe('keyword')
  })

  it('切分幂等，没有空 token 类型', () => {
    expect(splitIsDeterministic(MS, SQL)).toBe(true)
    expectNoEmptyTokenType(SQL)
  })

  it('记录 CASE', async () => {
    const diags = await diagnose(SQL, MS)
    const r = split(MS, SQL)
    recordCase(SUITE, {
      caseId: 'MSSQL-RECOVERY-001',
      dialect: MS,
      tokenizationPassed: true,
      statementSplitPassed: true,
      syntaxValidationPassed: null,
      syntaxValidationSkipReason: NO_GRAMMAR,
      incrementalRecoveryPassed: true,
      diagnostics: diags,
      statementCount: r.texts.length,
      statementRanges: r.ranges,
      notes: '块不平衡的过程原样保留（不自动补 END，规范 §九）；`GO` 是强恢复边界，'
        + '下一批次的高亮、词法状态与切分全部恢复正常。'
        + '注：L4 未介入（无 T-SQL grammar），"第一批次块不平衡"目前不产出诊断，'
        + '这是已知缺口而非通过。',
    })
  })
})

