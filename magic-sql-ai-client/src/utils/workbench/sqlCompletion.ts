import * as monaco from 'monaco-editor'
import type { SqlHintRoutine, SqlHintSchema, SqlHintTable } from '../../types/workbench'
import type { SqlColumnResolver } from './sqlColumnCache'
import type { SqlRoutineResolver } from './sqlRoutineCompletion'
import { getSqlDataTypes, getSqlFunctions, getSqlKeywords, resolveSqlDialect } from './sqlDialect'
import { buildSqlSnippetItems, getSqlSnippets } from './sqlSnippets'
import { createSqlSemanticCompletionContext } from './sqlSemanticAdapter'

/**
 * SQL completion provider — the single source of truth for the workbench editor.
 *
 * Merged from the former `WorkbenchView.vue` local implementation (production)
 * and the simplified `queryTab.ts` copy (previously the only tested one, but not
 * the one actually shipped). Extracted here so the real logic — alias resolution,
 * intent detection, `/` AI commands, sortText ordering — is unit-testable without
 * a live Monaco editor.
 */

export const SQL_KEYWORDS = [
  'SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'BETWEEN', 'LIKE', 'IS',
  'NULL', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'OUTER', 'ON', 'AS', 'ORDER BY',
  'GROUP BY', 'HAVING', 'LIMIT', 'OFFSET', 'DISTINCT', 'COUNT', 'SUM', 'AVG',
  'MAX', 'MIN', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'INSERT', 'INTO', 'VALUES',
  'UPDATE', 'SET', 'DELETE', 'CREATE', 'TABLE', 'INDEX', 'DROP', 'ALTER', 'UNION',
  'ALL', 'EXISTS', 'WITH', 'TRUE', 'FALSE', 'ASC', 'DESC', 'CURRENT_DATE',
  'CURRENT_TIMESTAMP', 'INTERVAL', 'CAST', 'COALESCE'
] as const

export const SQL_CLAUSE_KEYWORDS = [
  'AS', 'WHERE', 'JOIN', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL JOIN',
  'CROSS JOIN', 'ON', 'GROUP BY', 'ORDER BY', 'HAVING', 'LIMIT', 'OFFSET',
  'UNION', 'UNION ALL'
] as const

/**
 * Phase 1b: after accepting a table/alias/database item, re-open the suggest
 * widget so the user does not have to press Ctrl+Space again. Purely additive —
 * insertText is left untouched (appending a `.` would corrupt `FROM users`).
 * Front-end only; this command reopens the editor's completion widget.
 */
const RETRIGGER_COMMAND: monaco.languages.Command = {
  id: 'editor.action.triggerSuggest',
  title: 'Re-trigger completions'
}

