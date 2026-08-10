/**
 * SQL 语法回归测试公共夹具。
 *
 * 对应 `docs/多数据库特殊SQL边界与异常回归测试用例.md` §一 的五层与 §十 的断言规范：
 *  L1 词法/token       —— 真实 Monaco Monarch 词法器（不是形状断言）
 *  L2 高亮语义         —— token 分类（string / comment / quotedIdentifier / keyword …）
 *  L3 语句切分         —— `utils/workbench/sqlScriptSplitter`（带 start/end 偏移）
 *  L4 语法诊断         —— `utils/workbench/sqlValidator`（仅 MySQL / PG 有 grammar）
 *  L5 增量恢复         —— 补齐结束符后重新分词/切分立即恢复
 *
 * 每个 CASE 通过 `recordCase` 落一份 §一「最低输出」JSON 到
 * `logs/sql-syntax-regression/<suite>.json`。**不用 vitest 快照**：规范 §十.4 要求快照
 * 不得被盲目覆盖，而 `-u` 一把梭正是 vitest 快照的默认工作方式；这里改成「断言写在代码里、
 * JSON 只作为可追溯产物」，覆盖它不会让任何断言变绿。
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import {
  splitSqlScript,
  type SqlSplitResult,
  type SqlStatementSlice,
} from '../../../utils/workbench/sqlScriptSplitter'

// ─── L1/L2：真实 Monarch 词法器 ──────────────────────────────

export type Token = { text: string, type: string, start: number, end: number }

/** 一行的分词结果 + 行尾状态，跨行状态由调用方串起来。 */
export interface LineTokens {
  tokens: Token[]
  /** 行尾 tokenizer 状态字符串，供「状态不泄漏」断言 */
  endState: string
}

export interface Tokenizer {
  /** 单行分词（从初始状态开始） */
  line(text: string): Token[]
  /** 多行分词，跨行维护状态；返回每行结果 */
  script(text: string): LineTokens[]
  /** 整脚本扁平 token（偏移量为全脚本偏移） */
  flat(text: string): Token[]
}

let tokenizerPromise: Promise<Tokenizer> | null = null

/**
 * 构造真实 Monarch 词法器。
 *
 * 高亮是**全方言并集**（见 sqlTokenizer.ts 头部注释：只注册一次、切连接不重新分词），
 * 所以这里也只造一个实例、所有方言共用。规范 §十三.1「禁止同时开启全部方言分隔规则」
 * 约束的是**切分**（决定哪些 SQL 会被送去执行），切分层已按方言家族严格隔离
 * （见 sqlScriptSplitter.ts）；高亮层多认一种引号只是视觉噪音，不改变执行内容。
 * 这条偏差在 dialect.spec.ts 里有显式断言与说明，不是遗漏。
 */
