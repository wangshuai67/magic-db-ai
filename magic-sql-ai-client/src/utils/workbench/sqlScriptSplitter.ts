/**
 * 方言感知的 SQL 脚本切分器（带偏移量）。
 *
 * 与已有 `utils/sqlAnalysis.ts#splitStatements` 的关系：那个是方言无关的、只认 `;` 和
 * MySQL `DELIMITER` 的轻量版，返回纯字符串；这里是**对齐后端 `SqlScriptSplitter.java`
 * 状态机**的完整版，额外返回每条语句在源串中的 `start/end` 偏移与分隔符位置——
 * 编辑器要靠偏移做「执行光标所在语句」高亮、错误定位与增量重解析，只有字符串不够用。
 *
 * 设计要点：
 * 1. **不做 CRLF 归一化**。偏移量必须能直接喂给 Monaco/原始文本，归一化会整体错位；
 *    因此 `\r\n` 在扫描时按行尾处理，`\r` 视作空白。
 * 2. **方言词法能力直接按 dbType 映射，而不是复用 `resolveSqlDialect`**。切分结果必须与后端
 *    逐字节一致（前端切 3 条、后端切 2 条会导致「执行了没看见的语句」），所以 DELIMITER、
 *    反斜杠字符串、反引号与 `#` 注释分别设开关，不能把 MySQL 协议能力打包继承。
 * 3. SQL Server `[...]` 括号标识符与 PostgreSQL 嵌套块注释仍由各自家族独立控制。
 */

/** 语句切片。`text` 不含分隔符；`raw` 含前导空白与分隔符。 */
export interface SqlStatementSlice {
  /** 从 0 开始的语句序号（含被保留的空语句） */
  index: number
  /** 去掉首尾空白、且不含结尾分隔符的语句文本 */
  text: string
  /** `text` 首字符在源串中的偏移 */
  start: number
  /** `text` 末字符的下一位偏移（左闭右开） */
  end: number
  /** 结束该语句的分隔符原文；EOF 收尾时为空串 */
  terminator: string
  /** 分隔符起始偏移；无分隔符时为 -1 */
  terminatorStart: number
  /** 分隔符结束偏移（左闭右开）；无分隔符时为 -1 */
  terminatorEnd: number
  /** 恒为 false：本切分器产出的 `text` 从不包含分隔符。供用例显式断言契约。 */
  includesTerminator: false
  /** 该语句生效时的语句分隔符（MySQL `DELIMITER` 改过则为新值） */
  delimiter: string
  /** 含前导空白与结尾分隔符的原始片段 */
  raw: string
  /** `raw` 起始偏移 */
  rawStart: number
  /** `raw` 结束偏移（左闭右开） */
  rawEnd: number
  /** 是否为空语句（如 `;;` 中间那条），仅在 keepEmptyStatements 时出现 */
  empty: boolean
  /**
   * SQL Server `GO n` 的重复次数。
   *
   * 只在该语句由 `GO` 终止且带计数时为 >1，其余一律 1。**切分器不做重复展开**——
   * 展开是客户端执行策略（要不要真跑 3 次由执行层决定），切分层只负责把次数原样报上来，
   * 否则同一段脚本"切一次"和"执行一次"的语义就绑死了。
   */
  batchCount: number
}

/**
 * **客户端专有区域**：不是 SQL、不能交给 JDBC 的那些行。
 *
 * 目前三类：psql 的 `COPY ... FROM STDIN` 数据区与行首反斜杠元命令，SQL*Plus 的客户端
 * 命令（`DEFINE` / `VARIABLE` / `PRINT` …）。
 *
 * 之所以要单独识别而不是放着不管：这些行里常含 `;`、`--`、引号
 * （`2\ttext with ; and -- markers`、`\echo 'running migration; -- not SQL'`），按 SQL 扫
 * 会在中间切一刀，还会把紧随其后的真 SQL 吞进同一条里。**相邻 SQL 被破坏**比
 * "不支持客户端命令"严重得多——用例规范对这两处的底线也正是「可标为不支持但不能破坏相邻 SQL」。
 */
export interface SqlClientRegion {
  /**
   * - `copyData` —— `COPY..FROM STDIN;` 与独占行 `\.` 之间的数据区（psql）
   * - `metaCommand` —— 行首 `\x` 元命令（psql）
   * - `sqlplusCommand` —— 整行 SQL*Plus 客户端命令（Oracle）
   * - `sqlcmdCommand` —— 行首 `:setvar` / `:r` / `:out` 等 sqlcmd 命令（SQL Server）
   */
  kind: 'copyData' | 'metaCommand' | 'sqlplusCommand' | 'sqlcmdCommand'
  /** 区域起始偏移 */
  start: number
  /** 区域结束偏移（左闭右开，copyData 含收尾的 `\.` 行） */
  end: number
  /** 区域原文 */
  text: string
}

/**
 * 语句正文里的替换变量出现位置。
 *
 * 两种形态：SQL*Plus 的 `&name` / `&&name` / `&name.`（Oracle 系），sqlcmd 的
 * `$(name)`（SQL Server 系）。**只报告不展开**：展开需要客户端的变量表，切分器手里没有，
 * 硬猜出来的值发到数据库比原样发过去更危险。
 */
