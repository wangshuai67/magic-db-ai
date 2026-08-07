import * as monaco from 'monaco-editor'

/**
 * SQL 编辑器主题（Monaco `defineTheme`）。
 *
 * 为什么要自己定义主题，而不是继续用原版 `vs` / `vs-dark`：
 * 1. **底色和 App 不是一套**。原版 dark 背景是 `#1E1E1E`（中性灰黑），而本项目的
 *    `--bg-panel` 是 `#222830`（冷灰蓝）。theme.css 里没有任何 `.monaco-editor`
 *    覆盖，于是编辑器是一块灰黑补丁贴在冷色面板上。
 * 2. **原版主题吃不到 theme.css 的 8 套 `data-accent`**。光标、当前行号、选区
 *    全是 VS Code 的蓝，用户换了强调色编辑器不跟。
 * 3. **颜色层级太扁**。基底 Monarch 只产出 keyword / predefined / identifier /
 *    string / number / comment / operator / delimiter 这几类，原版主题给的区分度
 *    在深色下尤其弱 —— 表名、列名、别名全落在 `identifier`（默认前景色）。
 *
 * 与 `applySqlHighlighting`（sqlTokenizer.ts）的关键区别：**这里可以重复调用**。
 * `setMonarchTokensProvider` 重注册会让所有已打开 model 全量重新分词，所以那边做了
 * 幂等；而 `defineTheme` 只是替换一张颜色表，不触发重新分词，因此强调色变化时直接
 * 重新 define + `setTheme` 即可。
 *
 * token 名不带 `.sql` 后缀：Monarch 会给 token 补 `tokenPostfix`（`keyword` →
 * `keyword.sql`），而 Monaco 主题规则是按 `.` 分段做前缀匹配的，写基名即可命中，
 * 且能同时覆盖 `comment` 与 `comment.quote` 这种父子关系。
 */

/** 主题注册名。原版 `vs` / `vs-dark` 作为注册失败时的兜底。 */
export const SQL_THEME_DARK = 'magic-sql-dark'
export const SQL_THEME_LIGHT = 'magic-sql-light'

export type SqlThemeVariant = 'dark' | 'light'

/**
 * 编辑器字体。theme.css 里的 `--font-mono` 早就有这套字栈，但两处
 * `monaco.editor.create` 都没传 `fontFamily`，一直用的是 Monaco 默认字栈。
 *
 * 这里写成 TS 常量而不是 `var(--font-mono)`：Monaco 要用这个值做字符宽度实测
 * （FontMeasurements），拿一个未解析的 `var()` 会量不准，进而影响光标定位。
 */
export const EDITOR_FONT_FAMILY =
  "ui-monospace, 'Cascadia Code', 'SFMono-Regular', Menlo, Monaco, Consolas, 'Liberation Mono', monospace"

/** theme.css 里各 accent 预设的 `--accent` 都是纯 6 位 hex，可直接透给 Monaco。 */
const DEFAULT_ACCENT: Record<SqlThemeVariant, string> = {
  dark: '#5b9aff',
  light: '#4b87ff'
}

/** 只接受 `#RRGGBB`。见 readAccentColor 的注释。 */
const HEX6_RE = /^#[0-9a-fA-F]{6}$/

/** 一套变体的完整取色。字段镜像 theme.css，改配色时两边一起改。 */
interface SqlPalette {
  /** 编辑器底色，对齐 --bg-panel */
  bg: string
  /** 当前行底色 */
  lineHighlight: string
  /** 浮层（suggest / hover）底色，对齐 --bg-elevated */
  elevated: string
  border: string
  text: string
  textDim: string
  /** 行号（非当前行）。比 textDim 再弱一档，让代码本身成为视觉主体 */
  lineNumber: string
  /* ── 语法色 ── */
  keyword: string
  predefined: string
  string: string
  number: string
  comment: string
  /**
   * 词形操作符（AND / OR / IN / LIKE / IS / NULL / UNION / JOIN…）。
   * 自带 sql 定义把这些词归到 `operator` 而非 `keyword`，它们表达的是语句结构，
   * 所以取和关键字同一色相但不加粗 —— 结构感一致，层级又比 SELECT/FROM 低一档。
   */
  operator: string
  /** 符号操作符（`= <> + - * /`）。纯标点，压到中性灰蓝往后退，别和语义色抢注意力 */
  operatorSymbol: string
  /** 数据类型名（VARCHAR / BIGINT / TIMESTAMP…）。见 sqlTokenizer.ts 的 token `type` */
  datatype: string
  /** 表名位置的标识符（token `identifier.table`） */
  table: string
  delimiter: string
  identifier: string
  /** 引号包裹的标识符（`\`tbl\``、`[tbl]`、`"tbl"`）的引号本身 */
  quoted: string
  bracket1: string
  bracket2: string
  bracket3: string
  whitespace: string
  indentGuide: string
  indentGuideActive: string
  /** 选区/高亮统一由 accent 派生，这里只给透明度，保证跟随强调色 */
  selectionAlpha: number
  selectionHighlightAlpha: number
  wordHighlightAlpha: number
  findMatchAlpha: number
  findHighlightAlpha: number
  /**
   * suggest 列表选中行底色的透明度。比 selectionHighlight 高一档：
   * 选中行的描述文字（`.details-label`）自带 opacity 0.7，底色太淡会分不出选中行。
   */
  suggestSelectedAlpha: number
}

