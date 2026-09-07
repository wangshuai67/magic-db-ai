import type {
  CustomDelimitedExtractorConfig,
  DelimitedExtractorOptions,
  Extractor,
  ExtractorInput,
} from './types'
import { escapeUnicode, formatTextValue, resolveColumns } from './valueFormatter'

type ResolvedDelimitedOptions = Omit<
  DelimitedExtractorOptions,
  'includeHeader' | 'delimiter' | 'rowDelimiter' | 'quoteCharacter' | 'escapeMode' | 'alwaysQuote' | 'prefix' | 'suffix'
> & Required<Pick<
  DelimitedExtractorOptions,
  'includeHeader' | 'delimiter' | 'rowDelimiter' | 'quoteCharacter' | 'escapeMode' | 'alwaysQuote' | 'prefix' | 'suffix'
>>

const CONFIG_LIMITS = Object.freeze({
  id: 64,
  label: 128,
  fileExtension: 16,
  mimeType: 128,
  delimiter: 16,
  rowDelimiter: 16,
  quoteCharacter: 1,
  nullText: 64,
  emptyStringText: 64,
  prefix: 1024,
  suffix: 1024,
  columnOrder: 512,
})

const SAFE_CUSTOM_KEYS = new Set([
  'version',
  'id',
  'label',
  'fileExtension',
  'mimeType',
  'includeHeader',
  'delimiter',
  'rowDelimiter',
  'quoteCharacter',
  'escapeMode',
  'alwaysQuote',
  'preventFormulaInjection',
  'prefix',
  'suffix',
  'nullText',
  'emptyStringText',
  'dateTime',
  'unicodeEscape',
  'columnOrder',
])

function assertStringLimit(name: keyof typeof CONFIG_LIMITS, value: unknown, allowEmpty = true): void {
  if (typeof value !== 'string') throw new Error(`${name} must be a string`)
  if (!allowEmpty && value.length === 0) throw new Error(`${name} must not be empty`)
  if (value.length > CONFIG_LIMITS[name]) throw new Error(`${name} exceeds ${CONFIG_LIMITS[name]} characters`)
}

function validateSeparator(name: 'delimiter' | 'rowDelimiter', value: string): void {
  assertStringLimit(name, value, false)
}

function resolveOptions(
  defaults: DelimitedExtractorOptions,
  options: DelimitedExtractorOptions = {},
): ResolvedDelimitedOptions {
  const resolved: ResolvedDelimitedOptions = {
    ...defaults,
    ...options,
    includeHeader: options.includeHeader ?? defaults.includeHeader ?? true,
    delimiter: options.delimiter ?? defaults.delimiter ?? ',',
    rowDelimiter: options.rowDelimiter ?? defaults.rowDelimiter ?? '\n',
    quoteCharacter: options.quoteCharacter ?? defaults.quoteCharacter ?? '"',
    escapeMode: options.escapeMode ?? defaults.escapeMode ?? 'quote',
    alwaysQuote: options.alwaysQuote ?? defaults.alwaysQuote ?? false,
    prefix: options.prefix ?? defaults.prefix ?? '',
    suffix: options.suffix ?? defaults.suffix ?? '',
  }
  validateSeparator('delimiter', resolved.delimiter)
  validateSeparator('rowDelimiter', resolved.rowDelimiter)
  assertStringLimit('quoteCharacter', resolved.quoteCharacter, false)
  assertStringLimit('prefix', resolved.prefix)
  assertStringLimit('suffix', resolved.suffix)
  if (resolved.escapeMode !== 'quote' && resolved.escapeMode !== 'backslash') {
    throw new Error(`Unsupported escapeMode: ${String(resolved.escapeMode)}`)
  }
  return resolved
}