export function getTokenizer(): Promise<Tokenizer> {
  if (tokenizerPromise) return tokenizerPromise
  tokenizerPromise = (async () => {
    const { compile } = await import(
      'monaco-editor/esm/vs/editor/standalone/common/monarch/monarchCompile.js'
    )
    const { MonarchTokenizer } = await import(
      'monaco-editor/esm/vs/editor/standalone/common/monarch/monarchLexer.js'
    )
    const { language } = await import('monaco-editor/esm/vs/basic-languages/sql/sql.js')
    const { buildSqlMonarchLanguage } = await import('../../../utils/workbench/sqlTokenizer')

    const lexer = compile('sql', buildSqlMonarchLanguage(language) as never)
    const tok = new MonarchTokenizer(
      { languageIdCodec: { encodeLanguageId: () => 1, decodeLanguageId: () => 'sql' } } as never,
      null as never,
      'sql',
      lexer,
      { getValue: () => 20000, onDidChangeConfiguration: () => ({ dispose() {} }) } as never
    )

    /**
     * Monarch 的 endState 是 `MonarchLineState`，没有 toString，直接 String() 只会拿到
     * `[object Object]`——那样任何两个状态都"相等"，断言就是假绿。真正的状态名在
     * `stack.state` 上（`root` / `string` / `comment` / ...），嵌套时沿 parent 串起来。
     * 这里归一成 `@root` / `@comment.@root` 这种可读、可比较的形式。
     */
    const stateName = (st: unknown): string => {
      const chain: string[] = []
      let node = (st as { stack?: { state?: string, parent?: unknown } })?.stack
      while (node && typeof node.state === 'string' && chain.length < 32) {
        chain.push(`@${node.state}`)
        node = (node.parent ?? undefined) as typeof node
      }
      return chain.length ? chain.join('.') : String(st)
    }

    const tokenizeLine = (text: string, state: unknown, base: number) => {
      const res = tok.tokenize(text, true, state as never)
      const raw = res.tokens as Array<{ offset: number, type: string }>
      const tokens: Token[] = raw.map((t, i) => {
        const end = i + 1 < raw.length ? raw[i + 1].offset : text.length
        return {
          text: text.slice(t.offset, end),
          type: t.type.replace(/\.sql$/, ''),
          start: base + t.offset,
          end: base + end,
        }
      })
      return { tokens: mergeQuotedIdentifiers(tokens), endState: res.endState }
    }

    return {
      line(text) {
        return tokenizeLine(text, tok.getInitialState(), 0).tokens
      },
      script(text) {
        let state: unknown = tok.getInitialState()
        let base = 0
        const out: LineTokens[] = []
        for (const line of text.split('\n')) {
          const r = tokenizeLine(line, state, base)
          state = r.endState
          out.push({ tokens: r.tokens, endState: stateName(r.endState) })
          base += line.length + 1
        }
        return out
      },
      flat(text) {
        let state: unknown = tok.getInitialState()
        let base = 0
        const out: Token[] = []
        for (const line of text.split('\n')) {
          const r = tokenizeLine(line, state, base)
          state = r.endState
          out.push(...r.tokens)
          base += line.length + 1
        }
        return out
      },
    }
  })()
  return tokenizerPromise
}

// ─── token 语义归一 ─────────────────────────────────────────

/**
 * 把 Monarch token 名归一到规范 §一「建议 token 语义」的 14 类。
 *
 * Monaco 自带 sql 定义按 T-SQL 口径把 `"..."` 当字符串（token `string.double`），
 * 这里按规范归到 quotedIdentifier —— 归一层本身就是断言的一部分：颜色可以一样，
 * **分类必须可判定**，否则「双引号是标识符还是字符串」这条永远测不出来。
 */
/**
 * 把 `identifier.quote` 开闭引号和中间内容合并成一个 token。
 *
 * Monarch 为带引号标识符产出三段（`"` / `select` / `"`），中间那段类型就是 `identifier`——
 * 于是「`"select"` 整段是 quotedIdentifier」这条断言在原始流上永远不成立，而按段拆着写
 * 断言又测不出「`"a""b"` 是**一个**标识符」这个真正的关注点（内部双写不提前结束）。
 * 合并只发生在断言侧，不改运行期高亮：颜色本来就一致（都挂 `identifier.`），
 * 合并后 token 边界正好等于用户眼里那个标识符。
 *
 * 未闭合时（行尾还没遇到闭引号）也合并到行尾，并标 `identifier.quoted.unterminated`,
 * 让「未闭合」是可断言状态而不是一堆散 token。
 */
function mergeQuotedIdentifiers(tokens: Token[]): Token[] {
  const out: Token[] = []
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== 'identifier.quote') { out.push(tokens[i]); continue }
    let j = i + 1
    while (j < tokens.length && tokens[j].type !== 'identifier.quote') j++
    const closed = j < tokens.length
    const last = tokens[closed ? j : tokens.length - 1]
    out.push({
      text: tokens.slice(i, (closed ? j : tokens.length - 1) + 1).map(t => t.text).join(''),
      type: closed ? 'identifier.quoted' : 'identifier.quoted.unterminated',
      start: tokens[i].start,
      end: last.end,
    })
    i = closed ? j : tokens.length
  }
  return out
}

export function semanticOf(type: string): string {
  if (type.startsWith('comment')) return 'comment'
  if (type.startsWith('identifier.quote') || type.startsWith('string.double')) {
    return 'quotedIdentifier'
  }
  if (type.startsWith('string')) return 'string'
  if (type.startsWith('number')) return 'number'
  if (type.startsWith('keyword')) return 'keyword'
  if (type.startsWith('operator')) return 'operator'
  if (type.startsWith('delimiter')) return 'delimiter'
  if (type.startsWith('predefined')) return 'function'
  if (type.startsWith('type')) return 'type'
  if (type.startsWith('identifier')) return 'identifier'
  if (type === 'white') return 'whitespace'
  return type || 'other'
}