const PALETTE: Record<SqlThemeVariant, SqlPalette> = {
  // 冷灰蓝底（--bg-panel #222830）。取色思路：
  // 关键字用紫罗兰而不是蓝 —— 蓝已经被 accent（光标/选区/行号）占了，关键字再用蓝
  // 就和 UI 色撞在一起，整块看上去只有一个色相，这是上一版"不高级"的主因。
  // 紫(关键字) / 蓝(函数) / 绿(字符串) / 橙(数字) 四个色相拉开，饱和度统一压在
  // 中低档，避免霓虹感；标识符只比正文亮一点，让彩色只落在真正有语义的 token 上。
  dark: {
    bg: '#222830',
    lineHighlight: '#272e38',
    elevated: '#272e38',
    border: '#39414f',
    text: '#c8d3e3',
    textDim: '#8a97ab',
    lineNumber: '#5a6577',
    keyword: '#c3a6f5',
    predefined: '#7fb0f2',
    string: '#8fc98a',
    number: '#e0a878',
    comment: '#5f6b7e',
    operator: '#b79ae4',
    operatorSymbol: '#93a4bd',
    datatype: '#5fc9b0',
    table: '#ef9fb4',
    delimiter: '#7d8798',
    identifier: '#d3dcea',
    quoted: '#8a97ab',
    bracket1: '#e0c07a',
    bracket2: '#c3a6f5',
    bracket3: '#86d0c8',
    whitespace: '#39414f',
    indentGuide: '#2e3540',
    indentGuideActive: '#454f5f',
    selectionAlpha: 0.26,
    selectionHighlightAlpha: 0.14,
    wordHighlightAlpha: 0.18,
    findMatchAlpha: 0.38,
    findHighlightAlpha: 0.2,
    suggestSelectedAlpha: 0.3
  },
  // 白底（--bg-panel #ffffff）：保持和深色同一组色相（紫/蓝/绿/橙），但压明度提
  // 饱和 —— 白底上浅色一律糊，每个语法色都按 4.5:1 以上对正文底色取。
  light: {
    bg: '#ffffff',
    lineHighlight: '#f4f7fb',
    elevated: '#fbfcfe',
    border: '#dde3ec',
    text: '#242b38',
    textDim: '#5a6577',
    lineNumber: '#a3adbd',
    keyword: '#7c3aed',
    predefined: '#1d4ed8',
    string: '#0f7a52',
    number: '#a2571b',
    comment: '#8a95a6',
    operator: '#6d28d9',
    operatorSymbol: '#5a6577',
    datatype: '#0f766e',
    table: '#be185d',
    delimiter: '#69748a',
    identifier: '#2f3846',
    quoted: '#69748a',
    bracket1: '#a2571b',
    bracket2: '#7c3aed',
    bracket3: '#0f766e',
    whitespace: '#dde3ec',
    indentGuide: '#eef1f6',
    indentGuideActive: '#c9d2df',
    selectionAlpha: 0.2,
    selectionHighlightAlpha: 0.13,
    wordHighlightAlpha: 0.16,
    findMatchAlpha: 0.32,
    findHighlightAlpha: 0.18,
    suggestSelectedAlpha: 0.2
  }
}

/**
 * `#RRGGBB` + 透明度 → `#RRGGBBAA`（Monaco 的颜色解析接受 8 位 hex）。
 * alpha 超出 [0,1] 会夹住，避免生成非法颜色让整个主题注册失败。
 */
export function withAlpha(hex: string, alpha: number): string {
  const clamped = Math.min(1, Math.max(0, alpha))
  const suffix = Math.round(clamped * 255).toString(16).padStart(2, '0')
  return `${hex}${suffix}`
}