function backslashEscape(value: string, options: ResolvedDelimitedOptions): string {
  let escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
  if (!['\n', '\r', '\r\n'].includes(options.rowDelimiter)) {
    escaped = escaped.split(options.rowDelimiter).join(`\\${options.rowDelimiter}`)
  }
  escaped = options.delimiter === '\t'
    ? escaped.replace(/\t/g, '\\t')
    : escaped.split(options.delimiter).join(`\\${options.delimiter}`)
  return escaped.split(options.quoteCharacter).join(`\\${options.quoteCharacter}`)
}

function quoteEscape(value: string, options: ResolvedDelimitedOptions): string {
  const mustQuote = options.alwaysQuote
    || value.includes(options.delimiter)
    || value.includes(options.quoteCharacter)
    || value.includes(options.rowDelimiter)
    || /[\r\n]/.test(value)
  if (!mustQuote) return value
  const escaped = value.split(options.quoteCharacter).join(options.quoteCharacter.repeat(2))
  return `${options.quoteCharacter}${escaped}${options.quoteCharacter}`
}

function formatCell(value: unknown, options: ResolvedDelimitedOptions): string {
  const text = formatTextValue(value, { ...options, unicodeEscape: 'preserve' })
  const safeText = options.preventFormulaInjection
    && typeof value === 'string'
    && /^[=+\-@\t\r]/.test(text)
    ? `'${text}`
    : text
  const escaped = options.escapeMode === 'backslash'
    ? backslashEscape(safeText, options)
    : quoteEscape(safeText, options)
  return escapeUnicode(escaped, options.unicodeEscape)
}

export function formatDelimited(
  input: ExtractorInput,
  options: DelimitedExtractorOptions = {},
): string {
  const resolved = resolveOptions({}, options)
  const columns = resolveColumns(input.columns, resolved)
  const lines: string[] = []

  if (resolved.includeHeader) {
    lines.push(columns.map(column => formatCell(column.header ?? column.key, resolved)).join(resolved.delimiter))
  }
  for (const row of input.rows) {
    lines.push(columns.map(column => formatCell(row[column.key], resolved)).join(resolved.delimiter))
  }
  return `${resolved.prefix}${lines.join(resolved.rowDelimiter)}${resolved.suffix}`
}

export function createDelimitedExtractor(
  descriptor: Omit<Extractor<DelimitedExtractorOptions>, 'format'>,
  defaults: DelimitedExtractorOptions,
): Extractor<DelimitedExtractorOptions> {
  return Object.freeze({
    ...descriptor,
    format(input: ExtractorInput, options: DelimitedExtractorOptions = {}) {
      return formatDelimited(input, resolveOptions(defaults, options))
    },
  })
}

function validateDateTimeConfig(value: unknown): void {
  if (value === undefined) return
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new Error('dateTime must be a plain object')
  }
  const record = value as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (!['mode', 'timeZone', 'includeMilliseconds', 'invalidDateText'].includes(key)) {
      throw new Error(`Unsupported dateTime option: ${key}`)
    }
  }
  if (record.mode !== undefined && !['iso', 'epoch-millis', 'zoned'].includes(record.mode as string)) {
    throw new Error(`Unsupported dateTime mode: ${String(record.mode)}`)
  }
  if (record.timeZone !== undefined) {
    if (typeof record.timeZone !== 'string' || record.timeZone.length === 0 || record.timeZone.length > 128) {
      throw new Error('dateTime.timeZone must contain 1 to 128 characters')
    }
  }
  if (record.includeMilliseconds !== undefined && typeof record.includeMilliseconds !== 'boolean') {
    throw new Error('dateTime.includeMilliseconds must be a boolean')
  }
  if (record.invalidDateText !== undefined) {
    if (typeof record.invalidDateText !== 'string' || record.invalidDateText.length > 64) {
      throw new Error('dateTime.invalidDateText must not exceed 64 characters')
    }
  }
}