export interface SqlSubstitution {
  /** 起始偏移 */
  start: number
  /** 结束偏移（左闭右开，含 `&` 与可选的收尾 `.`） */
  end: number
  /** 原文，如 `&table_name` 或 `$(DatabaseName)` */
  text: string
  /** 变量名（去掉 `&`/`&&` 与收尾 `.`，或 `$(` `)`） */
  name: string
  /** 所属语句在 `statements` 中的下标；-1 表示落在客户端命令行等非语句区域 */
  statementIndex: number
}

/** `DELIMITER` 指令出现的位置，供用例断言指令行未被当成语句。 */
export interface SqlDelimiterDirective {
  /** 指令行起始偏移 */
  start: number
  /** 指令行结束偏移（不含换行） */
  end: number
  /** 指令设定的新分隔符 */
  delimiter: string
}

export interface SqlSplitResult {
  statements: SqlStatementSlice[]
  /** 命中的方言家族，便于用例断言「用了哪套规则」而不是黑盒比对 */
  dialect: SqlSplitDialect
  /** 扫描结束时仍未闭合的状态，供增量恢复用例断言 */
  unterminated: SqlUnterminatedState | null
  /** 脚本中出现过的 `DELIMITER` 指令 */
  directives: SqlDelimiterDirective[]
  /** 识别出的客户端专有区域（psql 数据区/元命令、SQL*Plus 命令），不产出语句；空数组表示没有 */
  clientRegions: SqlClientRegion[]
  /** Oracle 系在语句正文里出现的 SQL*Plus 替换变量（`&name`），仅报告不展开 */
  substitutions: SqlSubstitution[]
  /** 是否走了「整脚本视作一条」的例程兜底分支 */
  wholeScriptAsSingle: boolean
}

/** 扫描结束时未闭合的词法状态。null 表示脚本词法完整。 */
export type SqlUnterminatedState =
  | 'singleQuote'
  | 'doubleQuote'
  | 'backtick'
  | 'bracket'
  | 'blockComment'
  | 'dollarQuote'

/** 切分方言家族。与后端 `SqlScriptSplitter` 的家族判定一一对应。 */
export interface SqlSplitDialect {
  /** 归一后的 dbType（大写） */
  dbType: string
  /** MySQL 协议系；具体词法能力必须看下面的独立开关，不能据此开启 DELIMITER。 */
  mysqlFamily: boolean
  /** 是否识别并应用 MySQL 客户端的 `DELIMITER` 指令。 */
  delimiterDirectives: boolean
  /** 是否仅剥离不受支持的 `DELIMITER` 指令行，不改变当前分隔符。 */
  stripDelimiterDirectives: boolean
  /** 单引号字符串是否支持反斜杠转义。 */
  backslashEscapes: boolean
  /** 是否识别 `#` 行注释。 */
  hashComments: boolean
  /** 是否识别反引号标识符。 */
  backtickIdentifiers: boolean
  /** PostgreSQL 系：支持 dollar-quote、嵌套块注释 */
  postgresFamily: boolean
  /** Oracle 系：独占行 `/` 终止语句、PL/SQL 块内分号不切分 */
  oracleFamily: boolean
  /** SQL Server 系：独占行 `GO` 分批、`[...]` 括号标识符 */
  goBatchFamily: boolean
}

export interface SqlSplitOptions {
  /** 保留空语句（`;;` 之间那条）。默认 false，与后端一致。 */
  keepEmptyStatements?: boolean
}

const DELIMITER_DIRECTIVE = /^[ \t]*DELIMITER[ \t]+(\S.*?)[ \t]*$/i
const ROUTINE_HEADER =
  /^\s*CREATE\s+(OR\s+REPLACE\s+)?(DEFINER\s*=\s*\S+\s+)?(PROCEDURE|FUNCTION|TRIGGER)\b/i
/** Oracle PL/SQL 块起始：匿名块 DECLARE/BEGIN 或具名 CREATE ... PROCEDURE/FUNCTION/... */
const PLSQL_BLOCK_START =
  /^\s*(DECLARE|BEGIN|CREATE\s+(OR\s+REPLACE\s+)?(EDITIONABLE\s+|NONEDITIONABLE\s+)?(PROCEDURE|FUNCTION|TRIGGER|PACKAGE|TYPE))\b/i