/**
 * 读 theme.css 当前生效的 `--accent`，让编辑器跟随 8 套 `data-accent` 预设。
 *
 * 为什么要校验 `#RRGGBB`：theme.css 里不少变量是 `color-mix(in srgb, ...)`，
 * `getComputedStyle` 在不同浏览器/版本下会返回 `rgb()` 甚至 `oklab()`，Monaco 的
 * 颜色解析吃不准，喂进去会让 defineTheme 整体抛错。`--accent` 目前在所有 accent
 * 预设里都是纯 hex，但这里不赌它以后不变 —— 认不出就退回默认色。
 */
export function readAccentColor(variant: SqlThemeVariant): string {
  const fallback = DEFAULT_ACCENT[variant]
  // SSR / vitest node 环境没有 document
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return fallback
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()
    return HEX6_RE.test(raw) ? raw : fallback
  } catch {
    return fallback
  }
}

/**
 * 构造主题数据。
 *
 * @param variant 深/浅色
 * @param accent  强调色（`#RRGGBB`）。非法值退回该变体的默认强调色。
 */
/**
 * 编辑器色板 → Monaco 的 `colors` 映射。
 *
 * 这里的取值必须带 `#`（与 `rules[].foreground` 的裸 hex 相反），带透明度的用
 * 8 位 hex。缩进参考线用的是 `*1` 后缀的新 id（0.34 之后 Monaco 把
 * `editorIndentGuide.background` 标记为 deprecated）。
 */
function buildThemeColors(
  p: SqlPalette,
  accent: string
): monaco.editor.IStandaloneThemeData['colors'] {
  return {
    'editor.background': p.bg,
    'editor.foreground': p.text,
    'editorLineNumber.foreground': p.lineNumber,
    'editorLineNumber.activeForeground': accent,
    'editorCursor.foreground': accent,
    'editor.lineHighlightBackground': p.lineHighlight,
    'editor.selectionBackground': withAlpha(accent, p.selectionAlpha),
    'editor.inactiveSelectionBackground': withAlpha(accent, p.selectionHighlightAlpha),
    'editor.selectionHighlightBackground': withAlpha(accent, p.selectionHighlightAlpha),
    'editor.wordHighlightBackground': withAlpha(accent, p.wordHighlightAlpha),
    'editor.wordHighlightStrongBackground': withAlpha(accent, p.wordHighlightAlpha),
    'editor.findMatchBackground': withAlpha(accent, p.findMatchAlpha),
    'editor.findMatchHighlightBackground': withAlpha(accent, p.findHighlightAlpha),
    'editorBracketMatch.background': withAlpha(accent, p.wordHighlightAlpha),
    'editorBracketMatch.border': accent,
    'editorWhitespace.foreground': p.whitespace,
    'editorIndentGuide.background1': p.indentGuide,
    'editorIndentGuide.activeBackground1': p.indentGuideActive,
    'editorBracketHighlight.foreground1': p.bracket1,
    'editorBracketHighlight.foreground2': p.bracket2,
    'editorBracketHighlight.foreground3': p.bracket3,
    'editorBracketHighlight.unexpectedBracket.foreground': p.operator,
    'editorWidget.background': p.elevated,
    'editorWidget.border': p.border,
    'editorWidget.foreground': p.text,
    'editorHoverWidget.background': p.elevated,
    'editorHoverWidget.border': p.border,
    'editorHoverWidget.foreground': p.text,
    'editorSuggestWidget.background': p.elevated,
    'editorSuggestWidget.border': p.border,
    'editorSuggestWidget.foreground': p.text,
    'editorSuggestWidget.selectedBackground': withAlpha(accent, p.suggestSelectedAlpha),
    // 这三项必须显式给：Monaco 的默认 selectedForeground 是**纯白**（跟随
    // list.activeSelectionForeground，深浅主题都一样），而我们的选中底色是半透明
    // accent 铺在浮层底色上。浅色主题下就是白字压在浅蓝上，再叠 Monaco 给描述文字
    // 的 opacity: 0.7，描述直接看不见。跟随正文色才对。
    'editorSuggestWidget.selectedForeground': p.text,
    'editorSuggestWidget.selectedIconForeground': p.text,
    // 匹配到的子串高亮：非选中行用 accent，选中行底色已经是 accent 了，
    // 再用同色就看不出来，改用关键字色
    'editorSuggestWidget.highlightForeground': accent,
    'editorSuggestWidget.focusHighlightForeground': p.keyword,
    'editorOverviewRuler.border': p.border,
    'editorGutter.background': p.bg
  }
}

