/**
 * SQL 文本清理工具。
 *
 * 历史背景：曾有一版 formatSql 用正则在关键字前/逗号后/括号处强行加换行，
 * 用于"修复后端压缩 SQL"。但真正的根因是 SSE 传输层 token 未 JSON 编码导致
 * 换行丢失（已修复）。那段正则在含中文注释、反引号、嵌套括号的复杂 DDL 上
 * 会互相干扰、误删字符（如 utf4_unicode_ / TABLEuser）。
 * 现在 SQL 原样到达，无需任何重排版，formatSql 仅做无害的空白归一。
 */

/**
 * 轻量整理 SQL：只清理多余空行和首尾空白，绝不改动内容或重排版。
 */
export function formatSql(sql: string): string {
  if (!sql) return ''
  return sql.replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * 清理 Markdown 代码块标记
 */
export function cleanMarkdownCodeBlock(text: string): string {
  if (!text) return ''

  let cleaned = text

  // 移除 ```sql 和 ``` 标记
  cleaned = cleaned.replace(/^```\s*sql\s*\n?/i, '')
  cleaned = cleaned.replace(/\n?```\s*$/i, '')
  cleaned = cleaned.replace(/^```\s*\n?/i, '')

  return cleaned.trim()
}

/**
 * 智能格式化 SQL - 结合清理和格式化
 */
export function smartFormatSql(sql: string): string {
  // 1. 先清理 Markdown 标记
  let cleaned = cleanMarkdownCodeBlock(sql)

  // 2. 再格式化 SQL
  let formatted = formatSql(cleaned)

  return formatted
}