/** 归一 dbType 到切分方言家族。判定逻辑与后端逐条对齐，不要改成走 resolveSqlDialect。 */
export function resolveSplitDialect(dbType?: string | null): SqlSplitDialect {
  const upper = (dbType ?? '').toUpperCase()
  const normalized = upper.replace(/[\s_-]+/g, '')
  const delimiterDirectives = [
    'MYSQL', 'MARIADB', 'TIDB', 'OCEANBASE', 'GOLDENDB', 'TDSQL', 'POLARDB', 'GREATSQL',
    'SINGLESTORE',
    // Percona and Aurora MySQL are wire-identical to MySQL, including client DELIMITER scripts.
    'PERCONA', 'AURORAMYSQL',
  ].includes(normalized)
  const stripDelimiterDirectives = ['SELECTDB', 'MANTICORE', 'MANTICORESEARCH'].includes(normalized)
  const mysqlFamily = delimiterDirectives || [
    'DORIS', 'STARROCKS', 'SELECTDB',
    // MatrixOne / GreptimeDB speak the MySQL protocol but are unverified for client directives.
    'MATRIXONE', 'GREPTIMEDB',
  ].includes(normalized)
  const backslashEscapes = delimiterDirectives || stripDelimiterDirectives
  return {
    dbType: upper,
    mysqlFamily,
    delimiterDirectives,
    stripDelimiterDirectives,
    backslashEscapes,
    hashComments: delimiterDirectives,
    backtickIdentifiers: mysqlFamily || [
      'IOTDB', 'APACHEIOTDB', 'MANTICORE', 'MANTICORESEARCH', 'SPARK', 'APACHESPARK',
    ].includes(normalized),
    postgresFamily:
      upper.includes('POSTGRES') || upper.includes('OPENGAUSS')
      || upper.includes('GAUSS') || upper.includes('KINGBASE')
      || upper.includes('COCKROACH')
      || ['CLOUDBERRY', 'APACHECLOUDBERRY', 'KWDB', 'YUGABYTEDB', 'ALLOYDB',
        'HIGHGO', 'VASTBASE',
        'TIMESCALEDB', 'EDB', 'NEON', 'SUPABASE',
        'RISINGWAVE', 'MATERIALIZE', 'CRATEDB'].includes(normalized),
    // Oracle、OceanBase Oracle、DM / DAMENG 只走 PL/SQL 词法，不继承 MySQL 客户端指令。
    oracleFamily: upper.includes('ORACLE') || upper === 'DM' || upper.includes('DAMENG'),
    goBatchFamily:
      upper.includes('SQLSERVER') || upper.includes('MSSQL') || upper.includes('SYBASE')
      || ['AZURESQL', 'AZURESYNAPSE', 'BABELFISH'].includes(normalized),
  }
}

function isSpace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v'
}

function isWordChar(ch: string): boolean {
  return /[0-9A-Za-z_]/.test(ch)
}

/**
 * psql 元命令行：行首（可含缩进）单个反斜杠 + 字母。
 *
 * 排除 `\\`（转义反斜杠）避免把续行误当命令。这条只对 PG 系开，其它方言的行首反斜杠
 * 没有这个含义（规范 §十三.1 要求方言规则不取并集）。
 */
const PSQL_META_COMMAND = /^[ \t]*\\[A-Za-z?!]/
/** `COPY ... FROM STDIN`（可带 WITH 选项）。匹配到就说明后面跟着数据区。 */
const COPY_FROM_STDIN = /^\s*COPY\b[\s\S]*\bFROM\s+STDIN\b/i

/**
 * SQL*Plus 客户端命令行（Oracle 系）。整行由客户端消费，**不发给数据库**。
 *
 * 这里是**保守白名单**，不是 SQL*Plus 全集。入选标准只有一条：这个词开头的行绝不可能是
 * 合法 SQL / PL/SQL 的开头。所以刻意**不收**这些：
 *   - `CONNECT` —— 与层次查询的 `CONNECT BY` 撞（ORACLE-008 自己就有一条）
 *   - `START` —— 与 `START WITH` 撞
 *   - `EXIT` / `QUIT` —— PL/SQL 块里 `EXIT WHEN ...` 是循环退出语句
 *   - `RUN` / `EDIT` / `LIST` —— 收益低，误伤风险不为零
 * 宁可漏认（那条被当 SQL 发出去、数据库报错，用户看得见），也不能误认
 * （真 SQL 被静默吞掉，是规范 §九 明令禁止的那类"看着跑了其实没跑"）。
 *
 * `PRINT result` / `VARIABLE result NUMBER` 这类**没有结尾分号**，不识别的话会和紧随其后的
 * 真 SELECT 粘成一条 —— 这正是要处理它的理由。
 */
const SQLPLUS_COMMAND =
  /^[ \t]*(DEF(?:INE)?|UNDEF(?:INE)?|VAR(?:IABLE)?|PRINT|PROMPT|ACCEPT|SPOOL|COL(?:UMN)?|TTITLE|BTITLE|SHOW|WHENEVER|PAUSE|CLEAR|TIMING|STORE|SAVE|HOST|DESC(?:RIBE)?|REM(?:ARK)?|SET)\b[ \t]*(.*)$/i

/**
 * `SET` 单独多一道闸：SQL*Plus 的 `SET LINESIZE 200` 与 SQL 的 `SET ROLE x` / `SET id = 1`
 * 同形。带 `=` 的一律当 SQL 放过（SQL*Plus 的 SET 不用等号）。
 */
const SQLPLUS_SET_LIKE_SQL = /=/

/**
 * SQL*Plus 替换变量：`&name` / `&&name` / `&name.`。
 *
 * 规范 ORACLE-008 要求"替换变量单独识别"。识别而不展开：展开需要 DEFINE 的值和交互输入，
 * 属于 SQL*Plus 的活；切分器只负责报告位置，让上层能提示"这条含未展开的替换变量"。
 * Oracle 里 `&` 不是二元操作符，所以行内出现 `&字母` 基本只有这一种解释。
 */
