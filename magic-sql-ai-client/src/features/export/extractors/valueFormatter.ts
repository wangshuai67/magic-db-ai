import type {
  ColumnSelectionOptions,
  DateTimeFormatOptions,
  ExtractorColumn,
  UnicodeEscapeMode,
  ValueFormatOptions,
} from './types'

const DEFAULT_INVALID_DATE_TEXT = 'Invalid Date'

function binaryBytes(value: unknown): Uint8Array | null {
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (!ArrayBuffer.isView(value)) return null
  return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function padMilliseconds(milliseconds: number): string {
  return String(milliseconds).padStart(3, '0')
}

function zonedDateTime(value: Date, options: DateTimeFormatOptions): string {
  const timeZone = options.timeZone || 'UTC'
  let formatter: Intl.DateTimeFormat
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
  } catch {
    throw new Error(`Invalid IANA time zone: ${timeZone}`)
  }

  const parts = Object.fromEntries(
    formatter.formatToParts(value).map(part => [part.type, part.value]),
  )
  const milliseconds = options.includeMilliseconds === false
    ? ''
    : `.${padMilliseconds(value.getUTCMilliseconds())}`
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${milliseconds}[${timeZone}]`
}

export function formatDateTime(value: Date, options: DateTimeFormatOptions = {}): string {
  if (Number.isNaN(value.getTime())) {
    return options.invalidDateText ?? DEFAULT_INVALID_DATE_TEXT
  }

  switch (options.mode ?? 'iso') {
    case 'iso': {
      const iso = value.toISOString()
      return options.includeMilliseconds === false
        ? iso.replace(/\.\d{3}Z$/, 'Z')
        : iso
    }
    case 'epoch-millis':
      return String(value.getTime())
    case 'zoned':
      return zonedDateTime(value, options)
  }
}

export function escapeUnicode(value: string, mode: UnicodeEscapeMode = 'preserve'): string {
  if (mode === 'preserve') return value
  let output = ''
  for (const character of value) {
    const codePoint = character.codePointAt(0)!
    if (codePoint <= 0x7f) {
      output += character
      continue
    }
    if (codePoint <= 0xffff) {
      output += `\\u${codePoint.toString(16).padStart(4, '0')}`
      continue
    }
    const adjusted = codePoint - 0x10000
    const high = 0xd800 + (adjusted >> 10)
    const low = 0xdc00 + (adjusted & 0x3ff)
    output += `\\u${high.toString(16).padStart(4, '0')}\\u${low.toString(16).padStart(4, '0')}`
  }
  return output
}

export function formatTextValue(value: unknown, options: ValueFormatOptions = {}): string {
  if (value === null || value === undefined) return options.nullText ?? '\\N'
  if (value === '') return options.emptyStringText ?? ''
  if (value instanceof Date) {
    return escapeUnicode(formatDateTime(value, options.dateTime), options.unicodeEscape)
  }
  if (typeof value === 'bigint') return value.toString()

  const bytes = binaryBytes(value)
  if (bytes) return `0x${bytesToHex(bytes)}`

  let text: string
  if (typeof value === 'object') {
    try {
      text = JSON.stringify(normalizeJsonValue(value, options))
    } catch (error) {
      throw new Error(`Unable to serialize export value: ${error instanceof Error ? error.message : String(error)}`)
    }
  } else if (typeof value === 'number' && !Number.isFinite(value)) {
    text = String(value)
  } else {
    text = String(value)
  }
  return escapeUnicode(text, options.unicodeEscape)
}

export function normalizeJsonValue(
  value: unknown,
  options: ValueFormatOptions = {},
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return formatDateTime(value, options.dateTime)
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') return escapeUnicode(value, options.unicodeEscape)

  const bytes = binaryBytes(value)
  if (bytes) return `0x${bytesToHex(bytes)}`

  if (Array.isArray(value)) {
    if (seen.has(value)) throw new Error('Circular value is not supported')
    seen.add(value)
    const normalized = value.map(item => normalizeJsonValue(item, options, seen))
    seen.delete(value)
    return normalized
  }

  if (typeof value === 'object') {
    if (seen.has(value)) throw new Error('Circular value is not supported')
    seen.add(value)
    const normalized = Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [
        escapeUnicode(key, options.unicodeEscape),
        normalizeJsonValue(nested, options, seen),
      ]),
    )
    seen.delete(value)
    return normalized
  }

  return String(value)
}

export function resolveColumns(
  columns: readonly ExtractorColumn[],
  options: ColumnSelectionOptions = {},
): readonly ExtractorColumn[] {
  const byKey = new Map<string, ExtractorColumn>()
  for (const column of columns) {
    if (!column.key) throw new Error('Extractor column key must not be empty')
    if (byKey.has(column.key)) throw new Error(`Duplicate extractor column key: ${column.key}`)
    byKey.set(column.key, column)
  }

  if (!options.columnOrder) return [...columns]

  const selected = new Set<string>()
  return options.columnOrder.map(key => {
    if (selected.has(key)) throw new Error(`Duplicate columnOrder key: ${key}`)
    selected.add(key)
    const column = byKey.get(key)
    if (!column) throw new Error(`Unknown columnOrder key: ${key}`)
    return column
  })
}
