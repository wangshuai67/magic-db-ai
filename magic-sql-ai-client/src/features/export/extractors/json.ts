import type { ExtractorInput, JsonExtractorOptions } from './types'
import { escapeUnicode, normalizeJsonValue, resolveColumns } from './valueFormatter'

function indentation(pretty: JsonExtractorOptions['pretty']): number | undefined {
  if (pretty === true) return 2
  if (typeof pretty === 'number') return Math.max(0, Math.min(10, Math.trunc(pretty)))
  return undefined
}

export function formatJson(
  input: ExtractorInput,
  options: JsonExtractorOptions = {},
): string {
  const columns = resolveColumns(input.columns, options)
  const propertyNames = columns.map(column => (
    options.propertyNames === 'header' ? (column.header ?? column.key) : column.key
  ))
  const seenPropertyNames = new Set<string>()
  for (const propertyName of propertyNames) {
    if (seenPropertyNames.has(propertyName)) throw new Error(`Duplicate JSON property name: ${propertyName}`)
    seenPropertyNames.add(propertyName)
  }

  const valueOptions = { ...options, unicodeEscape: 'preserve' as const }
  const rows = Array.from(input.rows, row => Object.fromEntries(
    columns.map((column, columnIndex) => {
      const key = propertyNames[columnIndex]
      const rawValue = row[column.key]
      let value: unknown
      if (rawValue === null || rawValue === undefined) {
        value = options.nullMode === 'text' ? (options.nullText ?? '\\N') : null
      } else if (rawValue === '' && options.emptyStringText !== undefined) {
        value = options.emptyStringText
      } else {
        value = normalizeJsonValue(rawValue, valueOptions)
      }
      return [key, value]
    }),
  ))
  const json = JSON.stringify(rows, null, indentation(options.pretty))
  return `${options.prefix ?? ''}${escapeUnicode(json, options.unicodeEscape)}${options.suffix ?? ''}`
}
