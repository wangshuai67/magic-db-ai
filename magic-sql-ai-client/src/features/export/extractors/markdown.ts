import type { ExtractorInput, MarkdownExtractorOptions } from './types'
import { escapeUnicode, formatTextValue, resolveColumns } from './valueFormatter'

function escapeMarkdownCell(value: unknown, options: MarkdownExtractorOptions): string {
  const lineBreak = options.lineBreak ?? '<br>'
  const text = formatTextValue(value, { nullText: 'NULL', ...options, unicodeEscape: 'preserve' })
  const escaped = text
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r\n|\r|\n/g, lineBreak === 'space' ? ' ' : lineBreak)
  return escapeUnicode(escaped, options.unicodeEscape)
}

function markdownRow(values: readonly unknown[], options: MarkdownExtractorOptions): string {
  return `| ${values.map(value => escapeMarkdownCell(value, options)).join(' | ')} |`
}

export function formatMarkdown(
  input: ExtractorInput,
  options: MarkdownExtractorOptions = {},
): string {
  const columns = resolveColumns(input.columns, options)
  const lines: string[] = []
  if (options.includeHeader !== false) {
    lines.push(markdownRow(columns.map(column => column.header ?? column.key), options))
    lines.push(`| ${columns.map(() => '---').join(' | ')} |`)
  }
  for (const row of input.rows) {
    lines.push(markdownRow(columns.map(column => row[column.key]), options))
  }
  return `${options.prefix ?? ''}${lines.join('\n')}${options.suffix ?? ''}`
}
