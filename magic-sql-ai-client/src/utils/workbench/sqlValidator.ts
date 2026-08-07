import * as monaco from 'monaco-editor'
import type { ParseError } from 'dt-sql-parser'
import { normalizeDbTypeName } from '../dbTypeGuards'

/**
 * SQL syntax validation for the workbench editor.
 *
 * Uses dt-sql-parser's ANTLR-based fault-tolerant parsers to detect syntax
 * errors and surface them as Monaco markers (red squiggles + hover + problems
 * panel). Only MySQL-family and PostgreSQL-family dialects are supported — the
 * library ships no grammar for Oracle / SQL Server, and dialects with diverging
 * syntax (OceanBase / Doris / StarRocks / GaussDB) are deliberately excluded to
 * avoid false positives. Unsupported dialects validate to an empty result and
 * never load a parser.
 *
 * This is syntax validation only, not semantics: `SELECT FORM users` parses
 * clean because `FORM` is a valid identifier/alias. Table/column existence is
 * out of scope.
 *
 * The bundled grammars are stricter than the real servers about non-reserved
 * keywords in identifier positions, so legal SQL like `SELECT * FROM tree`
 * (MySQL) or `SELECT * FROM depth` (PG) would otherwise be squiggled. Those
 * false positives are filtered out — see
 * dropNonReservedKeywordFalsePositives.
 *
 * Parsers are ~3.5 MB each and loaded via dynamic import so they land in their
 * own Vite chunks instead of the main bundle. The first validate() call for a
 * dialect pays a one-time ANTLR ATN deserialization cost (~0.5s); subsequent
 * calls are sub-millisecond. Validation is meant to run debounced and async.
 */

export type SqlDialect = 'mysql' | 'postgresql'

/** Monaco marker owner id — used to set/clear only our syntax diagnostics. */
export const SQL_SYNTAX_MARKER_OWNER = 'sql-syntax'

/**
 * Upper bound on the script size we will parse. Measured cost is roughly linear
 * (~280ms for a 200-statement / 18KB script), and validation runs off the
 * debounce on every edit, so very large scripts are skipped rather than burning
 * CPU on each keystroke. Editing a huge migration file just gets no squiggles.
 */
const MAX_VALIDATE_LENGTH = 100_000

/**
 * Maps a raw dbType to the parser dialect, or null when unsupported.
 * Conservative core set only:
 *  - mysql:      MYSQL / MARIADB / TIDB
 *  - postgresql: POSTGRESQL / OPENGAUSS
 */
export function dialectForDbType(dbType?: string): SqlDialect | null {
  const normalized = normalizeDbTypeName(dbType)
  switch (normalized) {
    case 'MYSQL':
    case 'MARIADB':
    case 'TIDB':
      return 'mysql'
    case 'POSTGRESQL':
    case 'OPENGAUSS':
      return 'postgresql'
    default:
      return null
  }
}

/**
 * MySQL client-side `DELIMITER` directive. It is not server SQL, so the grammar
 * rejects it — and once a custom delimiter is active the parser also mis-splits
 * the procedure body (`END$$` etc). The project supports DELIMITER scripts
 * (see splitStatements in utils/sqlAnalysis), so rather than emit a wall of
 * bogus errors we skip validation for such scripts entirely.
 */
const HAS_DELIMITER_DIRECTIVE = /^\s*DELIMITER\s+\S+\s*$/im

/**
 * MariaDB 10.5+ supports INSERT/REPLACE/DELETE ... RETURNING, which the shared
 * MySQL grammar rejects. Suppress only that specific complaint for MariaDB so a
 * valid statement does not get flagged.
 */
const RETURNING_COMPLAINT = /'RETURNING'/i

/** dt-sql-parser's wording for a statement that simply has not been finished. */
const INCOMPLETE_COMPLAINT = /incomplete/i

/**
 * SQL-92 核心 + MySQL/PG 真正的保留字：这些词裸用在标识符位置时，服务端自己也会报错，
 * 所以永远不参与「误报抑制」。宁多勿少 —— 多收一个词只会少抑制一条误报（还是红波浪线，
 * 与现状一致）；漏收一个词会把真错误吞掉，那是更糟的方向。
 */
