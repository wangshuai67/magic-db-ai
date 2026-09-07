import dayjs from 'dayjs'

type DatabaseTemporalParts = {
  year?: string
  month?: string
  day?: string
  hour?: string
  minute?: string
  second?: string
  fraction?: string
  offset?: string
}

function parseDatabaseTemporal(value: string): DatabaseTemporalParts | null {
  const dateTime = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(value)
  if (dateTime) {
    return {
      year: dateTime[1], month: dateTime[2], day: dateTime[3],
      hour: dateTime[4], minute: dateTime[5], second: dateTime[6],
      fraction: dateTime[7], offset: dateTime[8]
    }
  }
  const time = /^(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:?\d{2})?$/.exec(value)
  if (!time) return null
  return { hour: time[1], minute: time[2], second: time[3], fraction: time[4], offset: time[5] }
}

function formatDatabaseTemporal(value: string, pattern: string): string | null {
  const parts = parseDatabaseTemporal(value)
  if (!parts) return null
  const needsDate = /YYYY|MM|DD/.test(pattern)
  const needsTime = /HH|mm|ss|S/.test(pattern)
  const needsOffset = /Z/.test(pattern)
  if ((needsDate && !parts.year) || (needsTime && !parts.hour) || (needsOffset && !parts.offset)) return null

  return pattern.replace(/YYYY|MM|DD|HH|mm|ss|S{1,9}|ZZ|Z/g, token => {
    if (token[0] === 'S') return ((parts.fraction || '') + '000000000').slice(0, token.length)
    if (token === 'Z') {
      if (parts.offset === 'Z') return 'Z'
      return parts.offset?.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2') || token
    }
    if (token === 'ZZ') return parts.offset === 'Z' ? 'Z' : (parts.offset?.replace(':', '') || token)
    return ({
      YYYY: parts.year,
      MM: parts.month,
      DD: parts.day,
      HH: parts.hour,
      mm: parts.minute,
      ss: parts.second
    } as Record<string, string | undefined>)[token] || token
  })
}

/**
 * 判断列类型是否为时间类型
 */
export function isTemporalColumnType(dataType: string | null | undefined): boolean {
  if (!dataType) return false
  const normalized = String(dataType).trim().toUpperCase()
  // 覆盖标准时间类型及 PostgreSQL、SQL Server、ClickHouse、云数仓常见扩展；
  // 自定义边界允许 Nullable(DateTime64(3))，同时避免在普通标识符中误匹配。
  return /(?:^|[^A-Z0-9_])(?:DATE32|DATE|TIMETZ|TIME|TIMESTAMPTZ|TIMESTAMP(?:_(?:NTZ|LTZ|TZ))?|SMALLDATETIME|DATETIME(?:2|OFFSET|64)?)(?:$|[^A-Z0-9_])/.test(normalized)
}

/**
 * 格式化时间值，按指定 pattern 格式化。
 * 如果 pattern 为空或解析失败，返回原值。
 *
 * @param value 单元格值（可能是字符串、数字、Date 等）
 * @param pattern dayjs 格式模板，如 'YYYY-MM-DD HH:mm:ss'
 * @returns 格式化后的字符串，失败时返回原值的字符串表示
 */
export function formatTemporalValue(value: unknown, pattern: string): string {
  if (value == null) return ''
  if (!pattern || !pattern.trim()) return String(value)

  // 数据库时间字符串优先按字段格式化，避免 dayjs 截到毫秒或按系统时区换算 offset。
  if (typeof value === 'string') {
    const formatted = formatDatabaseTemporal(value, pattern)
    if (formatted !== null) return formatted
  }

  // Date / epoch 等其它输入继续交给 dayjs。
  let parsed = dayjs(value as any)
  if (!parsed.isValid()) {
    // 尝试常见格式严格解析（支持空格分隔的 datetime）
    const strictPatterns = [
      'YYYY-MM-DD HH:mm:ss',
      'YYYY-MM-DD HH:mm:ss.SSS',
      'YYYY-MM-DDTHH:mm:ss',
      'YYYY-MM-DDTHH:mm:ss.SSS',
      'YYYY-MM-DD',
      'HH:mm:ss'
    ]
    for (const fmt of strictPatterns) {
      parsed = dayjs(String(value), fmt, true)
      if (parsed.isValid()) break
    }
  }

  if (parsed.isValid()) {
    return parsed.format(pattern)
  }

  // 解析失败，返回原值
  return String(value)
}

/**
 * 预设的日期时间格式模板列表（供设置页面下拉选择）
 */
export const DATE_TIME_PATTERNS = [
  'YYYY-MM-DD HH:mm:ss',
  'YYYY-MM-DD HH:mm:ss.SSS',
  'YYYY/MM/DD HH:mm:ss',
  'YYYY-MM-DD',
  'YYYY/MM/DD',
  'MM-DD HH:mm',
  'HH:mm:ss'
]