const SQLPLUS_SUBSTITUTION = /&&?[A-Za-z_][A-Za-z0-9_$#]*\.?/g

/**
 * SQL Server 批分隔符 `GO`，可带重复次数 `GO 3`，可带行尾注释 `GO -- comment`。
 *
 * 计数形态必须单独认：不认的话 `GO 3` 会当普通内容留在缓冲里，和下一条 SQL 粘成
 * `GO 3\nSELECT 1` 一起发给服务器 —— T-SQL 没有 `GO` 语句，整条直接语法错误
 * （实测就是这个结果）。`GO` 本身是客户端命令而不是 T-SQL 关键字，这也是它只能整行判定的原因。
 */
const GO_BATCH_SEPARATOR = /^[ \t]*(GO)(?:[ \t]+(\d+))?[ \t]*(?:--.*)?$/i

/**
 * sqlcmd 客户端命令行（SQL Server 系）：行首 `:` + 命令词。
 *
 * 与 psql 元命令、SQL*Plus 命令同一套理由：`:r .\seed-data.sql` / `:out .\x.txt` 没有分号，
 * 不识别就会和下一条真 SQL 粘成一条（实测 `:r ... ~ :out ... ~ SELECT DB_NAME()` 被当成一条）。
 *
 * 同样是保守白名单。T-SQL 的标签是 `label:`（冒号在**后**），所以"行首冒号"这个形状本身
 * 就不与 T-SQL 冲突；仍然限定命令词清单，避免把 `:` 开头的怪异输入一律吞掉。
 */
const SQLCMD_COMMAND =
  /^[ \t]*:(setvar|r|out|error|connect|on\s+error|exit|quit|help|list|listvar|serverlist|ed|reset|perftrace|xml|--)\b/i

/** sqlcmd 替换变量 `$(name)`。识别而不展开，理由同 SQL*Plus 的 `&name`。 */
const SQLCMD_SUBSTITUTION = /\$\(([A-Za-z_][A-Za-z0-9_]*)\)/g

/**
 * T-SQL 批级例程头：这类对象必须**独占一个批次**，批内分号不切分。
 *
 * 不这么做的后果是实测出来的：`CREATE OR ALTER PROCEDURE ... BEGIN ... SELECT 'x'; END;` 会被
 * body 里的分号切成 `CREATE ... SELECT 'x'` + 裸 `END` 两条，第一条缺 END、第二条是孤立的
 * `END` —— 两条都必然报错，而用户脚本本身是合法的。SSMS 的语义是「`GO` 之间是一个批」，
 * `CREATE PROCEDURE` 又必须是批内唯一语句，所以批级例程一旦开始，直到 `GO` 或脚本结束
 * 都属于同一条。`PROC` 是 `PROCEDURE` 的合法简写（用例 MSSQL-009）。
 */
const TSQL_BATCH_ROUTINE =
  /^\s*(CREATE|ALTER)\s+(OR\s+ALTER\s+)?(PROC(?:EDURE)?|FUNCTION|TRIGGER|VIEW)\b/i

/**
 * 找 `COPY ... FROM STDIN` 数据区的结束位置（含收尾的 `\.` 行）。
 *
 * 找不到 `\.` 时返回 src.length —— psql 的行为也是一直读到输入结束，
 * 这样至少不会把数据当 SQL 发出去。
 */
function findCopyDataEnd(src: string, from: number): number {
  let pos = from
  // 分隔符后紧跟的换行属于 COPY 语句那一行，跳过它再开始按行找
  if (src[pos] === '\r') pos++
  if (src[pos] === '\n') pos++
  while (pos < src.length) {
    const { text: line, end } = lineAt(src, pos)
    if (line.trim() === '\\.') return end < src.length ? end + 1 : end
    pos = end < src.length ? end + 1 : end
  }
  return src.length
}

/**
 * 把 `text` 里的替换变量按 `base` 偏移记进 `out`。
 *
 * `text` 只应是**已确认处于纯净词法状态**的片段（不在字符串/注释/q-string 里）——
 * 判断由调用方负责，这里只做正则提取。`style` 决定认哪一种语法，不取并集：
 * `$(x)` 在 Oracle 里没有含义，`&x` 在 T-SQL 里是按位与。
 */
function collectSubstitutions(
  text: string,
  base: number,
  statementIndex: number,
  out: SqlSubstitution[],
  style: 'sqlplus' | 'sqlcmd' = 'sqlplus',
): void {
  const re = style === 'sqlcmd' ? SQLCMD_SUBSTITUTION : SQLPLUS_SUBSTITUTION
  re.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const raw = m[0]
    out.push({
      start: base + m.index,
      end: base + m.index + raw.length,
      text: raw,
      name: style === 'sqlcmd' ? m[1] : raw.replace(/^&&?/, '').replace(/\.$/, ''),
      statementIndex,
    })
  }
}

/** 读 dollar-quote 起始标签（`$$` 或 `$tag$`）。不是合法标签时返回 null。 */
function readDollarQuoteTag(src: string, start: number): string | null {
  if (src[start] !== '$') return null
  let i = start + 1
  while (i < src.length) {
    const ch = src[i]
    if (ch === '$') return src.slice(start, i + 1)
    if (!isWordChar(ch)) return null
    i++
  }
  return null
}