const NEVER_SUPPRESS = new Set([
  'ALL', 'ALTER', 'AND', 'ANY', 'AS', 'ASC', 'BETWEEN', 'BOTH', 'BY', 'CASE', 'CAST',
  'CHECK', 'COLLATE', 'COLUMN', 'CONSTRAINT', 'CREATE', 'CROSS', 'CURRENT_DATE',
  'CURRENT_TIME', 'CURRENT_TIMESTAMP', 'CURRENT_USER', 'DEFAULT', 'DELETE', 'DESC',
  'DISTINCT', 'DROP', 'ELSE', 'END', 'EXCEPT', 'EXISTS', 'FALSE', 'FETCH', 'FOR',
  'FOREIGN', 'FROM', 'FULL', 'GRANT', 'GROUP', 'HAVING', 'IN', 'INNER', 'INSERT',
  'INTERSECT', 'INTO', 'IS', 'JOIN', 'LEADING', 'LEFT', 'LIKE', 'LIMIT', 'NOT',
  'NULL', 'ON', 'OR', 'ORDER', 'OUTER', 'PRIMARY', 'RECURSIVE', 'REFERENCES',
  'RENAME', 'REPLACE', 'RIGHT', 'SELECT', 'SET', 'TABLE', 'THEN', 'TO', 'TRAILING',
  'TRUE', 'UNION', 'UNIQUE', 'UPDATE', 'USING', 'VALUES', 'WHEN', 'WHERE', 'WITH',
])

/** 裸标识符形状。带引号的标识符不会触发这类误报，故不必考虑。 */
const BARE_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_$]*$/

/**
 * 每次校验最多做多少次「探针」重解析。每个探针是一次全量 parse，脚本大时成本可观；
 * 误报通常只有几处，超过这个数说明大概率是真错误成片出现，不值得再探。
 */
const MAX_PROBES = 8

/** dt-sql-parser 的 token（只列我们依赖的字段）。 */
interface DtToken {
  text: string
  type: number
  start: number
  stop: number
}

/**
 * 逐行起始偏移表：ParseError 只给 line/column，token 只给绝对 start/stop，需要换算。
 */
function lineStartOffsets(sql: string): number[] {
  const starts = [0]
  for (let i = 0; i < sql.length; i++) {
    if (sql[i] === '\n') starts.push(i + 1)
  }
  return starts
}

/** 造一个等长的安全标识符，保证替换后所有列偏移不变，错误位置可直接对比。 */
function sameLengthPlaceholder(len: number): string {
  return 'z'.repeat(Math.max(1, len))
}

/**
 * 抑制「非保留关键字用作标识符」这一类误报。
 *
 * dt-sql-parser 的语法比服务端严：MySQL 的 `tree` / `type` / `key`、PG 的 `depth`，
 * 以及 PG 里 `AS user` / `AS time`，都是各自方言允许的裸标识符，但 ANTLR 语法会拒绝，
 * 于是合法 SQL（`SELECT * FROM tree`）在编辑器里挂着红波浪线。按产品口径（不替用户
 * 判断 SQL 能不能跑），这种误报必须去掉。
 *
 * 判定方式：把可疑的词换成**等长**的安全标识符（等长 ⇒ 行列偏移不变，错误位置可直接
 * 对比）再解析一次，错误消失即为误报。分两趟：先按词试替换、只保留让错误变少的那些
 * （应对报错位置偏离肇事 token 的情况），不干净再逐条定位。两趟共用三道闸门防止吞掉
 * 真错误：
 *  1. 目标必须是裸标识符形状（排除 `(` `;` `=` 这类符号）；
 *  2. 目标的 token type 必须不是「普通标识符」—— 即它确实被词法器识别成了关键字
 *     （排除 `SELEC` 这种拼错的词，它本就是普通标识符，报错是真的）；
 *  3. 目标不在 NEVER_SUPPRESS 里（排除 `FROM` / `SET` —— 给它们加引号同样能让语句
 *     解析通过，但那是真错误）。
 *
 * 报错位置有时落在前一个保留字上（PG 对 `SELECT a AS user` 报在 `AS`），所以目标不可用
 * 时会退一步看紧跟的实义 token，同样要过上面三道闸门。
 *
 * 已知残留：PG 的 `ALTER TABLE t ADD depth;`（缺列类型）会被误抑制 —— 该语法本身允许
 * `ADD <标识符>` 不带类型，真错误只由关键字拼写触发。属于语法宽松度问题，不是判据问题。
 */
