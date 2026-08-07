import * as monaco from 'monaco-editor'
import {
  SQL_DIALECT_IDS,
  getSqlDataTypeWords,
  getSqlFunctions,
  getSqlKeywords,
  type SqlDialectId,
} from './sqlDialect'

/**
 * SQL 语法高亮（Monarch）关键字扩充。
 *
 * Monaco 自带的 `basic-languages/sql` 关键字表是 T-SQL 口味的固定清单，`SHOW`
 * 这种 MySQL/ClickHouse 日常关键字根本不在里面（清单里是 `SET, SETUSER, SHUTDOWN`，
 * 直接跳过了 SHOW）—— 于是 `SHOW TABLES` 在编辑器里是普通标识符色。高亮走 Monarch
 * tokenizer，和补全 provider 是两条独立链路，补全里加了关键字不会让它变色。
 *
 * **为什么高亮不按方言切，而是取全方言并集**（补全是按方言切的，见 sqlDialect.ts）：
 * 1. 编辑器刚打开、还没选连接时方言只能算 generic，而 SHOW 是 mysql/clickhouse 专属，
 *    按方言切的话最常见的场景恰好不变色 —— 正是用户报的那个现象。
 * 2. 认错的代价不对等：补全认错会引导用户写出跑不通的 SQL，高亮认错只是 Oracle 里
 *    `LIMIT` 多上了个色，纯视觉噪音。
 * 3. 只注册一次，切连接不需要重新分词（重注册会让所有已打开 model 全量重新
 *    tokenize），稳定性和性能都更好。
 *
 * 关键点：Monarch 的 root 规则用 `/[\w@#$]+/` 逐「词」取 token，所以多词关键字
 * （`ORDER BY`、`ON DUPLICATE KEY UPDATE`）必须拆成单词再加，整串放进去永远匹配不上。
 *
 * ─── 除关键字之外还做了三件事 ───────────────────────────────
 *
 * **① 类型名单独成色（token `type`）**：自带定义把 `VARCHAR` / `BIGINT` / `TIMESTAMP`
 * 和 `SELECT` 一样丢进 keywords，建表语句里一整片同色。类型表直接复用表设计器那份
 * （`getSqlDataTypeWords`），避免同一份知识两处漂移。判定顺序放在 `@builtinFunctions`
 * 之后：`CHAR` / `LEFT` 这种既是函数又是类型名的词让函数赢，因为它们在 SQL 里
 * 出现在函数位置的次数远多于类型位置。
 *
 * **② 表名按位置着色（token `identifier.table`）**：`FROM` / `JOIN` / `INTO` /
 * `UPDATE` / `TABLE` / `VIEW` 之后进入 `tableRef` 状态，把标识符标成表名。
 * 刻意用「位置」而不是「查 schema 验证存在」：CTE、临时表、跨库限定名、子查询别名
 * 都不在 schema hint 里，用颜色表达「这张表存在」会让一大票合法 SQL 看起来是错的。
 * 「表不存在」属于语法/语义检查的职责（见 sqlValidator.ts），不是高亮的职责。
 * 别名不着色：`FROM t AS x` / `FROM t x` 里 `x` 是别名而非表，`afterTableRef`
 * 状态负责把它按普通标识符放过去。
 *
 * **③ 反引号标识符**：自带 `complexIdentifiers` 只认 `[...]`（T-SQL）和 `"..."`，
 * MySQL/ClickHouse 家族的 `` `col` `` 完全没有规则接手，落到默认色。项目默认口径里
 * MySQL 系占大头，不补的话表名高亮在 `` FROM `users` `` 上直接失效。
 *
 * **④ 非 ASCII 标识符**：自带取词规则是 `/[\w@#$]+/`，而 JS 的 `\w` 只等于
 * `[A-Za-z0-9_]`。于是 `SELECT 编号 FROM 客户订单` 里的中文列名**一个规则都匹配不到**，
 * 只能落到 Monarch 的兜底分支拿到空 token 类型；更糟的是混合标识符会被拆开——
 * `Δvalue` 拆成 `Δ` + `value`，尾巴 `value` 反而被认成关键字着色。中文库表名在本项目
 * 是常见形态，所以取词字符类扩到 `IDENTIFIER_WORD_RE`（见其注释）。
 *
 * **⑤ 字符串里的反斜杠转义**：自带 `string` 状态只认 `''` 双写，于是 MySQL 日常的
 * `'it\'s'` 在 `\'` 处就把字符串**提前收尾**，后面半行全部按代码着色——`AS`、
 * `path_value` 变关键字、真正的收尾引号又开一个新串，整条语句的颜色是反的。
 *
 * **⑥ 带前缀的字面量**：`_utf8mb4'中文'` / `X'4D'` / `B'1010'` 自带定义只认 `N'`，
 * 其余前缀会被取词规则先咬成标识符，字面量被劈成两个 token。
 *
 * **⑦ MySQL `#` 行注释**：自带定义没有这条规则，而切分器（sqlScriptSplitter）对 MySQL
 * 系是按行注释处理的——同一行里高亮显示 `;` 是分隔符、切分器却算在注释里，用户会以为
 * 那一段会被单独执行。见 HASH_COMMENT 注释里的方言取舍。
 */