export function validateCustomDelimitedConfig(config: unknown): CustomDelimitedExtractorConfig {
  if (!config || typeof config !== 'object' || Array.isArray(config) || Object.getPrototypeOf(config) !== Object.prototype) {
    throw new Error('Custom extractor config must be a plain object')
  }
  const record = config as Record<string, unknown>
  for (const [key, value] of Object.entries(record)) {
    if (!SAFE_CUSTOM_KEYS.has(key)) throw new Error(`Unsupported custom extractor option: ${key}`)
    if (typeof value === 'function' || typeof value === 'symbol') {
      throw new Error('Executable custom extractor values are not allowed')
    }
  }
  if (record.version !== 1) throw new Error(`Unsupported custom extractor config version: ${String(record.version)}`)
  assertStringLimit('id', record.id, false)
  if (!/^custom:[a-z0-9][a-z0-9-]*$/.test(record.id as string)) {
    throw new Error('Custom extractor id must match custom:[a-z0-9-]+')
  }
  assertStringLimit('label', record.label, false)
  assertStringLimit('fileExtension', record.fileExtension, false)
  if (!/^[a-z0-9]+$/i.test(record.fileExtension as string)) throw new Error('fileExtension must be alphanumeric')
  if (record.mimeType !== undefined) assertStringLimit('mimeType', record.mimeType, false)
  if (record.includeHeader !== undefined && typeof record.includeHeader !== 'boolean') {
    throw new Error('includeHeader must be a boolean')
  }
  if (record.alwaysQuote !== undefined && typeof record.alwaysQuote !== 'boolean') {
    throw new Error('alwaysQuote must be a boolean')
  }
  if (record.preventFormulaInjection !== undefined && typeof record.preventFormulaInjection !== 'boolean') {
    throw new Error('preventFormulaInjection must be a boolean')
  }
  if (record.escapeMode !== undefined && !['quote', 'backslash'].includes(record.escapeMode as string)) {
    throw new Error(`Unsupported escapeMode: ${String(record.escapeMode)}`)
  }
  if (record.unicodeEscape !== undefined && !['preserve', 'ascii'].includes(record.unicodeEscape as string)) {
    throw new Error(`Unsupported unicodeEscape: ${String(record.unicodeEscape)}`)
  }
  if (record.delimiter !== undefined) validateSeparator('delimiter', record.delimiter as string)
  if (record.rowDelimiter !== undefined) validateSeparator('rowDelimiter', record.rowDelimiter as string)
  if (record.quoteCharacter !== undefined) assertStringLimit('quoteCharacter', record.quoteCharacter, false)
  if (record.nullText !== undefined) assertStringLimit('nullText', record.nullText)
  if (record.emptyStringText !== undefined) assertStringLimit('emptyStringText', record.emptyStringText)
  if (record.prefix !== undefined) assertStringLimit('prefix', record.prefix)
  if (record.suffix !== undefined) assertStringLimit('suffix', record.suffix)
  if (record.columnOrder !== undefined) {
    if (!Array.isArray(record.columnOrder) || record.columnOrder.length > CONFIG_LIMITS.columnOrder) {
      throw new Error(`columnOrder must contain at most ${CONFIG_LIMITS.columnOrder} keys`)
    }
    if (record.columnOrder.some(key => typeof key !== 'string')) throw new Error('columnOrder keys must be strings')
  }
  validateDateTimeConfig(record.dateTime)
  const sanitized = {
    ...record,
    dateTime: record.dateTime === undefined
      ? undefined
      : Object.freeze({ ...(record.dateTime as Record<string, unknown>) }),
    columnOrder: record.columnOrder === undefined
      ? undefined
      : Object.freeze([...(record.columnOrder as string[])]),
  }
  return Object.freeze(sanitized) as unknown as CustomDelimitedExtractorConfig
}

export function createCustomDelimitedExtractor(config: unknown): Extractor<never> {
  const validated = validateCustomDelimitedConfig(config)
  const {
    id,
    label,
    fileExtension,
    mimeType = 'text/plain;charset=utf-8',
    version: _version,
    ...defaults
  } = validated
  return createDelimitedExtractor(
    { id, label, fileExtension, mimeType },
    defaults,
  ) as Extractor<never>
}