function dropNonReservedKeywordFalsePositives(
  sql: string,
  errors: ParseError[],
  parser: DtParser,
): ParseError[] {
  let tokens: DtToken[]
  let plainIdentifierType: number
  try {
    if (typeof parser.getAllTokens !== 'function') return errors
    tokens = parser.getAllTokens(sql) as DtToken[]
    // 探出「普通标识符」的 token type：拿一个绝不可能是关键字的词去词法分析。
    const probe = parser.getAllTokens('SELECT zzz_plain_ident_probe') as DtToken[]
    const last = probe[probe.length - 1]
    if (!last) return errors
    plainIdentifierType = last.type
  } catch {
    // 词法分析失败就不做抑制，保持原样（红波浪线多于吞错）。
    return errors
  }

  const starts = lineStartOffsets(sql)
  let probes = 0

  const suppressible = (tok: DtToken | undefined): tok is DtToken =>
    !!tok &&
    BARE_IDENTIFIER.test(tok.text) &&
    tok.type !== plainIdentifierType &&
    !NEVER_SUPPRESS.has(tok.text.toUpperCase())

  // ── 第一趟：按词逐个试替换，只保留「让错误变少」的那些 ──────────────────
  // ANTLR 的报错位置并不总落在真正的「肇事 token」上：PG 遇到
  // `WITH RECURSIVE tree(id, depth) AS (... UNION ALL ... t.depth + 1 ...)`
  // 会把错误报在收尾的 `)` 上，离 depth 很远，逐条定位够不到。所以需要一趟整体判定。
  //
  // 但不能把所有「非保留关键字」一次性全换掉 —— 有些词是结构承重的（`OVER`、
  // `PARTITION`），换掉反而**造出**新错误。靠往 NEVER_SUPPRESS 里补词去躲这类问题
  // 是补不完的（RECURSIVE / OVER / PARTITION / FILTER / WITHIN ...），
  // 所以改成：一个词一个词试，只有让错误数**严格变少**的替换才保留。
  // 换掉 `OVER` 会让错误变多，自动被丢弃；换掉 `depth` 让错误归零，予以保留。
  // 这样判据自洽，不依赖把保留词表列全。
  const byWord = new Map<string, DtToken[]>()
  for (const tok of tokens) {
    if (!suppressible(tok)) continue
    const key = tok.text.toUpperCase()
    const list = byWord.get(key)
    if (list) list.push(tok)
    else byWord.set(key, [tok])
  }

  /** 把给定 token 全部替换成等长占位符。等长 ⇒ 后续位置不变。 */
  const rewriteAll = (source: string, targets: DtToken[]): string => {
    let out = ''
    let cursor = 0
    for (const tok of [...targets].sort((a, b) => a.start - b.start)) {
      out += source.slice(cursor, tok.start) + sameLengthPlaceholder(tok.text.length)
      cursor = tok.stop + 1
    }
    return out + source.slice(cursor)
  }

  let working = sql
  let workingErrors = errors
  for (const targets of byWord.values()) {
    if (probes >= MAX_PROBES || workingErrors.length === 0) break
    probes++
    const candidate = rewriteAll(working, targets)
    let candidateErrors: ParseError[]
    try {
      candidateErrors = parser.validate(candidate)
    } catch {
      continue
    }
    if (candidateErrors.length < workingErrors.length) {
      working = candidate
      workingErrors = candidateErrors
    }
  }
  // 全部错误都因「非保留关键字当标识符」而来 ⇒ 整体误报。
  if (workingErrors.length === 0) return []
  // 还剩错误：说明夹着真错误。只抑制那些「替换后已消失」的位置，其余按原样保留
  // （保留的是**原始** ParseError，消息里不会出现占位符 zzz）。
  if (workingErrors.length < errors.length) {
    return errors.filter(err =>
      workingErrors.some(
        a => a.startLine === err.startLine && Math.abs(a.startColumn - err.startColumn) <= 2,
      ),
    )
  }

  // ── 第二趟：逐条定位 ────────────────────────────────────────────────
  // 整段替换没能全清（说明夹着真错误），改为逐条判断，只抑制能精确归因的那几条。
  return errors.filter(err => {
    if (probes >= MAX_PROBES) return true
    const offset = (starts[err.startLine - 1] ?? 0) + err.startColumn - 1
    const index = tokens.findIndex(t => t.start === offset)
    if (index < 0) return true

    const at = tokens[index]
    const next = tokens.slice(index + 1).find(t => t.text.trim() !== '')
    const target = suppressible(at) ? at : suppressible(next) ? next : null
    if (!target) return true

    probes++
    const rewritten =
      sql.slice(0, target.start) +
      sameLengthPlaceholder(target.text.length) +
      sql.slice(target.stop + 1)
    let after: ParseError[]
    try {
      after = parser.validate(rewritten)
    } catch {
      return true
    }
    // 等长替换 ⇒ 位置不变；容差 2 列覆盖报错点落在相邻 token 的情况。
    return after.some(
      a => a.startLine === err.startLine && Math.abs(a.startColumn - err.startColumn) <= 2,
    )
  })
}

