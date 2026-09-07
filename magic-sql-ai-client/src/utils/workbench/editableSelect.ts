/**
 * NoSQL 判定在这里内联，不从 `composables/useWorkbenchNoSqlTree` 引。
 * 那个模块会拉进 element-plus、`api/nosql`，还会从 `WorkbenchView.vue` 引类型 —
 * 一个纯函数模块引它就成了环，单测也得跟着 mock 一堆无关东西。
 */
const NOSQL_DB_TYPES = new Set(['MONGODB', 'MONGODBNATIVE', 'REDIS'])

function isNoSqlDbType(dbType?: string): boolean {
  return NOSQL_DB_TYPES.has(String(dbType || '').trim().toUpperCase().replace(/[\s_-]+/g, ''))
}

/**
 * 「这个 SELECT 的结果集能不能直接在网格里改」的唯一判定。
 *
 * ## 为什么这里只能有一份实现
 *
 * 这个判定原先有两份、行为还不一样：`sqlRunner.ts` 里导出的宽松版（DataTab 走它），
 * 和 `WorkbenchView.vue` 里的局部严格版（工作台走它，且遮蔽了导出版）。同一句
 * `SELECT COUNT(*) FROM users` 在 DataTab 路径判可编辑、在工作台路径判只读 ——
 * 结果集能不能改取决于它是从哪条路进来的，这不是风格差异，是真实的路径依赖不一致。
 *
 * 现在统一到严格版。方向选严格是因为两版的失败代价不对称：
 * 判「只读」而实际可改，用户少一个便利功能；判「可编辑」而实际不可靠，
 * `dmlGenerator` 会拿投影列当表列去拼 UPDATE/DELETE 的 WHERE —— 打错行是数据损坏。
 *
 * ## 严格版比宽松版多拦三类
 *
 * 1. `WITH`（CTE）—— 结果来自 CTE 而不是底层表，回写目标不明确。
 * 2. `OVER(`（窗口函数）—— 投影里有计算列，不是表列。
 * 3. 非纯列投影 —— `COUNT(*)`、`a + b`、`CONCAT(x,y)` 这些回写不到单一列上。
 *
 * 四方言的引用标识符都算「纯列」：MySQL 反引号、PG/Oracle 双引号、SQL Server 方括号。
 */
