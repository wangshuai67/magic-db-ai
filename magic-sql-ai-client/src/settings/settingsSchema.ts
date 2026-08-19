import type {
  AccentColor,
  DangerousSqlConfirm,
  KeywordCase,
  UiThemeMode,
  Wallpaper
} from '../stores/ui'
import { DEFAULT_LOCALE, type AppLocale } from '../i18n'
import { DEFAULT_MAX_RESULT_RUNS } from '../utils/workbench/resultRuns'

export const SUPPORTED_THEME_MODES: readonly UiThemeMode[] = ['dark', 'light', 'auto']
export const SUPPORTED_ACCENT_COLORS: readonly AccentColor[] = ['blue', 'purple', 'cyan', 'green', 'amber', 'orange', 'red', 'pink']
export const SUPPORTED_WALLPAPERS: readonly Wallpaper[] = ['none', 'aurora', 'nebula', 'mesh', 'frost', 'particles', 'custom']
export const SUPPORTED_DENSITIES = ['compact', 'cozy'] as const
export const SUPPORTED_KEYWORD_CASES: readonly KeywordCase[] = ['upper', 'lower', 'preserve']
export const SUPPORTED_DANGEROUS_SQL_POLICIES: readonly DangerousSqlConfirm[] = ['always', 'prod-only', 'never']

/**
 * 「查询超时」允许填 0 = 不超时。
 *
 * 本地个人客户端里长查询（大表 count、跨库 join、迁移前的核对）是正常用法，
 * 30s 之后由客户端单方面 abort 掉，用户看到的是「执行被取消」而不是数据库的真实反馈，
 * 排查成本反而更高。所以下限是 0（不超时），由用户按需要自己设上限。
 * 上限保留一个足够大的值，仅用于挡住输入法误打出的天文数字。
 */
export const QUERY_TIMEOUT_SEC_MIN = 0
export const QUERY_TIMEOUT_SEC_MAX = 86_400

/** 结果行数上限的可填区间；上限必须与后端 `sql.query.hard-max-rows` 一致。 */
export const RESULT_ROW_LIMIT_MIN = 100
export const RESULT_ROW_LIMIT_MAX = 100_000

export { MAX_RESULT_RUNS_MIN, MAX_RESULT_RUNS_MAX } from '../utils/workbench/resultRuns'

export const DEFAULT_SETTINGS = {
  locale: DEFAULT_LOCALE as AppLocale,
  themeMode: 'dark' as UiThemeMode,
  accentColor: 'purple' as AccentColor,
  wallpaper: 'none' as Wallpaper,
  wallpaperOpacity: 92,
  density: 'cozy' as typeof SUPPORTED_DENSITIES[number],
  fontSize: 13,
  // 0 = 不超时。查询能跑多久由数据库和用户决定，客户端不默认替它砍断。
  queryTimeoutSec: 0,
  resultRowLimit: 1000,
  // 默认自动统计总数：绝大多数表不大，COUNT 很快，用户翻到后面时页码和总数直接可用。
  // 真正的大表上 COUNT(*) 可能比取第一页慢一到两个数量级 —— 它在后台独立请求里跑，
  // 不阻塞首屏；介意这次额外查询的用户可以在设置里关掉。
  // 结果不足一页时总数本来就能免费推导出来，这个开关对小结果集没有影响。
  autoCalculateTotalRows: true,
  // 每个 SQL Tab 保留多少个结果标签。每个结果都攥着一整页数据，大表下就是几十 MB，
  // 所以这是拿内存换「回头看上一次执行」的能力，超出上限按 LRU 淘汰（活动/固定/运行中的不动）。
  maxResultRuns: DEFAULT_MAX_RESULT_RUNS,
  autoCommit: true,
  // 多语句脚本里某句失败后是否停下。默认 true（停下，便于定位第一处错误），
  // 但这是用户的选择而不是产品的规定，所以做成可持久化设置而非硬编码。
  sqlStopOnError: true,
  editorTabSize: 2 as 2 | 4,
  keywordCase: 'upper' as KeywordCase,
  autoSave: false,
  sqlSyntaxCheck: true,
  sqlSnippetSuggestions: true,
  // 默认不弹二次确认：本地客户端里 DROP/DELETE 是用户自己敲的，权限也是自己的账号，
  // 每次都拦一下只是把「确认」训练成肌肉记忆。需要保险绳的用户改成 prod-only / always。
  dangerousSqlConfirm: 'never' as DangerousSqlConfirm,
  // 生产环境保护：仅在 dangerousSqlConfirm 会弹窗时生效，把 PROD 连接的确认升级为
  // 「必须手打 EXECUTE」。关掉则 PROD 与其它环境一视同仁走普通确认。
  prodProtection: true,
  aiDefaultProvider: 'gpt-4.1',
  aiStreaming: true,
  aiShowCost: true,
  aiTemperature: 0.3,
  // 日期时间显示格式：空 = 保持数据库原值，设置后对时间列套用格式化
  // 示例：'YYYY-MM-DD HH:mm:ss'、'YYYY/MM/DD'、'MM-DD HH:mm'
  dateTimeDisplayFormat: ''
}

export function pickString<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  const text = String(value ?? '')
  return allowed.includes(text as T) ? (text as T) : null
}

export function parseNumberSetting(value: unknown, min: number, max: number): number | null {
  const n = Number(value)
  return Number.isFinite(n) && n >= min && n <= max ? n : null
}

export function parseBoolSetting(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  if (value === 'true') return true
  if (value === 'false') return false
  return null
}