/** 某段文本在 token 流里的语义分类（同文本多次出现用 nth）。 */
export function semanticFor(tokens: Token[], text: string, nth = 0): string | undefined {
  const hit = tokens.filter(t => t.text === text)[nth]
  return hit ? semanticOf(hit.type) : undefined
}

/** 原始 token 名（不归一），用于需要区分 `identifier.table` 这类细分的断言。 */
export function typeFor(tokens: Token[], text: string, nth = 0): string | undefined {
  return tokens.filter(t => t.text === text)[nth]?.type
}

/** 覆盖 [from,to) 的所有非空白 token 是否都是某语义（「整段是字符串」这类断言）。 */
export function rangeIsAll(tokens: Token[], from: number, to: number, semantic: string): boolean {
  const inside = tokens.filter(t => t.end > from && t.start < to && t.text.trim() !== '')
  return inside.length > 0 && inside.every(t => semanticOf(t.type) === semantic)
}

/** 覆盖 [from,to) 的所有非空白 token 的语义集合，便于断言「只有这两类」。 */
export function semanticsIn(tokens: Token[], from: number, to: number): string[] {
  return Array.from(new Set(
    tokens.filter(t => t.end > from && t.start < to && t.text.trim() !== '')
      .map(t => semanticOf(t.type))
  )).sort()
}

/** 找到 `needle` 在源串中的偏移区间；找不到抛错（用例写错了要立刻暴露）。 */
export function rangeOf(src: string, needle: string, fromIndex = 0): [number, number] {
  const at = src.indexOf(needle, fromIndex)
  if (at < 0) throw new Error(`用例文本里找不到片段: ${JSON.stringify(needle)}`)
  return [at, at + needle.length]
}

// ─── L3：切分断言辅助 ───────────────────────────────────────

/** 断言每条语句的 start/end 偏移都能在源串里还原出 text 本身（§十.2 硬性要求）。 */
export function assertOffsetsConsistent(src: string, result: SqlSplitResult): void {
  for (const s of result.statements) {
    if (s.empty) continue
    if (src.slice(s.start, s.end) !== s.text) {
      throw new Error(
        `语句 #${s.index} 偏移与文本不一致: src[${s.start},${s.end}) = `
        + `${JSON.stringify(src.slice(s.start, s.end))}，text = ${JSON.stringify(s.text)}`
      )
    }
    if (s.terminator && s.text.endsWith(s.terminator)) {
      throw new Error(`语句 #${s.index} 的 text 不应包含分隔符 ${JSON.stringify(s.terminator)}`)
    }
    if (s.terminatorStart >= 0 && src.slice(s.terminatorStart, s.terminatorEnd) !== s.terminator) {
      throw new Error(`语句 #${s.index} 的分隔符偏移与原文不符`)
    }
  }
}

/** 语句区间必须递增且互不重叠（§十.2）。 */
export function assertNoOverlap(result: SqlSplitResult): void {
  let cursor = -1
  for (const s of result.statements) {
    if (s.rawStart < cursor) {
      throw new Error(`语句 #${s.index} 的 rawStart=${s.rawStart} 落在上一条区间内（cursor=${cursor}）`)
    }
    cursor = s.rawEnd
  }
}

export interface SplitCheck {
  result: SqlSplitResult
  texts: string[]
  statements: SqlStatementSlice[]
  /** 每条语句的 [start,end)，供 §十.2 逐条偏移断言 */
  ranges: Array<[number, number]>
}

/** 切一次 + 跑完所有通用不变量。用例只需再断言自己关心的那几条。 */
export function split(dbType: string, sql: string, keepEmpty = false): SplitCheck {
  const result = splitSqlScript(dbType, sql, { keepEmptyStatements: keepEmpty })
  assertOffsetsConsistent(sql, result)
  assertNoOverlap(result)
  return {
    result,
    texts: result.statements.map(s => s.text),
    statements: result.statements,
    ranges: result.statements.map(s => [s.start, s.end] as [number, number]),
  }
}