export function isEditableSelect(sql: string, dbType?: string): boolean {
  // NoSQL 的「结果集」不是关系表，行编辑那套 DML 生成完全不适用
  if (isNoSqlDbType(dbType)) return false

  const s = stripSqlComments(sql)
  if (!/^\s*SELECT\b/i.test(s)) return false

  const upper = s.toUpperCase()
  if (/\bUNION\b/.test(upper)) return false
  if (/\bJOIN\b/.test(upper)) return false
  if (/\bINTO\b/.test(upper)) return false
  if (/\bGROUP\s+BY\b/.test(upper)) return false
  if (/\bDISTINCT\b/.test(upper)) return false
  if (/\bHAVING\b/.test(upper)) return false
  // CTE：结果来自 CTE 而非底层表
  if (/\bWITH\b/.test(upper)) return false
  // 窗口函数：投影含计算列
  if (/\bOVER\s*\(/.test(upper)) return false
  // FROM 子查询
  if (/\bFROM\s*\(/.test(upper)) return false

  const fromMatch = upper.match(/\bFROM\s+([^\s,;(]+)/)
  if (!fromMatch) return false

  // 逗号连表（老式 JOIN 写法）必须整段 FROM 子句一起看。
  //
  // 原实现只窥探表名后紧邻的一个字符：`/^\s*,/.test(afterFrom)`。
  // 那对 `FROM users, orders` 有效，对 `FROM users a, orders b` 无效 ——
  // 逗号被别名 `a` 隔开，窥探不到。于是两表连查被判「可编辑，目标表 users」，
  // dmlGenerator 随后拿连表结果的列去拼 users 的 UPDATE/DELETE WHERE，改错行。
  const fromClause = extractFromClause(upper)
  if (fromClause === undefined) return false
  if (/[,()]/.test(fromClause)) return false

  // 投影必须全是列引用或 `*`。表达式、聚合、函数调用一律判只读 ——
  // 它们回写不到单一列上，让 dmlGenerator 拿去拼 WHERE 会打错行。
  const projectionMatch = s.match(/^\s*SELECT\s+([\s\S]+?)\s+FROM\b/i)
  if (!projectionMatch) return false
  const projections = projectionMatch[1].split(',').map(item => item.trim()).filter(Boolean)
  if (!projections.length) return false
  if (projections.some(item => !COLUMN_REFERENCE.test(item))) return false
  return true
}

/** 四方言引用标识符 + 裸标识符。`$#@` 是 Oracle / SQL Server 合法标识符字符。 */
const IDENTIFIER_PART = '(?:`[^`]+`|"[^"]+"|\\[[^\\]]+\\]|[A-Za-z_][\\w$#@]*)'

/** `col` / `t.col` / `db.t.col` / `*`，允许点号前后有空格。 */
const COLUMN_REFERENCE = new RegExp(
  `^(?:${IDENTIFIER_PART}\\s*\\.\\s*)*(?:${IDENTIFIER_PART}|\\*)$`
)

/**
 * 剥掉块注释和行注释。
 *
 * 注意这是个**粗剥**：不认字符串边界，所以 `SELECT '--' FROM t` 里引号内的 `--`
 * 也会被当注释剥掉。这里可以接受，因为剥完只用于「是不是可编辑 SELECT」这个
 * 保守判定 —— 剥错只会让判定更保守（更多判只读），不会把不可编辑的判成可编辑。
 * 真正需要精确字符串边界的切分走 `sqlScriptSplitter`，那边是逐字符状态机。
 */
function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '').trim()
}

/**
 * FROM 之后、下一个顶层子句关键字之前的那一段（已大写的输入）。
 *
 * 切到关键字为止而不是切到行尾，是因为 FROM 之外的子句里合法地存在逗号，
 * 拿它们当连表信号会把正常单表查询误判成只读：
 * - MySQL `LIMIT 10, 20`
 * - `ORDER BY a, b`
 * - WHERE 里的函数调用 `COALESCE(a, b)`
 *
 * JOIN / UNION / GROUP BY / HAVING / INTO / DISTINCT 在调用点已经先行拦掉，
 * 这里只需覆盖剩下的终止关键字。
 */
const FROM_CLAUSE_TERMINATOR = new RegExp(
  '\\b(?:WHERE|ORDER\\s+BY|LIMIT|OFFSET|FETCH|FOR\\s+UPDATE|FOR\\s+SHARE|WINDOW'
  + '|CONNECT\\s+BY|START\\s+WITH|PIVOT|UNPIVOT|INTERSECT|EXCEPT|MINUS|SAMPLE|TABLESAMPLE)\\b'
)

function extractFromClause(upperSql: string): string | undefined {
  const fromToken = upperSql.match(/\bFROM\b/)
  if (!fromToken || fromToken.index === undefined) return undefined
  let rest = upperSql.slice(fromToken.index + fromToken[0].length)
  const semicolon = rest.indexOf(';')
  if (semicolon >= 0) rest = rest.slice(0, semicolon)
  const terminator = rest.match(FROM_CLAUSE_TERMINATOR)
  if (terminator && terminator.index !== undefined) rest = rest.slice(0, terminator.index)
  return rest.trim()
}

/**
 * 从可编辑 SELECT 里取回写目标表名，不可编辑时返回 undefined。
 *
 * 取的是最后一段：`db.schema.tbl` → `tbl`。四方言引用符都会被剥掉，
 * 因为下游 `dmlGenerator` 会按目标方言重新加引用符，这里带着原引用符传下去会双重引用。
 */
export function extractEditableSelectTableName(sql: string, dbType?: string): string | undefined {
  if (!isEditableSelect(sql, dbType)) return undefined
  const s = stripSqlComments(sql)
  const match = s.match(/\bFROM\s+((?:`[^`]+`|"[^"]+"|\[[^\]]+\]|[^\s,;(])+)/i)
  if (!match) return undefined
  const parts = match[1].match(/`[^`]+`|"[^"]+"|\[[^\]]+\]|[^.]+/g) || []
  const raw = parts[parts.length - 1]?.trim()
  if (!raw) return undefined
  if ((raw.startsWith('`') && raw.endsWith('`')) || (raw.startsWith('"') && raw.endsWith('"'))) {
    return raw.slice(1, -1)
  }
  if (raw.startsWith('[') && raw.endsWith(']')) return raw.slice(1, -1)
  return raw
}

/**
 * 从可编辑 SELECT 的限定表名中取 schema 段。
 *
 * 只返回倒数第二段：`catalog.schema.table` → `schema`；裸表没有 schema。
 * MySQL 的 `database.table` 也能被语法解析出前缀，因此调用方必须按数据库层级策略
 * 决定是否采用该值，避免把 catalog 误当 schema。
 */
export function extractEditableSelectSchemaName(sql: string, dbType?: string): string | undefined {
  if (!isEditableSelect(sql, dbType)) return undefined
  const s = stripSqlComments(sql)
  const qualifiedIdentifier = new RegExp(
    `\\bFROM\\s+(${IDENTIFIER_PART}(?:\\s*\\.\\s*${IDENTIFIER_PART})+)`,
    'i'
  )
  const match = s.match(qualifiedIdentifier)
  if (!match) return undefined
  const parts = match[1].match(new RegExp(IDENTIFIER_PART, 'g')) || []
  const raw = parts.at(-2)?.trim()
  if (!raw) return undefined
  if ((raw.startsWith('`') && raw.endsWith('`')) || (raw.startsWith('"') && raw.endsWith('"'))) {
    return raw.slice(1, -1)
  }
  if (raw.startsWith('[') && raw.endsWith(']')) return raw.slice(1, -1)
  return raw
}