/**
 * Drops "statement is incomplete" errors that sit at the very end of the buffer.
 * Half-typed SQL (`SELECT * FROM `) is the normal state of an editor between
 * keystrokes, not a defect, so squiggling it is pure noise. Errors anywhere
 * earlier — including incomplete statements the user has already typed past —
 * are kept, as are all other error kinds at the tail.
 */
function dropTrailingIncomplete(sql: string, errors: ParseError[]): ParseError[] {
  const trimmedEnd = sql.replace(/\s+$/, '')
  const lines = trimmedEnd.split('\n')
  const lastLine = lines.length
  // Column just past the final non-whitespace character (1-based, Monaco-style).
  const lastColumn = (lines[lines.length - 1]?.length ?? 0) + 1
  return errors.filter(err => {
    if (!INCOMPLETE_COMPLAINT.test(err.message || '')) return true
    const atTail = err.startLine > lastLine || (err.startLine === lastLine && err.startColumn >= lastColumn)
    return !atTail
  })
}

/** Minimal shape of a dt-sql-parser parser instance we rely on. */
interface DtParser {
  validate(input: string): ParseError[]
  /** 误报抑制用；可选是为了测试能塞一个只实现 validate 的假 parser。 */
  getAllTokens?(input: string): unknown[]
}

// Lazy singleton parser instances (one per dialect). Each construction +
// dynamic import is de-duplicated via the in-flight promise cache.
const parsers = new Map<SqlDialect, DtParser>()
const loading = new Map<SqlDialect, Promise<DtParser>>()

async function getParser(dialect: SqlDialect): Promise<DtParser> {
  const existing = parsers.get(dialect)
  if (existing) return existing
  const pending = loading.get(dialect)
  if (pending) return pending

  const promise = (async () => {
    const mod = await import('dt-sql-parser')
    const parser: DtParser = dialect === 'mysql' ? new mod.MySQL() : new mod.PostgreSQL()
    parsers.set(dialect, parser)
    return parser
  })().finally(() => {
    loading.delete(dialect)
  })
  loading.set(dialect, promise)
  return promise
}

/**
 * Validates SQL for the given dbType. Returns parse errors, or an empty array
 * for empty input / unsupported dialects (no parser is loaded in those cases).
 */
export async function validateSql(sql: string, dbType?: string): Promise<ParseError[]> {
  const dialect = dialectForDbType(dbType)
  if (!dialect) return []
  if (!sql || !sql.trim()) return []
  if (sql.length > MAX_VALIDATE_LENGTH) return []
  // Custom-delimiter scripts (stored procedures/triggers) would produce only
  // false positives — the grammar has no notion of the client DELIMITER command.
  if (dialect === 'mysql' && HAS_DELIMITER_DIRECTIVE.test(sql)) return []

  const parser = await getParser(dialect)
  let errors = parser.validate(sql)
  if (!errors.length) return errors

  if (normalizeDbTypeName(dbType) === 'MARIADB') {
    errors = errors.filter(err => !RETURNING_COMPLAINT.test(err.message || ''))
  }
  errors = dropNonReservedKeywordFalsePositives(sql, errors, parser)
  if (!errors.length) return errors
  return dropTrailingIncomplete(sql, errors)
}

/**
 * Converts dt-sql-parser errors to Monaco marker data. Both use 1-based
 * line/column and endColumn = startColumn + tokenLength (verified via spike),
 * so positions map directly. Zero-width errors are widened by one column so the
 * squiggle is visible.
 */
export function toMonacoMarkers(errors: ParseError[]): monaco.editor.IMarkerData[] {
  return errors.map(err => {
    const startColumn = err.startColumn
    const endColumn = err.endColumn > startColumn ? err.endColumn : startColumn + 1
    return {
      severity: monaco.MarkerSeverity.Error,
      message: err.message,
      startLineNumber: err.startLine,
      startColumn,
      endLineNumber: err.endLine,
      endColumn
    }
  })
}