/** 取 [from, 行尾) 的内容与行尾偏移（不含换行符本身）。 */
function lineAt(src: string, from: number): { text: string, end: number } {
  let end = src.indexOf('\n', from)
  if (end < 0) end = src.length
  let text = src.slice(from, end)
  if (text.endsWith('\r')) text = text.slice(0, -1)
  return { text, end }
}

/** 收缩 [from, to) 两端空白，返回内容区间。 */
function trimRange(src: string, from: number, to: number): [number, number] {
  let s = from
  let e = to
  while (s < e && isSpace(src[s])) s++
  while (e > s && isSpace(src[e - 1])) e--
  return [s, e]
}

/**
 * 把脚本切成带偏移的语句列表。
 *
 * @param dbType 数据源类型（大小写不敏感，可为空 → 通用规则）
 * @param sql    原始脚本（**不会**被 CRLF 归一化，偏移量对原串有效）
 */
export function splitSqlScript(
  dbType: string | null | undefined,
  sql: string | null | undefined,
  options: SqlSplitOptions = {},
): SqlSplitResult {
  const src = sql ?? ''
  const dialect = resolveSplitDialect(dbType)
  const keepEmpty = options.keepEmptyStatements === true
  const statements: SqlStatementSlice[] = []
  const directives: SqlDelimiterDirective[] = []
  const clientRegions: SqlClientRegion[] = []
  const substitutions: SqlSubstitution[] = []

  if (src.trim() === '') {
    return {
      statements, dialect, unterminated: null, directives, clientRegions, substitutions,
      wholeScriptAsSingle: false,
    }
  }

  // 整脚本视作一条：MySQL 系（或通用档）没写 DELIMITER 的 CREATE PROCEDURE/FUNCTION/TRIGGER，
  // 过程体内的分号无法与顶层分号区分，切开必然打碎。
  // PG 走 dollar-quote、Oracle 走 PL/SQL 块、SQL Server 走 `GO` + 批级例程，都不需要这个兜底。
  //
  // SQL Server 必须排除掉：它有 `GO` 这个明确的批边界，兜底会把 `CREATE PROCEDURE … GO
  // DECLARE @msg …` 整段（含 `GO` 行）当成一条发给服务器，而 T-SQL 里没有 `GO` 语句。
  const hasDelimiterDirective = dialect.delimiterDirectives && /\bDELIMITER\b/i.test(src)
  if (!hasDelimiterDirective && !dialect.postgresFamily && !dialect.oracleFamily
    && !dialect.goBatchFamily
    && ROUTINE_HEADER.test(src) && /\bBEGIN\b/i.test(src)) {
    const [s, rawEnd] = trimRange(src, 0, src.length)
    let end = rawEnd
    let terminator = ''
    let terminatorStart = -1
    let terminatorEnd = -1
    if (src[end - 1] === ';') {
      terminator = ';'
      terminatorStart = end - 1
      terminatorEnd = end
      end = trimRange(src, s, end - 1)[1]
    }
    statements.push({
      index: 0, text: src.slice(s, end), start: s, end,
      terminator, terminatorStart, terminatorEnd, includesTerminator: false,
      delimiter: ';', raw: src.slice(s, rawEnd), rawStart: s, rawEnd, empty: false,
      batchCount: 1,
    })
    return {
      statements, dialect, unterminated: null, directives, clientRegions, substitutions,
      wholeScriptAsSingle: true,
    }
  }

  return scanSplit(src, dialect, keepEmpty, statements, directives, clientRegions, substitutions)
}
/**
 * 逐字符状态机。
 *
 * **方言规则按独立开关启用，不取并集**（用例规范 §十三.1）：反引号只对显式声明的方言生效
 * （MySQL 协议系、Manticore、IoTDB、Spark），`[...]` 只对 SQL Server 系、dollar-quote
 * 只对 PG 系、`q'..'` 只对 Oracle 系生效。
 * 未知 dbType 落到通用档：只认 `;` / `--` / `/* *`+`/` / `'...'`（`''` 转义）/ `"..."`（`""` 转义）。
 */