export function normalizeCompletionIdentifier(value: string): string {
  return value
    .trim()
    .replace(/^[`"\[]|[`"\]]$/g, '')
    .split('.')
    .pop() || ''
}

export function buildSqlAliasMap(sqlPrefix: string, schema: SqlHintSchema): Map<string, SqlHintTable> {
  const aliasMap = new Map<string, SqlHintTable>()
  const tableByName = new Map(schema.tables.map(t => [t.name.toLowerCase(), t]))
  const keywordAliases = new Set(['where', 'join', 'inner', 'left', 'right', 'full', 'cross', 'on', 'group', 'order', 'having', 'limit', 'offset', 'set', 'values'])
  const tableRefPattern = /\b(?:from|join|update|into)\s+((?:[`"\[]?[\w$]+[`"\]]?\.){0,2}[`"\[]?[\w$]+[`"\]]?)(?:\s+(?:as\s+)?([a-zA-Z_][\w$]*))?/gi
  let match: RegExpExecArray | null
  while ((match = tableRefPattern.exec(sqlPrefix))) {
    const tableName = normalizeCompletionIdentifier(match[1])
    const table = tableByName.get(tableName.toLowerCase())
    if (!table) continue
    aliasMap.set(table.name.toLowerCase(), table)
    const alias = match[2]
    if (alias && !keywordAliases.has(alias.toLowerCase())) {
      aliasMap.set(alias.toLowerCase(), table)
    }
  }
  return aliasMap
}

export type SqlCompletionIntent = 'table' | 'column' | 'clause' | 'keyword' | 'ddl-type'

/**
 * 建表 / 改列位置：`(col ` 或 `, col ` 或 `ADD|MODIFY|ALTER COLUMN col `。
 * 命中后补数据类型而不是列名 —— 这些位置期望的是 VARCHAR / BIGINT，给列名是噪音。
 */
const DDL_TYPE_POSITION = /(?:[(,]|\badd\s+column|\bmodify\s+column|\balter\s+column|\badd|\bmodify)\s+[`"\[]?[\w$]+[`"\]]?\s+[\w]*$/i

function isInsideDdlColumnList(sqlPrefix: string): boolean {
  // 只看光标所在的那条语句：否则前面出现过 CREATE TABLE，后面 `INSERT ... VALUES (`
  // 的未闭合括号也会被当成列定义列表。
  const stmt = sqlPrefix.slice(sqlPrefix.lastIndexOf(';') + 1)
  const lastCreate = Math.max(
    stmt.toLowerCase().lastIndexOf('create table'),
    stmt.toLowerCase().lastIndexOf('alter table')
  )
  if (lastCreate < 0) return false
  const tail = stmt.slice(lastCreate)
  if (/\balter\s+table\b/i.test(tail) && /\b(add|modify|alter)\b/i.test(tail)) return true
  // CREATE TABLE 的列定义列表：括号未闭合即仍在其中
  let depth = 0
  for (const ch of tail) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
  }
  return depth > 0
}

export function getSqlCompletionIntent(beforeCursor: string, sqlPrefix?: string): SqlCompletionIntent {
  const normalized = beforeCursor.toLowerCase()
  // 类型位置要拿整条语句来判：`CREATE TABLE t (` 换行后，当前行只有 `  id `，
  // 光看行内容找不到那个开括号。
  const prefix = sqlPrefix ?? beforeCursor
  if (isInsideDdlColumnList(prefix) && DDL_TYPE_POSITION.test(prefix)) return 'ddl-type'
  if (/\b(from|join|into|update)\s+[\w`"\[]*$/.test(normalized)) return 'table'
  const clauses = Array.from(normalized.matchAll(/\b(select|from|join|where|on|having|group\s+by|order\s+by|set|into|update)\b/g))
  const lastClause = clauses[clauses.length - 1]?.[1]
  if (lastClause && ['select', 'where', 'on', 'having', 'group by', 'order by', 'set'].includes(lastClause)) return 'column'
  if (/\b(from|join|update|into)\s+((?:[`"\[]?[\w$]+[`"\]]?\.){0,2}[`"\[]?[\w$]+[`"\]]?)(?:\s+(?:as\s+)?[a-zA-Z_][\w$]*)?\s+$/.test(normalized)) return 'clause'
  return 'keyword'
}

/**
 * 关键字片段是多词的（`SHOW CREATE TABLE`），而 Monaco 的 `getWordUntilPosition()`
 * 遇空格就截断：输入到 `show c` 时光标处的 word 只有 `c`，拿 `c` 去匹配
 * `SHOW COLUMNS` 会落空。所以多词候选要用「短语级」range —— 往前吃掉最多 3 个
 * 空格分隔的单词，让匹配和替换都对齐用户已经打出的整个短语。
 */
export function getSnippetPhrase(beforeCursor: string): string {
  return beforeCursor.match(/(?:[A-Za-z_][\w$]*[ \t]+){0,2}[A-Za-z_][\w$]*$/)?.[0] ?? ''
}

/**
 * 光标前的候选短语，由长到短。每一项都是 `beforeCursor` 真实的后缀，长度可直接
 * 拿来算 range。
 */
export function getSnippetPhraseTails(beforeCursor: string): string[] {
  const full = getSnippetPhrase(beforeCursor)
  if (!full) return []
  const tails = [full]
  const gap = /[ \t]+/g
  let m: RegExpExecArray | null
  while ((m = gap.exec(full))) tails.push(full.slice(m.index + m[0].length))
  return tails
}

/**
 * 一个多词候选该往前吃掉多少字符：取「仍然是该候选文本前缀」的最长短语。
 * 不这样卡的话，在 `SELECT id FROM users o` 处选 `ORDER BY` 会把 `FROM users o`
 * 一起替换掉 —— 那是删用户已经写好的代码。
 */
export function matchedPhraseLength(beforeCursor: string, matchText: string): number {
  const lower = matchText.toLowerCase()
  for (const tail of getSnippetPhraseTails(beforeCursor)) {
    if (lower.startsWith(tail.toLowerCase())) return tail.length
  }
  return 0
}

/**
 * 一个候选词是否以用户打出的那截开头。先整词比，再退一步比子词——
 * `information_schema` 应该能被 `schema` 命中，否则下划线拼起来的长标识符
 * 只有从头打才搜得到。
 */
function wordStartsWith(word: string, typed: string): boolean {
  if (word.startsWith(typed)) return true
  return word.split(/[^a-z0-9]+/).some(part => part.length > 0 && part.startsWith(typed))
}

/**
 * 「逐词前缀」匹配：用户打出的每个词，都要能在候选文本里找到一段**连续对齐**的
 * 词与之前缀匹配。
 *
 * 这是为了压掉 Monaco 原生子序列匹配的噪音。Monaco 的 `isPatternInWord` 只要求
 * 字母按顺序散落，且只有首字母必须落在词首（`firstMatchCanBeWeak: false`），
 * 所以 `sele` 会命中 `SHOW CREATE TABLE`——s 在 `show` 词首，e/l/e 在后面随便捡。
 * 片段的 `filterText` 是多词长串（为了让 `create table` 也能搜到「查看建表语句」），
 * 词越多，被误撞的面越大：实测 `sele` 命中 29/83 个片段，其中 18 个纯噪音。
 *
 * 这里只管片段——关键字 / 函数 / 数据类型仍走 Monaco 原生匹配，那些是单词候选，
 * 且用户依赖 `dtformat` → `DATE_FORMAT` 这类缩写匹配，收紧了是功能退步。
 */
export function matchesWordPrefix(filterText: string, typed: string): boolean {
  const typedWords = typed.toLowerCase().split(/[ \t]+/).filter(Boolean)
  if (!typedWords.length) return true
  const words = filterText.toLowerCase().split(/[ \t]+/).filter(Boolean)
  if (typedWords.length > words.length) return false
  for (let start = 0; start <= words.length - typedWords.length; start++) {
    if (typedWords.every((t, i) => wordStartsWith(words[start + i], t))) return true
  }
  return false
}

export interface SqlCompletionOptions {
  /** 数据源类型，决定关键字 / 函数 / 类型 / 片段的方言。缺省按通用 SQL。 */
  dbType?: string
  /** 关闭片段候选（设置项 sqlSnippetSuggestions）。 */
  snippetsEnabled?: boolean
  /** 当前 schema 的程序对象解析器；Package 成员只在输入限定名时懒加载。 */
  routineResolver?: SqlRoutineResolver
}

/**
 * Pure completion provider factory. Returns the Monaco provider object without
 * registering it, so tests can call `provideCompletionItems` directly against a
 * fake model. `registerSqlCompletion` wraps this for production use.
 */
export function createSqlCompletionProvider(
  schema: SqlHintSchema,
  columnResolver?: SqlColumnResolver,
  options: SqlCompletionOptions = {}
): monaco.languages.CompletionItemProvider {
  const dialect = resolveSqlDialect(options.dbType)
  const snippetsEnabled = options.snippetsEnabled !== false
  /**
   * Resolve a table's columns. Prefers columns embedded in the schema hint
   * (includeColumns=true legacy path). When empty and a lazy resolver is present
   * (Phase 1a includeColumns=false path), returns cached columns synchronously or
   * awaits an on-demand `getTableDetail` load. Mutates the embedded table so
   * subsequent completions in the same schema instance hit the fast path.
   */
  const resolveColumns = (table: SqlHintTable, allowLoad = true): string[] | Promise<string[]> => {
    if (table.columns && table.columns.length) return table.columns
    if (!columnResolver) return table.columns || []
    const cached = columnResolver.getCached(table.name)
    if (cached) {
      table.columns = cached
      return cached
    }
    // Only trigger a network load when the table is explicitly in scope (dot /
    // referenced FROM/JOIN). The full-schema column fallback stays cached-only to
    // avoid firing getTableDetail for every table in a large database.
    if (!allowLoad) return []
    return columnResolver.load(table.name).then(cols => {
      table.columns = cols
      return cols
    })
  }

  return {
    triggerCharacters: ['.', '`', '"', '/'],
    async provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position)
      let range: monaco.IRange = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn
      }
      const line = model.getLineContent(position.lineNumber)
      const beforeCursor = line.slice(0, position.column - 1)
      const slashBeforeCursor = beforeCursor.endsWith('/')
      const slashAtCursor = line.charAt(position.column - 1) === '/'
      const slashPrefix = slashBeforeCursor ? beforeCursor.slice(0, -1) : slashAtCursor ? beforeCursor : null
      const slashAtLineEnd = /^\s*\/\s*$/.test(line) || /;\s*\/\s*$/.test(line)
      if ((slashPrefix !== null && (/^\s*$/.test(slashPrefix) || /;\s*$/.test(slashPrefix))) || slashAtLineEnd) {
        const lineEndSlashColumn = line.lastIndexOf('/') + 1
        const slashRange: monaco.IRange = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: slashAtLineEnd ? lineEndSlashColumn : slashBeforeCursor ? position.column - 1 : position.column,
          endColumn: slashAtLineEnd ? lineEndSlashColumn + 1 : slashBeforeCursor ? position.column : position.column + 1
        }
        return {
          suggestions: [
            {
              label: 'AI: Generate SQL',
              kind: monaco.languages.CompletionItemKind.Snippet,
              insertText: '',
              filterText: '/',
              range: slashRange,
              command: { id: 'ai.inlineGenerate', title: 'AI Generate SQL' },
              documentation: { value: 'Use natural language to generate SQL at the cursor.' },
              sortText: '000_ai_generate'
            },
            {
              label: 'AI: Explain SQL',
              kind: monaco.languages.CompletionItemKind.Snippet,
              insertText: '',
              filterText: '/',
              range: slashRange,
              command: { id: 'ai.explainFromEditor', title: 'AI Explain SQL' },
              documentation: { value: 'Explain the SQL in the editor.' },
              sortText: '001_ai_explain'
            },
            {
              label: 'AI: Optimize SQL',
              kind: monaco.languages.CompletionItemKind.Snippet,
              insertText: '',
              filterText: '/',
              range: slashRange,
              command: { id: 'ai.optimizeFromEditor', title: 'AI Optimize SQL' },
              documentation: { value: 'Optimize the SQL in the editor.' },
              sortText: '002_ai_optimize'
            }
          ]
        }
      }
      const sqlPrefix = model.getValueInRange({
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column
      })
      const fullSql = typeof model.getValue === 'function' ? model.getValue() : sqlPrefix
      const cursorOffset = typeof model.getOffsetAt === 'function' ? model.getOffsetAt(position) : sqlPrefix.length
      const semantic = createSqlSemanticCompletionContext({
        sql: fullSql,
        cursorOffset,
        schema,
        dbType: options.dbType
      })
      if (semantic.active && typeof model.getPositionAt === 'function') {
        const start = model.getPositionAt(semantic.replaceSpan.start)
        const end = model.getPositionAt(semantic.replaceSpan.end)
        range = {
          startLineNumber: start.lineNumber,
          startColumn: start.column,
          endLineNumber: end.lineNumber,
          endColumn: end.column
        }
      }

      const aliasMap = buildSqlAliasMap(sqlPrefix, schema)
      const dotMatch = beforeCursor.match(/(?:^|[\s,(`'"`])([a-zA-Z_][\w$]*)\.([a-zA-Z_][\w$]*)?$/)
      const tableForColumns = dotMatch ? dotMatch[1] : null
      const semanticQualified = semantic.active && semantic.qualifier !== null
      const tbl = semanticQualified
        ? semantic.qualifierTable
        : tableForColumns
          ? aliasMap.get(tableForColumns.toLowerCase()) || schema.tables.find(t => t.name.toLowerCase() === tableForColumns.toLowerCase())
          : null
      const qualifiedRoutineMatch = beforeCursor.match(
        /((?:[a-zA-Z_][\w$]*\.){1,2})([a-zA-Z_][\w$]*)?$/
      )
      const routineQualifier = qualifiedRoutineMatch
        ? qualifiedRoutineMatch[1].slice(0, -1).split('.')
        : []
      const legacyIntent = getSqlCompletionIntent(beforeCursor, sqlPrefix)
      const intent = legacyIntent === 'ddl-type' ? legacyIntent : semantic.intent ?? legacyIntent
      const referencedTables = semantic.active
        ? semantic.referencedTables
        : Array.from(new Set(aliasMap.values()))

      /**
       * 多词候选的替换区间：只覆盖光标前「确实是该候选前缀」的那段。命中不到就退回
       * 单词 range，绝不越界吃掉用户已写的代码。
       */
      const phraseRangeFor = (matchText: string): monaco.IRange => {
        const len = matchedPhraseLength(beforeCursor, matchText)
        if (!len) return range
        return {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: position.column - len,
          endColumn: position.column
        }
      }

      const suggestions: monaco.languages.CompletionItem[] = []
      /**
       * 片段做了输入相关的预过滤，结果集就不是「一次算完能一直复用」的了：
       * 用户多打一个字母，该留的片段集合会变。`incomplete` 让 Monaco 重新调用
       * 本 provider（suggestModel 的 TriggerForIncompleteCompletions 分支），
       * 且只重跑我们这一个，其它 provider 的结果原样复用。
       * 代价可控：片段是 ~83 条内存定义的字符串比较，列名有 sqlColumnCache 兜着。
       */
      let snippetsIncluded = false

      if (tbl) {
        const cols = await resolveColumns(tbl)
        for (const col of cols) {
          suggestions.push({
            label: col,
            kind: monaco.languages.CompletionItemKind.Field,
            insertText: col,
            range,
            detail: `列 · ${tbl.name}`,
            sortText: `0_${col}`
          })
        }
        return { suggestions }
      }

      /**
       * 方言感知关键字。多词关键字（`ON DUPLICATE KEY UPDATE`）用短语 range，
       * 否则选中后会在已打出的词后面重复插入。
       */
      const addKeywords = (sortPrefix: string) => {
        const keywords = dialect ? getSqlKeywords(dialect) : SQL_KEYWORDS
        for (const kw of keywords) {
          const multiWord = kw.includes(' ')
          suggestions.push({
            label: kw,
            kind: monaco.languages.CompletionItemKind.Keyword,
            insertText: `${kw} `,
            range: multiWord ? phraseRangeFor(kw) : range,
            filterText: multiWord ? kw : undefined,
            detail: '关键字',
            sortText: `${sortPrefix}_${kw}`
          })
        }
      }
      /** 内置函数：插入 `NAME()` 并把光标停在括号内。 */
      const addFunctions = (sortPrefix: string) => {
        if (!dialect) return
        for (const fn of getSqlFunctions(dialect)) {
          suggestions.push({
            label: `${fn}()`,
            kind: monaco.languages.CompletionItemKind.Function,
            insertText: `${fn}($0)`,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            filterText: fn,
            range,
            detail: '函数',
            sortText: `${sortPrefix}_${fn}`
          })
        }
      }
      const addDataTypes = (sortPrefix: string) => {
        for (const type of getSqlDataTypes(options.dbType)) {
          suggestions.push({
            label: type,
            kind: monaco.languages.CompletionItemKind.TypeParameter,
            insertText: type,
            range,
            detail: '数据类型',
            sortText: `${sortPrefix}_${type}`
          })
        }
      }
      /**
       * 光标处的裸单词，作为逐词前缀过滤的兜底输入。短语 range 命中不到时
       * （比如打 `create table` 去搜 `SHOW CREATE TABLE`），拿它来比。
       */
      const cursorWord = beforeCursor.match(/[\w$]+$/)?.[0] ?? ''
      const addSnippets = (sortPrefix: string) => {
        if (!snippetsEnabled) return
        const defs = getSqlSnippets(options.dbType)
        if (!defs.length) return
        const items = buildSqlSnippetItems(defs, phraseRangeFor, schema.tables.map(t => t.name), sortPrefix)
        // provider 侧预过滤。Monaco 自己的过滤跑在我们返回的结果之上，只能再减、
        // 不会把项加回来，所以这里筛掉的就是最终不出现的。配合 `incomplete: true`
        // 让 Monaco 每敲一个字母重新问一次，否则它会一直复用首次的宽结果集。
        for (const item of items) {
          const filterText = item.filterText ?? (typeof item.label === 'string' ? item.label : item.label.label)
          // 短语 range 有命中，说明用户打出的整段本来就是该候选的前缀，直接留。
          if (matchedPhraseLength(beforeCursor, filterText)) {
            suggestions.push(item)
            continue
          }
          if (matchesWordPrefix(filterText, cursorWord)) suggestions.push(item)
        }
        snippetsIncluded = true
      }
      const addDatabases = (sortPrefix: string) => {
        for (const db of schema.databases) {
          suggestions.push({
            label: db,
            kind: monaco.languages.CompletionItemKind.Module,
            insertText: db,
            range,
            detail: '数据库',
            sortText: `${sortPrefix}_${db}`,
            command: RETRIGGER_COMMAND
          })
        }
      }
      const addTables = (sortPrefix: string) => {
        const seen = new Set<string>()
        for (const relation of semantic.relationSuggestions) {
          seen.add(relation.name.toLowerCase())
          suggestions.push({
            label: relation.name,
            kind: monaco.languages.CompletionItemKind.Struct,
            insertText: relation.name,
            range,
            detail: 'CTE',
            sortText: `${sortPrefix}_${relation.name}`,
            command: RETRIGGER_COMMAND
          })
        }
        for (const t of schema.tables) {
          if (seen.has(t.name.toLowerCase())) continue
          suggestions.push({
            label: t.name,
            kind: monaco.languages.CompletionItemKind.Struct,
            insertText: t.name,
            range,
            detail: '表',
            sortText: `${sortPrefix}_${t.name}`,
            command: RETRIGGER_COMMAND
          })
        }
      }
      const addRoutineItems = (routines: SqlHintRoutine[], sortPrefix: string) => {
        for (const routine of routines) {
          const kindLabel = routine.kind === 'procedure' ? '存储过程' : '函数'
          suggestions.push({
            label: routine.signature
              ? { label: routine.name, detail: routine.signature }
              : routine.name,
            filterText: routine.name,
            kind: monaco.languages.CompletionItemKind.Function,
            // 参数值必须由调用对话框/用户提供；补全只插入可用限定名的最后一段。
            insertText: routine.name,
            range,
            detail: routine.packageName
              ? `${kindLabel} · ${routine.packageName}`
              : `${kindLabel}${routine.schemaName ? ` · ${routine.schemaName}` : ''}`,
            sortText: `${sortPrefix}_${routine.name}_${routine.signature || ''}`
          })
        }
      }
      const addTopLevelRoutines = async (
        routinePrefix: string,
        packagePrefix: string,
        kind?: SqlHintRoutine['kind'],
      ) => {
        if (!options.routineResolver) return
        const scope = await options.routineResolver.getScope()
        addRoutineItems(kind ? scope.routines.filter(routine => routine.kind === kind) : scope.routines, routinePrefix)
        for (const packageName of scope.packages) {
          suggestions.push({
            label: packageName,
            kind: monaco.languages.CompletionItemKind.Module,
            insertText: packageName,
            range,
            detail: '程序包',
            sortText: `${packagePrefix}_${packageName}`,
            command: RETRIGGER_COMMAND
          })
        }
      }
      const addColumns = async (tables: SqlHintTable[], sortPrefix: string, allowLoad = true) => {
        const perTable = await Promise.all(tables.map(t => Promise.resolve(resolveColumns(t, allowLoad)).then(cols => ({ t, cols }))))
        for (const { t, cols } of perTable) {
          for (const col of cols) {
            suggestions.push({
              label: col,
              kind: monaco.languages.CompletionItemKind.Field,
              insertText: col,
              range,
              detail: `列 · ${t.name}`,
              sortText: `${sortPrefix}_${t.name}_${col}`
            })
          }
        }
      }
      const addClauseKeywords = () => {
        for (const kw of SQL_CLAUSE_KEYWORDS) {
          suggestions.push({
            label: kw,
            kind: monaco.languages.CompletionItemKind.Keyword,
            insertText: kw.endsWith('JOIN') ? `${kw} ` : `${kw} `,
            range,
            detail: 'Next clause',
            sortText: `0_${kw}`
          })
        }
      }

      if (routineQualifier.length && options.routineResolver) {
        const scope = await options.routineResolver.getScope()
        const lastQualifier = routineQualifier[routineQualifier.length - 1]
        const packageName = scope.packages.find(
          name => name.toLowerCase() === lastQualifier.toLowerCase()
        )
        if (packageName) {
          addRoutineItems(await options.routineResolver.getPackageMembers(packageName), '0')
          return { suggestions }
        }
        // `BEGIN APP.` / `EXEC dbo.`：schema 已由当前连接限定，下一段给顶层程序与 Package。
        const callContext = /\b(?:begin|call|exec(?:ute)?)\b/i.test(sqlPrefix)
        if (callContext) {
          await addTopLevelRoutines(
            '0',
            '1',
            /\bexec(?:ute)?\b/i.test(sqlPrefix) ? 'procedure' : undefined,
          )
          return { suggestions }
        }
      }

      // 建表 / 改列位置：只给数据类型，列名和片段在这里都是噪音
      if (semanticQualified && !tbl) return { suggestions }

      if (intent === 'ddl-type') {
        addDataTypes('0')
        return { suggestions }
      }

      if (intent === 'table') {
        addTables('0')
        addDatabases('1')
        addKeywords('2')
        return { suggestions }
      }

      if (intent === 'clause') {
        addClauseKeywords()
        addSnippets('1')
        addKeywords('2')
        return { suggestions, incomplete: snippetsIncluded }
      }

      if (intent === 'column') {
        if (referencedTables.length) {
          await addColumns(referencedTables, '0', true)
        } else {
          // No FROM/JOIN yet — only surface columns already cached, never fan out
          // getTableDetail across the whole schema.
          await addColumns(schema.tables, '0', false)
        }
        await addTopLevelRoutines('1', '2', 'function')
        addFunctions('3')
        addKeywords('4')
        addSnippets('5')
        addTables('6')
        return { suggestions, incomplete: snippetsIncluded }
      }

      // keyword 意图 —— 语句起始位置，片段在这里最有价值，排在关键字之前
      addSnippets('0')
      addKeywords('1')
      await addTopLevelRoutines('2', '3')
      addFunctions('4')
      addTables('5')
      addDatabases('6')
      await addColumns(referencedTables, '7', true)
      return { suggestions, incomplete: snippetsIncluded }
    }
  }
}

/**
 * Registers the SQL completion provider against Monaco and returns the disposable
 * so callers can swap providers when the schema hint refreshes. The caller owns
 * disposing the previous provider before registering a new one.
 */
export function registerSqlCompletion(
  schema: SqlHintSchema,
  columnResolver?: SqlColumnResolver,
  options?: SqlCompletionOptions
): monaco.IDisposable {
  return monaco.languages.registerCompletionItemProvider('sql', createSqlCompletionProvider(schema, columnResolver, options))
}