/** monaco 自带的 sql monarch 定义（无 d.ts，运行时结构见 basic-languages/sql/sql.js）。 */
export type MonarchSqlLanguage = monaco.languages.IMonarchLanguage & {
  keywords?: string[]
  builtinFunctions?: string[]
  operators?: string[]
  datatypes?: string[]
}

/** 表名 token。挂在 `identifier.` 下面，主题少一条规则时能优雅退化成标识符色。 */
export const TABLE_TOKEN = 'identifier.table'

/** 这些关键字之后的标识符按表名着色。 */
export const TABLE_REF_KEYWORDS = ['from', 'into', 'update', 'table', 'view'] as const

/**
 * 自带定义把集合运算和 `ALL` 归进 `operators`，而 Monarch 的 cases 里 `@operators`
 * 排在 `@keywords` 之前，于是 `UNION ALL` 会着成操作符色 —— 和同一句里的 `SELECT`
 * 不同色。这些词表达的是语句结构（跟 `ORDER BY` 同级），不是 `=`、`AND` 那种运算，
 * 因此统一挪到 keywords。
 *
 * 只挪这四个：`JOIN`/`LEFT`/`INNER`/`CROSS` 等仍留在 operators（见 buildRoot 注释），
 * `AND`/`OR`/`IN`/`NOT`/`IS`/`NULL` 也保持 operator，避免把整片着色口径都改掉。
 */
const SET_OPERATOR_KEYWORDS = ['UNION', 'EXCEPT', 'INTERSECT', 'ALL'] as const

/**
 * MySQL `#` 行注释。
 *
 * **为什么要求 `#` 后面不是单词字符**：高亮是全方言并集（见文件头），而 T-SQL 的
 * `#temp` / `##global` 临时表名是合法标识符——无条件把 `#` 当注释开头会让 SQL Server
 * 用户的半条语句变灰。取词规则的字符类本来就含 `#`，所以 `#temp` 会继续走标识符分支。
 *
 * 排除 `>` 是同一笔账的另一头：PG 的 jsonb 路径操作符 `#>` / `#>>` 会被
 * `#` + `.*` 整条吃成注释，`payload#>>'{a,b}'` 后面**半行都变灰**。
 *
 * 代价：MySQL 里紧贴写的 `#comment`（`#` 后直接跟字母）和 `#>` 开头的注释不着注释色。
 * 这类写法远少于 `# comment`，而且**切分**仍按 MySQL 规则把整行当注释（切分器按方言
 * 严格分档，见 sqlScriptSplitter.ts），所以不会出现「高亮说是注释、实际被执行」这种
 * 危险不一致；反向的残留只是少上一个灰色。这条偏差在 mysql.spec.ts 有显式断言。
 */
const HASH_COMMENT = /#(?![\w#>]).*/

/**
 * 带前缀的字符串字面量：字符集引导符 `_utf8mb4'..'`、`N'..'`、hex `X'..'`、bit `B'..'`，
 * 以及 PG 的转义串 `E'..'` 和 Unicode 串 `U&'..'`。
 *
 * 必须整条匹配到开引号（然后交给 `@string` 状态收尾），否则取词规则会先把前缀咬成
 * 一个标识符 token，字面量就被劈开了。
 *
 * `[Uu]&` 排在字母类之前：`U` 本身也在字母类里，先匹配单字母就再也看不到 `&`。
 * 并入联合高亮是安全的——`E'`/`U&'` 在其它方言里不是合法写法，不存在被误认的真实语法。
 */
