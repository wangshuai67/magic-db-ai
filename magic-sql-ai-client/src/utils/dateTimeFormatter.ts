import dayjs from 'dayjs'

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

  // 尝试解析为 dayjs 对象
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