/** 确定性：同一输入切两次结果必须字节一致（§EDIT-003）。 */
export function splitIsDeterministic(dbType: string, sql: string): boolean {
  const a = JSON.stringify(splitSqlScript(dbType, sql).statements)
  const b = JSON.stringify(splitSqlScript(dbType, sql).statements)
  return a === b
}

// ─── L4：语法诊断 ──────────────────────────────────────────

export interface Diagnostic {
  /** 诊断代码。当前 validator 只有 dt-sql-parser 的语法错误一类 */
  code: string
  /** 类别：syntax = SQL 非法；unsupported = 当前方言无 grammar，不做判断 */
  category: 'syntax' | 'unsupported'
  line: number
  column: number
  message: string
}

/**
 * 跑语法校验并归一成 §十.3 要求的形状（含错误码/类别/行列）。
 *
 * 只有 MySQL / PostgreSQL 有 grammar（见 sqlValidator.ts），其它方言返回单条
 * `unsupported` —— 规范明确要求把「方言不支持」与「SQL 非法」区分开，不能都算通过。
 */
export async function diagnose(sql: string, dbType: string): Promise<Diagnostic[]> {
  const { validateSql, dialectForDbType } = await import('../../../utils/workbench/sqlValidator')
  if (!dialectForDbType(dbType)) {
    return [{
      code: 'DIALECT_UNSUPPORTED',
      category: 'unsupported',
      line: 0,
      column: 0,
      message: `dt-sql-parser 无 ${dbType} grammar，语法校验不介入`,
    }]
  }
  const errors = await validateSql(sql, dbType)
  return errors.map(e => ({
    code: 'SYNTAX_ERROR',
    category: 'syntax' as const,
    line: e.startLine,
    column: e.startColumn,
    message: e.message,
  }))
}

/** 只保留真语法错误（把 unsupported 过滤掉）。 */
export function syntaxErrors(diags: Diagnostic[]): Diagnostic[] {
  return diags.filter(d => d.category === 'syntax')
}

/**
 * 预热 dt-sql-parser。
 *
 * 每个 dialect 的 parser 约 3.5MB，首次 validate 要做一次 ANTLR ATN 反序列化，
 * 实测单次 5s 以上 —— 摊到某条恰好第一个调用的用例上，它就会撞 vitest 默认 5s 超时
 * 而「随机」失败。放在 beforeAll 里一次性付掉并单独放宽超时。
 */
export async function warmParsers(): Promise<void> {
  await diagnose('SELECT 1', 'MYSQL')
  await diagnose('SELECT 1', 'POSTGRESQL')
}

// ─── CASE 记录 ─────────────────────────────────────────────

export interface CaseReport {
  caseId: string
  dialect: string
  tokenizationPassed: boolean
  statementSplitPassed: boolean
  /** null = 该方言无 grammar，规范允许跳过但必须写明理由 */
  syntaxValidationPassed: boolean | null
  syntaxValidationSkipReason?: string
  /** null = 该 CASE 不涉及增量恢复 */
  incrementalRecoveryPassed: boolean | null
  diagnostics: Diagnostic[]
  notes: string
  statementCount?: number
  statementRanges?: Array<[number, number]>
}

const reports = new Map<string, CaseReport[]>()

/** 记录一个 CASE 的最低输出（§一）。同一 suite 内 caseId 重复会抛错。 */
export function recordCase(suite: string, report: CaseReport): void {
  const list = reports.get(suite) ?? []
  if (list.some(r => r.caseId === report.caseId)) {
    throw new Error(`CASE ID 重复: ${report.caseId}（suite=${suite}）`)
  }
  list.push(report)
  reports.set(suite, list)
}

/** 在 suite 的 afterAll 里调用，把该 suite 的 CASE 报告写盘。 */
export function flushCaseReports(suite: string): void {
  const list = reports.get(suite)
  if (!list || list.length === 0) return
  const file = resolve(process.cwd(), 'logs/sql-syntax-regression', `${suite}.json`)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(
    file,
    JSON.stringify({ suite, generatedAt: new Date().toISOString(), cases: list }, null, 2),
    'utf8'
  )
}

/** 已记录的 CASE ID，供「用例集完整覆盖」断言。 */
export function recordedCaseIds(suite: string): string[] {
  return (reports.get(suite) ?? []).map(r => r.caseId)
}