export function buildSqlEditorTheme(
  variant: SqlThemeVariant,
  accent: string = DEFAULT_ACCENT[variant]
): monaco.editor.IStandaloneThemeData {
  const p = PALETTE[variant]
  const ac = HEX6_RE.test(accent) ? accent : DEFAULT_ACCENT[variant]

  return {
    base: variant === 'dark' ? 'vs-dark' : 'vs',
    // 继承原版规则：本项目只重定义 SQL 用到的 token，其余语言（json / 日志等）
    // 仍要有可用的高亮，inherit: false 会让它们全部掉成默认前景色。
    inherit: true,
    rules: [
      { token: '', foreground: p.identifier.slice(1) },
      { token: 'keyword', foreground: p.keyword.slice(1), fontStyle: 'bold' },
      { token: 'predefined', foreground: p.predefined.slice(1) },
      { token: 'string', foreground: p.string.slice(1) },
      { token: 'number', foreground: p.number.slice(1) },
      { token: 'comment', foreground: p.comment.slice(1), fontStyle: 'italic' },
      // 数据类型名。自带 sql 定义把 VARCHAR / BIGINT 和 SELECT 一样丢进 keywords，
      // 建表语句整片同色；sqlTokenizer 把它们拆到 token `type` 后在这里单独取色
      { token: 'type', foreground: p.datatype.slice(1) },
      { token: 'operator', foreground: p.operator.slice(1) },
      { token: 'operator.symbol', foreground: p.operatorSymbol.slice(1) },
      { token: 'delimiter', foreground: p.delimiter.slice(1) },
      { token: 'identifier', foreground: p.identifier.slice(1) },
      // 表名位置的标识符。注意规则顺序不决定优先级，Monaco 按 token 名的点分段
      // 做最长前缀匹配，`identifier.table` 比 `identifier` 更具体，会赢
      // 不加粗：关键字已经占了加粗，表名再加粗整屏就有两种重量，反而糊。
      // 位置本来就固定在 FROM/JOIN 之后，单靠色相就足够认出来
      { token: 'identifier.table', foreground: p.table.slice(1) },
      // 引号本身单独着色，内容仍是 identifier —— 让 `\`order\`` 这类被引用的
      // 名字在一片标识符里能认出来
      { token: 'identifier.quote', foreground: p.quoted.slice(1) }
    ],
    colors: buildThemeColors(p, ac)
  }
}

/** 注册是否成功。失败时 sqlThemeName() 退回内置主题，编辑器仍可用。 */
let registered = false
/** 上次注册用的强调色，用于跳过重复 defineTheme。 */
let registeredAccent: string | null = null

/**
 * 注册（或按新强调色重新注册）深浅两套主题。
 *
 * 与 `applySqlHighlighting` 不同，这个函数**可以重复调用**：`defineTheme` 只更新
 * 主题数据，不会触发重新分词；而 `setMonarchTokensProvider` 会让所有已打开 model
 * 全量重扫。切换 accent 时就是靠重复调用 + `setTheme` 生效的。
 *
 * @param accent 强调色，默认从 `--accent` 读。
 * @returns 是否注册成功。
 */
export function registerSqlEditorThemes(accent?: string): boolean {
  const darkAccent = accent ?? readAccentColor('dark')
  const lightAccent = accent ?? readAccentColor('light')
  // 同一个 accent 重复注册没有意义，但也不能因此吞掉首次失败后的重试
  if (registered && registeredAccent === `${darkAccent}|${lightAccent}`) return true
  try {
    monaco.editor.defineTheme(SQL_THEME_DARK, buildSqlEditorTheme('dark', darkAccent))
    monaco.editor.defineTheme(SQL_THEME_LIGHT, buildSqlEditorTheme('light', lightAccent))
    registered = true
    registeredAccent = `${darkAccent}|${lightAccent}`
  } catch (err) {
    // 颜色非法 / Monaco 版本差异都会走到这里。高亮退化成内置主题，不阻断编辑器创建。
    console.warn('[sqlEditorTheme] defineTheme 失败，回退内置主题', err)
    registered = false
    registeredAccent = null
  }
  return registered
}

/**
 * 取当前该用的主题名。注册失败时给内置主题，避免 `setTheme` 拿到未注册的名字抛错。
 */
export function sqlThemeName(variant: SqlThemeVariant): string {
  if (!registered) return variant === 'dark' ? 'vs-dark' : 'vs'
  return variant === 'dark' ? SQL_THEME_DARK : SQL_THEME_LIGHT
}

/** 仅测试用：清掉注册状态。 */
export function resetSqlEditorThemeCache(): void {
  registered = false
  registeredAccent = null
}