const PREFIXED_STRING = /(?:_[A-Za-z0-9]+|[Uu]&|[NnXxBbEe])'/

type MonarchRule = monaco.languages.IMonarchLanguageRule
type MonarchState = MonarchRule[]

/**
 * 取词规则的字符类：ASCII 单词字符 + `@#$` + 非 ASCII 字母区间。
 *
 * 不用 `\p{L}`：Monarch 编译正则时不带 `u` flag，Unicode property escape 会直接抛
 * `Invalid regular expression`，只能写码点区间。
 *
 * 区间选择：
 * - `À-ɏ` 拉丁扩展（`café` / `Ärger` / `Łódź`）
 * - `Ͱ-῿` 希腊、西里尔、希伯来、阿拉伯、天城文、泰文等（`Δvalue`）
 * - `぀-ヿ` 日文假名，`㐀-䶿` + `一-鿿` CJK（`客户订单`）
 * - `가-힯` 韩文
 *
 * 刻意**不含** `　-〿`（CJK 标点）和 `＀-￯`（全角形式）：
 * 否则 `a，b` 这类全角逗号会被吞进标识符，把两个列名粘成一个 token。
 *
 * `@` 和 `#` 单独拆出来带 `(?!>)` 守卫：这两个字符既属于标识符（T-SQL 的 `@var` /
 * `#temp`、MySQL 的 `@@GLOBAL`），又是 PG 操作符 `@>` / `#>` / `#>>` 的首字符。
 * 取词规则是贪心的且跑在操作符规则之前，不加守卫时 `payload#>>'{a}'` 会先被咬成
 * 标识符 `payload#`，剩下 `>>` 掉给单字符操作符规则 —— 操作符规则永远等不到机会。
 * 只在**紧跟 `>`** 时让位，所以 `@var` / `#temp` / `a@b` 的取词行为一个字符没变。
 */
const IDENTIFIER_WORD_SOURCE =
  '(?:[\\w$\\u00c0-\\u024f\\u0370-\\u1fff\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uac00-\\ud7af]|[@#](?!>))+'

/** 导出供测试断言字符类边界，不在运行期直接使用（每次 new 避免 lastIndex 共享）。 */
export function identifierWordRe(): RegExp {
  return new RegExp(IDENTIFIER_WORD_SOURCE)
}

/** 拆多词关键字：`ORDER BY` → ['ORDER','BY']，Monarch 只按单词匹配。 */
export function splitKeywordWords(keyword: string): string[] {
  return keyword.split(/\s+/).filter(Boolean)
}

/**
 * 表名位置状态。
 *
 * `tableRef`：还没吃到表名，下一个标识符就是表名。
 * `afterTableRef`：已经吃到表名，后面可能是 `.`（限定名，回到 tableRef 取下一段）、
 * `,`（同级下一张表）、`JOIN`（再来一张），其余一律 pop 回 root —— 别名、`ON`、
 * `WHERE` 都走这条路，所以别名不会被误着色。
 */
