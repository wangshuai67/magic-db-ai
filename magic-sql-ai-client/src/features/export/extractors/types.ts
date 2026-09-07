export type ExtractorRow = Readonly<Record<string, unknown>>

export interface ExtractorColumn {
  key: string
  header?: string
}

export interface ExtractorInput<Row extends ExtractorRow = ExtractorRow> {
  columns: readonly ExtractorColumn[]
  rows: Iterable<Row>
}

export type UnicodeEscapeMode = 'preserve' | 'ascii'

export interface DateTimeFormatOptions {
  mode?: 'iso' | 'epoch-millis' | 'zoned'
  timeZone?: string
  includeMilliseconds?: boolean
  invalidDateText?: string
}

export interface ValueFormatOptions {
  nullText?: string
  emptyStringText?: string
  dateTime?: DateTimeFormatOptions
  unicodeEscape?: UnicodeEscapeMode
}

export interface ColumnSelectionOptions {
  columnOrder?: readonly string[]
}

export interface DelimitedExtractorOptions extends ValueFormatOptions, ColumnSelectionOptions {
  includeHeader?: boolean
  delimiter?: string
  rowDelimiter?: string
  quoteCharacter?: string
  escapeMode?: 'quote' | 'backslash'
  alwaysQuote?: boolean
  preventFormulaInjection?: boolean
  prefix?: string
  suffix?: string
}

export interface MarkdownExtractorOptions extends ValueFormatOptions, ColumnSelectionOptions {
  includeHeader?: boolean
  prefix?: string
  suffix?: string
  lineBreak?: '<br>' | '<br />' | 'space'
}

export interface JsonExtractorOptions extends ValueFormatOptions, ColumnSelectionOptions {
  pretty?: boolean | number
  nullMode?: 'json-null' | 'text'
  propertyNames?: 'key' | 'header'
  prefix?: string
  suffix?: string
}

export interface ExtractorDescriptor {
  id: string
  label: string
  fileExtension: string
  mimeType: string
}

export interface Extractor<Options> extends ExtractorDescriptor {
  format(input: ExtractorInput, options?: Options): string
}

export type BuiltInExtractorId = 'csv' | 'tsv' | 'markdown' | 'json'

export interface BuiltInExtractorOptions {
  csv: DelimitedExtractorOptions
  tsv: DelimitedExtractorOptions
  markdown: MarkdownExtractorOptions
  json: JsonExtractorOptions
}

export interface CustomDelimitedExtractorConfig extends DelimitedExtractorOptions {
  version: 1
  id: string
  label: string
  fileExtension: string
  mimeType?: string
}
