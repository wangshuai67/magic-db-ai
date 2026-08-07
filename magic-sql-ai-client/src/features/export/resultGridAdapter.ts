import { formatWithExtractor } from './extractors'
import type {
  BuiltInExtractorId,
  BuiltInExtractorOptions,
  ExtractorColumn,
  ExtractorInput,
} from './extractors'

export interface ResultGridColumn {
  prop: string
  label?: string
}

export type ResultGridClipboardFormat = 'tsv' | 'markdown' | 'json'

function toExtractorColumns(columns: readonly ResultGridColumn[]): readonly ExtractorColumn[] {
  return columns.map(column => ({
    key: column.prop,
    header: column.label || column.prop,
  }))
}

export function createResultGridExtractorInput(
  columns: readonly ResultGridColumn[],
  rows: Iterable<Readonly<Record<string, unknown>>>,
): ExtractorInput {
  return {
    columns: toExtractorColumns(columns),
    rows,
  }
}

export function formatResultGrid<Id extends BuiltInExtractorId>(
  id: Id,
  columns: readonly ResultGridColumn[],
  rows: Iterable<Readonly<Record<string, unknown>>>,
  options?: BuiltInExtractorOptions[Id],
): string {
  return formatWithExtractor(id, createResultGridExtractorInput(columns, rows), options)
}

export function formatResultGridClipboard(
  format: ResultGridClipboardFormat,
  columns: readonly ResultGridColumn[],
  rows: Iterable<Readonly<Record<string, unknown>>>,
  options: { includeHeader?: boolean } = {},
): string {
  const includeHeader = options.includeHeader ?? false
  if (format === 'tsv') {
    return formatResultGrid('tsv', columns, rows, {
      includeHeader,
      nullText: '',
      emptyStringText: '',
      rowDelimiter: '\n',
    })
  }
  if (format === 'markdown') {
    return formatResultGrid('markdown', columns, rows, { includeHeader })
  }
  return formatResultGrid('json', columns, rows, { pretty: 2 })
}

export function formatResultGridHeaders(columns: readonly ResultGridColumn[]): string {
  return formatResultGridClipboard('tsv', columns, [], { includeHeader: true })
}