function buildTableRefStates(): Record<'tableRef' | 'afterTableRef', MonarchState> {
  return {
    tableRef: [
      { include: '@comments' },
      { include: '@whitespace' },
      // 限定名的分隔点：db.tbl / schema.tbl，两段都算表名位置
      [/\./, 'delimiter'],
      [/,/, 'delimiter'],
      // 反引号 / 方括号 / 双引号包起来的表名。
      // 用 switchTo 而不是 next：next 会把 tableRef 留在栈上，引号状态结束后
      // `afterTableRef` 一 pop 就又落回 tableRef，于是 `` FROM `t` AS u `` 里的 `AS`
      // 被当成下一个表名着色。switchTo 保持栈深不变，pop 直接回 root。
      [/`/, { token: TABLE_TOKEN, switchTo: '@tableRefBacktick' }],
      [/\[/, { token: TABLE_TOKEN, switchTo: '@tableRefBracket' }],
      [/"/, { token: TABLE_TOKEN, switchTo: '@tableRefQuote' }],
      // 子查询 / 函数式表：把括号交回 root 处理
      [/[()]/, { token: '@brackets', next: '@pop' }],
      // DDL 里夹在中间的修饰词，吃掉但不结束表名位置：
      // CREATE TABLE IF NOT EXISTS t / ALTER TABLE ONLY t / CREATE TEMPORARY TABLE t
      [/\b(?:if|not|exists|only|temp|temporary|unlogged)\b/, 'keyword'],
      // 触发词后面**结构上不可能是表名**的关键字：直接退回 root 按原样判定。
      // 不加这条会出现两类误着色（PG 用例实测）：
      //   `BEFORE UPDATE ON account` —— `UPDATE` 触发后 `ON` 被当表名
      //   `SELECT .. INTO STRICT v_balance` —— PL/pgSQL 里 `INTO` 后面是变量不是表
      // 只列结构性冲突的词，不做大而全的关键字排除：漏一个只是少个位置色，
      // 多列一个（比如真有张叫 `set` 的表）会让真表名不着色，代价不对称。
      [/\b(?:on|set|strict|select|values|where|as)\b/, { token: '@rematch', next: '@pop' }],
      [identifierWordRe(), { token: TABLE_TOKEN, switchTo: '@afterTableRef' }],
      // 其它任何字符都说明这不是表名位置了，交回 root
      [/./, { token: '@rematch', next: '@pop' }],
    ],
    afterTableRef: [
      { include: '@comments' },
      { include: '@whitespace' },
      [/\./, { token: 'delimiter', switchTo: '@tableRef' }],
      [/,/, { token: 'delimiter', switchTo: '@tableRef' }],
      // `a JOIN b`：直接接下一张表，不必绕回 root
      [/\bjoin\b/, { token: 'keyword', switchTo: '@tableRef' }],
      [/./, { token: '@rematch', next: '@pop' }],
    ],
  }
}

/**
 * 引号包起来的表名。
 *
 * `doubledRe` 先匹配：`` `a``b` `` / `[a]]b]` / `"a""b"` 里内部双写不结束标识符，
 * 否则表名会在双写处被腰斩、后半段掉回 root 按关键字判定。
 */
function quotedTableState(closeRe: RegExp, doubledRe: RegExp): MonarchState {
  return [
    [doubledRe, TABLE_TOKEN],
    [/[^\]"`]+/, TABLE_TOKEN],
    [closeRe, { token: TABLE_TOKEN, switchTo: '@afterTableRef' }],
  ]
}