function scanSplit(
  src: string,
  dialect: SqlSplitDialect,
  keepEmpty: boolean,
  statements: SqlStatementSlice[],
  directives: SqlDelimiterDirective[],
  clientRegions: SqlClientRegion[],
  substitutions: SqlSubstitution[],
): SqlSplitResult {
  let inSingle = false
  let inDouble = false
  let inBacktick = false
  let inBracket = false
  let inLineComment = false
  let blockCommentDepth = 0
  let dollarTag: string | null = null
  let quoteEnd: string | null = null // Oracle q'[..]' 的收尾串
  let backslashInString = false      // 当前字符串是否启用反斜杠转义
  let inPlsqlBlock = false
  /** T-SQL 批级例程（CREATE PROCEDURE / FUNCTION / TRIGGER / VIEW）内：分号不切分，等 `GO` */
  let inTsqlRoutine = false
  let statementStarted = false
  let delimiter = ';'

  let rawStart = 0
  let i = 0
  let lineStart = 0

  const clean = () =>
    !inSingle && !inDouble && !inBacktick && !inBracket
    && !inLineComment && blockCommentDepth === 0 && dollarTag === null

  function push(
    contentEnd: number, terminator: string, tStart: number, tEnd: number, rawEnd: number,
    batchCount = 1,
  ) {
    const [s, e] = trimRange(src, rawStart, contentEnd)
    const empty = s >= e
    if (empty && !keepEmpty) {
      rawStart = rawEnd
      return
    }
    statements.push({
      batchCount,
      index: statements.length,
      text: src.slice(s, e),
      start: empty ? rawStart : s,
      end: empty ? rawStart : e,
      terminator,
      terminatorStart: tStart,
      terminatorEnd: tEnd,
      includesTerminator: false,
      delimiter,
      raw: src.slice(rawStart, rawEnd),
      rawStart,
      rawEnd,
      empty,
    })
    rawStart = rawEnd
  }

  while (i < src.length) {
    const c = src[i]

    // ── 行级指令 / 终止符：仅在纯净状态下的独占行生效 ──
    if (i === lineStart && clean()) {
      const { text: line, end: lineEnd } = lineAt(src, i)
      const trimmed = line.trim()
      const nextLine = lineEnd < src.length ? lineEnd + 1 : lineEnd

      if (dialect.delimiterDirectives || dialect.stripDelimiterDirectives) {
        const m = DELIMITER_DIRECTIVE.exec(line)
        if (m) {
          // 指令行本身不属于任何语句：先把已累积内容作为一条刷出（正常脚本里这里是空的）。
          // SelectDB/Manticore 仅剥离客户端指令，不应用其分隔符，和后端保持一致。
          if (src.slice(rawStart, i).trim() !== '') push(i, '', -1, -1, i)
          directives.push({ start: i, end: i + line.length, delimiter: m[1] })
          if (dialect.delimiterDirectives) delimiter = m[1]
          rawStart = nextLine
          i = nextLine
          lineStart = nextLine
          statementStarted = false
          continue
        }
      }
      // psql 元命令（`\set` / `\echo` / `\gset` …）：整行不是 SQL，直接跳过。
      // 不跳的话 `\echo 'running migration; -- not SQL'` 里的引号和分号会污染后面的真 SQL。
      if (dialect.postgresFamily && !statementStarted && PSQL_META_COMMAND.test(line)) {
        if (src.slice(rawStart, i).trim() !== '') push(i, '', -1, -1, i)
        clientRegions.push({ kind: 'metaCommand', start: i, end: i + line.length, text: line })
        rawStart = nextLine
        i = nextLine
        lineStart = nextLine
        continue
      }
      if (dialect.goBatchFamily) {
        const go = GO_BATCH_SEPARATOR.exec(line)
        if (go) {
          // 终止符取原文里 `GO`（含可选计数）那一段，行尾注释不算分隔符的一部分
          const goWord = go[1]
          const tStart = i + line.indexOf(goWord)
          const count = go[2] ? Number(go[2]) : 1
          const tEnd = go[2]
            ? i + line.indexOf(go[2], tStart - i) + go[2].length
            : tStart + goWord.length
          const before = statements.length
          push(i, src.slice(tStart, tEnd), tStart, tEnd, nextLine, count)
          // `PRINT 'x';` + `GO 3`：分号已经把语句刷出去了，`GO` 这轮缓冲是空的、被丢弃，
          // 计数会跟着丢。这里补回到它要重复的那条上。
          // 已知近似：一个批里有多条语句时（`SELECT 1; SELECT 2;` + `GO 3`），T-SQL 重复的是
          // **整批**，而这里只标到最后一条。执行层若要真重复，应按 `GO` 边界回溯整批，
          // 不能只看这一条 —— 记在这里是为了让计数可见，不是为了替执行层做决定。
          if (count > 1 && statements.length === before && statements.length > 0) {
            statements[statements.length - 1].batchCount = count
          }
          inPlsqlBlock = false
          inTsqlRoutine = false
          statementStarted = false
          i = nextLine
          lineStart = nextLine
          continue
        }
      }
      // sqlcmd 客户端命令整行跳过（`:setvar` / `:r` / `:out` …）。这些行没有分号，
      // 不识别就会把紧随其后的真 SQL 吞进同一条（实测 `:r` `:out` `SELECT DB_NAME()` 变成一条）。
      if (dialect.goBatchFamily && !statementStarted && SQLCMD_COMMAND.test(line)) {
        if (src.slice(rawStart, i).trim() !== '') push(i, '', -1, -1, i)
        clientRegions.push({
          kind: 'sqlcmdCommand', start: i, end: i + line.length, text: line,
        })
        collectSubstitutions(line, i, -1, substitutions, 'sqlcmd')
        rawStart = nextLine
        i = nextLine
        lineStart = nextLine
        continue
      }
      if (dialect.oracleFamily && trimmed === '/') {
        const tStart = i + line.indexOf('/')
        push(i, '/', tStart, tStart + 1, nextLine)
        inPlsqlBlock = false
        statementStarted = false
        i = nextLine
        lineStart = nextLine
        continue
      }
      // SQL*Plus 客户端命令整行跳过。与 psql 元命令同一套理由：`PRINT result` 没有分号，
      // 不识别就会和下一条真 SELECT 粘成一条；`PROMPT don't run; -- x` 里的引号和分号还会
      // 继续污染后面。只在**语句尚未开始**时判定，避免把 PL/SQL 块内部的行误当客户端命令。
      if (dialect.oracleFamily && !statementStarted && !inPlsqlBlock) {
        const m = SQLPLUS_COMMAND.exec(line)
        const isSet = m !== null && /^SET$/i.test(m[1])
        if (m && !(isSet && SQLPLUS_SET_LIKE_SQL.test(m[2] ?? ''))) {
          if (src.slice(rawStart, i).trim() !== '') push(i, '', -1, -1, i)
          clientRegions.push({
            kind: 'sqlplusCommand', start: i, end: i + line.length, text: line,
          })
          collectSubstitutions(line, i, -1, substitutions)
          rawStart = nextLine
          i = nextLine
          lineStart = nextLine
          continue
        }
      }
    }

    if (c === '\n') {
      inLineComment = false
      i++
      lineStart = i
      continue
    }

    // ── 词法状态 ──
    if (dollarTag !== null) {
      if (src.startsWith(dollarTag, i)) {
        i += dollarTag.length
        dollarTag = null
      } else {
        i++
      }
      continue
    }
    if (quoteEnd !== null) {
      if (src.startsWith(quoteEnd, i)) {
        i += quoteEnd.length
        quoteEnd = null
      } else {
        i++
      }
      continue
    }
    if (inLineComment) { i++; continue }
    if (blockCommentDepth > 0) {
      if (dialect.postgresFamily && c === '/' && src[i + 1] === '*') {
        blockCommentDepth++ // PG 块注释可嵌套
        i += 2
        continue
      }
      if (c === '*' && src[i + 1] === '/') {
        blockCommentDepth--
        i += 2
        continue
      }
      i++
      continue
    }
    if (inSingle) {
      if (backslashInString && c === '\\' && i + 1 < src.length) { i += 2; continue }
      if (c === '\'') {
        if (src[i + 1] === '\'') { i += 2; continue } // '' 双写转义
        inSingle = false
        backslashInString = false
      }
      i++
      continue
    }
    if (inDouble) {
      if (c === '"') {
        if (src[i + 1] === '"') { i += 2; continue } // "" 双写转义（标准标识符）
        inDouble = false
      }
      i++
      continue
    }
    if (inBacktick) {
      if (c === '`') {
        if (src[i + 1] === '`') { i += 2; continue } // `` 双写转义（MySQL）
        inBacktick = false
      }
      i++
      continue
    }
    if (inBracket) {
      if (c === ']') {
        if (src[i + 1] === ']') { i += 2; continue } // ]] 双写转义（SQL Server）
        inBracket = false
      }
      // 括号标识符**内部**也要认 sqlcmd 变量：`USE [$(DatabaseName)];` 是官方写法，
      // 变量正是拿来当对象名的。这里是括号内，`;` 之类不参与切分，认它只多产出一条报告。
      else if (c === '$' && src[i + 1] === '(') {
        SQLCMD_SUBSTITUTION.lastIndex = 0
        const m = SQLCMD_SUBSTITUTION.exec(src.slice(i, lineAt(src, i).end))
        if (m && m.index === 0) {
          collectSubstitutions(m[0], i, -1, substitutions, 'sqlcmd')
          i += m[0].length
          continue
        }
      }
      i++
      continue
    }

    // ── 注释起始：必须排在「语句已开始」标记之前 ──
    // 注释不算语句内容。放在后面的话，`-- 注释\nBEGIN ... END;\n/` 里第一个非空字符是 `-`，
    // 语句被判为"已开始"，等真正的 `BEGIN` 出现时 PL/SQL 块探测（只在语句首字符处做）
    // 已经错过时机 —— 块内分号照切，一个 PL/SQL 块被劈成两半（用例 ORACLE-003）。
    if (c === '-' && src[i + 1] === '-') { inLineComment = true; i += 2; continue }
    if (dialect.hashComments && c === '#') { inLineComment = true; i++; continue }
    if (c === '/' && src[i + 1] === '*') { blockCommentDepth = 1; i += 2; continue }

    // ── 纯净上下文 ──
    if (!statementStarted && !isSpace(c)) {
      statementStarted = true
      if (dialect.oracleFamily && PLSQL_BLOCK_START.test(src.slice(i, lineAt(src, i).end))) {
        inPlsqlBlock = true
      }
      // T-SQL 批级例程：只在**语句首字符**处判定（与 PL/SQL 块同一时机）。
      // 判定窗口取到行尾就够：`CREATE OR ALTER PROCEDURE dbo.X` 这些词都在同一行。
      if (dialect.goBatchFamily && !inTsqlRoutine
        && TSQL_BATCH_ROUTINE.test(src.slice(i, lineAt(src, i).end))) {
        inTsqlRoutine = true
      }
    }

    // 语句分隔符（默认 `;`，MySQL DELIMITER 可改）
    if (delimiter && src.startsWith(delimiter, i)) {
      if (dialect.oracleFamily && inPlsqlBlock && delimiter === ';') {
        i += delimiter.length // PL/SQL 块内分号不切分
        continue
      }
      if (dialect.goBatchFamily && inTsqlRoutine && delimiter === ';') {
        i += delimiter.length // 批级例程内分号不切分，等 `GO`（或脚本结束）
        continue
      }
      const tEnd = i + delimiter.length
      const justPushed = statements.length
      push(i, delimiter, i, tEnd, tEnd)
      statementStarted = false
      i = tEnd
      // psql `COPY ... FROM STDIN;` 之后是数据区，直到独占行 `\.`。整段不是 SQL：
      // 数据行里的 `;` / `--` / 引号一律不解析，否则会在数据中间切一刀并吞掉后面的真 SQL。
      if (dialect.postgresFamily && statements.length > justPushed
        && COPY_FROM_STDIN.test(statements[statements.length - 1].text)) {
        const dataStart = i
        const end = findCopyDataEnd(src, i)
        if (end > dataStart) {
          clientRegions.push({
            kind: 'copyData', start: dataStart, end, text: src.slice(dataStart, end),
          })
          rawStart = end
          i = end
          lineStart = end
        }
      }
      continue
    }

    if (dialect.postgresFamily) {
      const tag = readDollarQuoteTag(src, i)
      if (tag !== null) { dollarTag = tag; i += tag.length; continue }
    }
    if (dialect.oracleFamily && (c === 'q' || c === 'Q') && src[i + 1] === '\''
      && !isWordChar(src[i - 1] ?? '')) {
      const open = src[i + 2]
      if (open !== undefined) {
        const close = open === '(' ? ')' : open === '[' ? ']' : open === '{' ? '}' : open === '<' ? '>' : open
        quoteEnd = close + '\''
        i += 3
        continue
      }
    }
    if (c === '\'') {
      inSingle = true
      // MySQL 兼容方言按独立合同开启反斜杠转义；PG 仅 E'' 字符串启用。
      backslashInString = dialect.backslashEscapes
        || (dialect.postgresFamily && /[Ee]/.test(src[i - 1] ?? '') && !isWordChar(src[i - 2] ?? ''))
      i++
      continue
    }
    if (c === '"') { inDouble = true; i++; continue }
    if (dialect.backtickIdentifiers && c === '`') { inBacktick = true; i++; continue }
    if (dialect.goBatchFamily && c === '[') { inBracket = true; i++; continue }
    // 语句正文里的替换变量：只在纯净状态命中，所以 `'&literal'` / `-- &comment` 不会误报。
    // statementIndex 先留 -1，扫完再按偏移归到各自语句（此刻语句还没 push）。
    if (dialect.oracleFamily && c === '&') {
      SQLPLUS_SUBSTITUTION.lastIndex = 0
      const m = SQLPLUS_SUBSTITUTION.exec(src.slice(i, lineAt(src, i).end))
      if (m && m.index === 0) {
        collectSubstitutions(m[0], i, -1, substitutions)
        i += m[0].length
        continue
      }
    }
    if (dialect.goBatchFamily && c === '$' && src[i + 1] === '(') {
      SQLCMD_SUBSTITUTION.lastIndex = 0
      const m = SQLCMD_SUBSTITUTION.exec(src.slice(i, lineAt(src, i).end))
      if (m && m.index === 0) {
        collectSubstitutions(m[0], i, -1, substitutions, 'sqlcmd')
        i += m[0].length
        continue
      }
    }
    i++
  }

  push(src.length, '', -1, -1, src.length)

  // 归属：替换变量落在哪条语句的 raw 区间里就归它。落在客户端命令行的保持 -1。
  for (const sub of substitutions) {
    if (sub.statementIndex !== -1) continue
    const owner = statements.find(s => sub.start >= s.rawStart && sub.end <= s.rawEnd)
    if (owner) sub.statementIndex = owner.index
  }

  const unterminated: SqlUnterminatedState | null =
    dollarTag !== null ? 'dollarQuote'
      : quoteEnd !== null ? 'singleQuote'
        : inSingle ? 'singleQuote'
          : inDouble ? 'doubleQuote'
            : inBacktick ? 'backtick'
              : inBracket ? 'bracket'
                : blockCommentDepth > 0 ? 'blockComment'
                  : null

  return {
    statements, dialect, unterminated, directives, clientRegions, substitutions,
    wholeScriptAsSingle: false,
  }
}

/** 便捷包装：只要语句文本。用于替换方言无关的旧 `splitStatements` 调用点。 */
export function splitSqlScriptTexts(dbType: string | null | undefined, sql: string | null | undefined): string[] {
  return splitSqlScript(dbType, sql).statements.map(s => s.text)
}

/** 找出光标所在语句。命中不到（光标在指令行/纯空白处）返回 null。 */
export function statementAtOffset(result: SqlSplitResult, offset: number): SqlStatementSlice | null {
  for (const s of result.statements) {
    if (offset >= s.rawStart && offset <= s.rawEnd) return s
  }
  return null
}