/** 把 root 的「取词」规则替换成带 `@datatypes` 的版本，并在前面插入表名位置触发规则。 */
function buildRoot(baseRoot: MonarchState): MonarchState {
  const tableTriggers: MonarchState = [
    [
      new RegExp(`\\b(?:${TABLE_REF_KEYWORDS.join('|')})\\b`),
      { token: 'keyword', next: '@tableRef' },
    ],
    // JOIN 在自带定义里归到 operators（连同 LEFT/INNER/CROSS），这里保持它的 operator
    // 归属不动，只额外承担「后面是表名」的职责
    [/\bjoin\b/, { token: 'operator', next: '@tableRef' }],
    // `:` 不在自带定义的操作符字符类里，任何含 `:` 的写法都会掉进 Monarch 兜底分支拿到
    // **空 token 类型**（主题拿不到 scope，语义归 other）。三条按长度降序补齐：
    //   `:=`  MySQL 赋值            → operator
    //   `::`  PG 类型转换            → operator
    //   `:`   MySQL/Oracle 语句标签（`proc: BEGIN`）、Oracle 绑定变量（`:new`）→ delimiter
    // 单个 `:` 归 delimiter 而不是 operator：它是分隔符号，和自带的 `[;,.]` 同类。
    [/:=/, 'operator.symbol'],
    [/::/, 'operator.symbol'],
    [/:/, 'delimiter'],
    // PG 的多字符操作符里，首字符落在取词字符类（`@` `#`）或压根没被覆盖（`?`）的那几个。
    // 长度降序，`#>>` 必须排在 `#>` 前面，否则 `#>>` 会被切成 `#>` + `>`。
    // 其余 PG 操作符不用列：`&&` `~*` `!~*` `->` `->>` `||` 的每个字符都在自带的单字符
    // 操作符类里，相邻同类型 token 由 monaco 自动合并，出来已经是完整一段 operator.symbol。
    [/#>>/, 'operator.symbol'],
    [/#>/, 'operator.symbol'],
    [/@>/, 'operator.symbol'],
    [/<@/, 'operator.symbol'],
    [/\?[|&]/, 'operator.symbol'],
    // 裸 `?`：jsonb 存在性操作符，也是 JDBC 占位符。自带定义完全没覆盖，不补会掉进
    // Monarch 兜底分支拿到空 token 类型。和 `:` 同理归 delimiter。
    [/\?/, 'delimiter'],
  ]

  /**
   * 兜底：仍然没被任何规则接手的单字符。
   *
   * 实测把 32 个标点逐个放进 `SELECT 1 X 2` 里跑，只剩三个会掉进 Monarch 兜底分支拿到
   * **空 token 类型**：`\` `{` `}`。空类型的后果是主题拿不到任何 scope，这个字符的颜色
   * 由渲染兜底决定、不可控（规范要求 token 类型可判定，本 suite 每个 CASE 都有
   * "没有空 token 类型"这条断言）。
   *
   * 归到 `delimiter` 而不是 `invalid`：`\` 出现在 psql 元命令与 sqlcmd 的 `.\path\x.sql`
   * 里都是**正常内容**，标红会在合法脚本上报假警。`{}` 在 JDBC 转义序列 `{fn NOW()}`、
   * ODBC 日期字面量 `{d '2026-01-01'}` 里同样合法。宁可颜色平淡，不误报错误。
   *
   * 必须排在最后（root 末尾）：只有前面全不命中才轮到它。
   */
  const unmatchedFallback: MonarchState = [[/[\\{}]/, 'delimiter']]

  const rewritten = baseRoot.map(rule => {
    // 符号操作符（`= <> + - * /`）改挂 operator.symbol，和词形操作符（AND/OR/JOIN，
    // 走 cases 里的 @operators）分开着色：前者是标点该往后退，后者表达语句结构。
    // 只动这条顶层字符串 action，cases 内部的 "@operators": "operator" 保持不变。
    if (Array.isArray(rule) && rule[1] === 'operator') {
      return [(rule as [RegExp, string])[0], 'operator.symbol'] as MonarchRule
    }
    const cases = extractWordCases(rule)
    if (!cases) return rule
    const next: Record<string, string> = {}
    for (const [key, value] of Object.entries(cases)) {
      // 顺序即优先级：类型名插在 builtinFunctions 之后、keywords 之前
      if (key === '@keywords') next['@datatypes'] = 'type'
      next[key] = value
    }
    if (!next['@datatypes']) next['@datatypes'] = 'type'
    // 同时把取词字符类换成支持非 ASCII 的版本（见 IDENTIFIER_WORD_SOURCE）：
    // 关键字比对走 cases，字符类放宽只影响「哪些字符算一个词」，不影响关键字判定。
    return [identifierWordRe(), { cases: next }] as MonarchRule
  })

  // 触发规则必须在 comments/whitespace/strings 之后：否则注释或字符串里的 from 会被当关键字。
  // 自带 root 的前两条正是 @comments 和 @whitespace，插在它们后面即可。
  return [
    ...rewritten.slice(0, 2), ...tableTriggers, ...rewritten.slice(2), ...unmatchedFallback,
  ]
}

/** 认出 root 里那条 `[/[\w@#$]+/, { cases: {...} }]` 规则并取出 cases。 */
function extractWordCases(rule: MonarchRule): Record<string, string> | null {
  if (!Array.isArray(rule) || rule.length < 2) return null
  const action = rule[1] as { cases?: Record<string, string> } | undefined
  const cases = action?.cases
  if (!cases || !cases['@keywords']) return null
  return cases
}

/** 给 complexIdentifiers 补上反引号规则（自带定义只有 `[...]` 和 `"..."`）。 */
function withBacktickIdentifier(
  tokenizer: Record<string, MonarchState>
): Record<string, MonarchState> {
  const complex = tokenizer.complexIdentifiers
  if (!Array.isArray(complex)) return tokenizer
  return {
    ...tokenizer,
    complexIdentifiers: [
      ...complex,
      [/`/, { token: 'identifier.quote', next: '@backtickIdentifier' }],
    ],
    backtickIdentifier: [
      // `` 双写必须排在贪心段之前：`[^`]+` 先跑会把内部双写的前半个反引号当收尾
      [/``/, 'identifier'],
      [/[^`]+/, 'identifier'],
      [/`/, { token: 'identifier.quote', next: '@pop' }],
    ],
  }
}

/**
 * `[` 只在**内容像标识符**时才当 T-SQL 引用标识符，否则当普通方括号。
 *
 * 自带定义无条件把 `[` 当 T-SQL 引用标识符开头，于是 PG 的 `ARRAY[1, 2, 3]` 和
 * `matrix[1:2]` 整段被涂成标识符色，数字和逗号一起被吞掉（用例 PG-006 明确要求
 * 「方括号是数组/下标，不是 SQL Server 引用标识符」）。联合高亮里两种含义只能选一个，
 * 所以改成按内容形状判：
 *   - 首字符是字母/`_`/`@`/`#`，且到同一行内的 `]` 之间不含逗号 → `[Order]` / `[Mixed Case]`
 *   - 其它一律普通方括号 → `[1, 2, 3]` / `[1:2]` / `[2]`
 * 排除逗号是为了 `ARRAY[col1, col2]`：逗号出现在 T-SQL 引用标识符里极罕见，
 * 出现在数组构造里是常态。留下的已知偏差是单元素 `ARRAY[col1]`（会被当引用标识符）——
 * 纯着色差异，不影响切分与执行。
 */
function withGuardedBracketIdentifier(
  tokenizer: Record<string, MonarchState>
): Record<string, MonarchState> {
  const complex = tokenizer.complexIdentifiers
  if (!Array.isArray(complex)) return tokenizer
  const rest = complex.filter(
    rule => !(Array.isArray(rule) && (rule[0] as RegExp)?.source === '\\[')
  )
  return {
    ...tokenizer,
    complexIdentifiers: [
      // 首字符字符类含 `$`：sqlcmd 变量当对象名（`USE [$(DatabaseName)];`）是官方写法，
      // 不放进来的话整段会散成 `[` + `$`(number) + `(` + 名字 + `)` + `]` 六个 token，
      // 而切分器把 `[...]` 当一个括号标识符整体处理 —— 又是一处高亮/切分不一致。
      [
        /\[(?=[A-Za-z_@#$][^\],\r\n]*\])/,
        { token: 'identifier.quote', next: '@bracketedIdentifier' },
      ],
      // 守卫不通过时 `[` 在 root 里没有任何规则接手，会掉进 Monarch 兜底分支拿到空
      // token 类型，所以必须补这条兜底。`]` 同理（进不了 @bracketedIdentifier 就没人收）。
      [/[[\]]/, 'delimiter.square'],
      ...rest,
    ],
  }
}

/**
 * 补 Oracle 的 q-string（替代引用字符串）`q'[...]'` / `q'!...!'`。
 *
 * 不补的后果不是"少一种颜色"，而是**半条语句颜色全反**：`q'[it's fine]'` 里的 `'` 会被
 * 自带 strings 规则当普通字符串开头，`it` 后面那个撇号成了收尾引号，剩下
 * `s fine]' AS a, 1 FROM dual;` 整段被当成字符串（实测如此）。切分器早就正确实现了
 * q-string，所以这里属于"高亮说是字符串、切分说不是"的**不一致**，必须补齐。
 *
 * 五种定界形态：`[ ] { } ( ) < >` 四对成对定界符，加上"任意单字符自配对"（如 `q'!..!'`）。
 * 成对的各给一个独立状态；自配对用 Monarch 的参数化状态 `@qStringSame.$1` +
 * 状态内 `$S2` 回引开引号字符。
 *
 * 并入联合高亮的安全性：只在 `q'` **紧邻**且前面是非单词字符时触发。别的方言里
 * `q'...'`（标识符紧贴字符串、中间无空格无逗号）不是合法写法，不存在被误认的真实语法；
 * 判定条件与切分器 `sqlScriptSplitter` 的 q-string 分支逐字对齐（同样要求 `q` 前非单词字符）。
 */
function withOracleQString(
  tokenizer: Record<string, MonarchState>
): Record<string, MonarchState> {
  const strings = tokenizer.strings
  if (!Array.isArray(strings)) return tokenizer
  /** 成对定界符的收尾状态：`<close>'` 收尾，其余一律 string。 */
  const paired = (close: string): MonarchState => [
    [new RegExp(`\\${close}'`), { token: 'string', next: '@pop' }],
    [new RegExp(`[^\\${close}]+`), 'string'],
    [/./, 'string'],
  ]
  return {
    ...tokenizer,
    // 必须排在自带 strings 规则之前：自带的 `'` 规则会先把开引号吃掉。
    strings: [
      [/\b[qQ]'\[/, { token: 'string', next: '@qStringBracket' }],
      [/\b[qQ]'\{/, { token: 'string', next: '@qStringBrace' }],
      [/\b[qQ]'\(/, { token: 'string', next: '@qStringParen' }],
      [/\b[qQ]'</, { token: 'string', next: '@qStringAngle' }],
      // 自配对：定界符不能是引号本身，也不能是空白（Oracle 的限制）
      [/\b[qQ]'([^\s'])/, { token: 'string', next: '@qStringSame.$1' }],
      ...strings,
    ],
    qStringBracket: paired(']'),
    qStringBrace: paired('}'),
    qStringParen: paired(')'),
    qStringAngle: paired('>'),
    // `$S2` = 进入状态时带的参数（`@qStringSame.!` → `$S2` 为 `!`）。
    // 只有**字符串形式**的 regex 会做 `$S` 替换，所以这条不能写成 RegExp 字面量。
    //
    // 这里刻意**不放贪心段**：贪心段要同时排除引号和定界符，而定界符是运行期才知道的任意
    // 字符（可能是 `|` `^` `-` 这类在字符类里有特殊含义的），拼进 `[^...]` 不安全。
    // q-string 通常很短，逐字符走一遍的代价可以忽略。
    qStringSame: [
      { regex: '$S2\'', action: { token: 'string', next: '@pop' } },
      [/./, 'string'],
    ] as unknown as MonarchState,
  }
}

/** 给 comments 状态补 MySQL `#` 行注释（见 HASH_COMMENT）。 */
function withHashComment(
  tokenizer: Record<string, MonarchState>
): Record<string, MonarchState> {
  const comments = tokenizer.comments
  if (!Array.isArray(comments)) return tokenizer
  // 放最前面：`--+.*` 与 `/\*` 都不会以 `#` 开头，顺序不冲突
  return { ...tokenizer, comments: [[HASH_COMMENT, 'comment'], ...comments] }
}

/**
 * 补字符串字面量的两处：反斜杠转义（见文件头 ⑤）与带前缀字面量（⑥）。
 *
 * 反斜杠规则对 PG 的严格模式是过宽的（PG 默认 `'a\'` 里的 `\` 是普通字符），代价是
 * 「以反斜杠结尾的 PG 字符串」少认一个收尾引号；MySQL 系是本项目默认口径的大头，
 * 而漏认反斜杠转义会把**半条语句**的颜色弄反，两害相权取前者。着色下一处引号即自愈。
 */
function withStringEscapes(
  tokenizer: Record<string, MonarchState>
): Record<string, MonarchState> {
  const strings = tokenizer.strings
  const string = tokenizer.string
  if (!Array.isArray(strings) || !Array.isArray(string)) return tokenizer
  return {
    ...tokenizer,
    strings: [[PREFIXED_STRING, { token: 'string', next: '@string' }], ...strings],
    string: [
      [/\\./, 'string.escape'],
      // 贪心段必须**同时排除**反斜杠：只在前面插一条 `\\.` 是没用的——自带的 `[^']+`
      // 会先把 `it\` 连着反斜杠一起吃掉，光标落在 `'` 上，那个引号就成了收尾引号。
      [/[^'\\]+/, 'string'],
      // 行尾的孤立反斜杠（`\` 后面就是换行）两条规则都不匹配，补一条兜底，
      // 免得掉进 Monarch 默认分支拿到空 token 类型
      [/\\/, 'string'],
      ...string.filter(rule => !(Array.isArray(rule) && (rule[0] as RegExp)?.source === "[^']+")),
    ],
  }
}

/**
 * 基底 language 定义 + 关键字/函数扩充，返回**新对象**。
 *
 * 不原地改基底：monaco 的 `language` 是模块级单例，就地 push 会在多次注册后无限
 * 累积，也会污染其它用到 sql 语言的地方。
 *
 * @param dialects 参与并集的方言，缺省全部。
 */
export function buildSqlMonarchLanguage(
  base: MonarchSqlLanguage,
  dialects: readonly SqlDialectId[] = SQL_DIALECT_IDS
): MonarchSqlLanguage {
  // 自带清单是全大写，统一按大写比对去重（Monarch 侧 ignoreCase: true，大小写不敏感）
  const keywords = new Set((base.keywords ?? []).map(k => k.toUpperCase()))
  const functions = new Set((base.builtinFunctions ?? []).map(k => k.toUpperCase()))

  // 集合运算词从 operators 挪到 keywords（见 SET_OPERATOR_KEYWORDS）
  const setOperators = new Set<string>(SET_OPERATOR_KEYWORDS)
  const operators = (base.operators ?? []).filter(op => !setOperators.has(op.toUpperCase()))
  for (const word of setOperators) keywords.add(word)

  for (const dialect of dialects) {
    for (const kw of getSqlKeywords(dialect)) {
      for (const word of splitKeywordWords(kw)) keywords.add(word.toUpperCase())
    }
  }
  for (const dialect of dialects) {
    for (const fn of getSqlFunctions(dialect)) {
      const upper = fn.toUpperCase()
      // 已经是关键字的（如 CAST / LEFT / RIGHT）不重复登记为函数，
      // Monarch cases 里 builtinFunctions 在 keywords 之前判定，会抢色
      if (!keywords.has(upper)) functions.add(upper)
    }
  }

  // 类型名判定在 builtinFunctions 之后，所以和函数重名的（CHAR/LEFT/DATE）让函数赢，
  // 这里直接剔掉，免得留一份永远匹配不到的死条目
  const datatypes = getSqlDataTypeWords().filter(t => !functions.has(t))

  const tokenizer = base.tokenizer as Record<string, MonarchState> | undefined
  const nextTokenizer =
    tokenizer && Array.isArray(tokenizer.root)
      // withOracleQString 必须在 withStringEscapes **之后**包一层：后者往 strings 头部插
      // PREFIXED_STRING，而 q-string 规则要排在它之前（`q'` 里的 `q` 不在前缀清单里，
      // 但自带的裸 `'` 规则会先命中开引号）。
      ? withOracleQString(withStringEscapes(withHashComment(withGuardedBracketIdentifier(withBacktickIdentifier({
          ...tokenizer,
          root: buildRoot(tokenizer.root),
          ...buildTableRefStates(),
          tableRefBacktick: quotedTableState(/`/, /``/),
          tableRefBracket: quotedTableState(/]/, /]]/),
          tableRefQuote: quotedTableState(/"/, /""/),
        })))))
      : tokenizer

  return {
    ...base,
    keywords: Array.from(keywords),
    builtinFunctions: Array.from(functions),
    operators,
    datatypes,
    ...(nextTokenizer ? { tokenizer: nextTokenizer } : {}),
  }
}

/** 已注册标记：重复注册会让所有已打开 model 全量重新分词，纯浪费。 */
let registered = false

/**
 * 注册扩充后的 SQL 高亮。幂等：只有第一次会真的注册。
 * 拿不到 monaco 自带定义时不注册，保持自带高亮 —— 宁可少几个关键字，
 * 也不要用一份缺规则的定义把字符串/注释高亮弄坏。
 *
 * @returns 本次是否真的注册了
 */
export async function applySqlHighlighting(): Promise<boolean> {
  if (registered) return false
  // 整段兜住：高亮是锦上添花，任何失败都不该让编辑器初始化挂掉，
  // 也不该冒成 unhandled rejection（调用方是 void 调用）。
  try {
    const { language: base } = await import('monaco-editor/esm/vs/basic-languages/sql/sql.js')
    if (!base?.tokenizer) return false
    monaco.languages.setMonarchTokensProvider('sql', buildSqlMonarchLanguage(base))
    registered = true
    return true
  } catch {
    return false
  }
}

/** 测试用：清掉「已注册」记忆。 */
export function resetSqlHighlightingCache(): void {
  registered = false
}
