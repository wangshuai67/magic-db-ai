import { createDelimitedExtractor } from './delimited'
import { formatJson } from './json'
import { formatMarkdown } from './markdown'
import type {
  BuiltInExtractorId,
  BuiltInExtractorOptions,
  Extractor,
  ExtractorDescriptor,
  ExtractorInput,
} from './types'

const CSV_EXTRACTOR = createDelimitedExtractor(
  { id: 'csv', label: 'CSV', fileExtension: 'csv', mimeType: 'text/csv;charset=utf-8' },
  { delimiter: ',', rowDelimiter: '\n', escapeMode: 'quote', quoteCharacter: '"', nullText: '\\N', preventFormulaInjection: true },
)

const TSV_EXTRACTOR = createDelimitedExtractor(
  { id: 'tsv', label: 'TSV', fileExtension: 'tsv', mimeType: 'text/tab-separated-values;charset=utf-8' },
  { delimiter: '\t', rowDelimiter: '\n', escapeMode: 'backslash', quoteCharacter: '"', nullText: '\\N' },
)

const MARKDOWN_EXTRACTOR: Extractor<BuiltInExtractorOptions['markdown']> = Object.freeze({
  id: 'markdown',
  label: 'Markdown',
  fileExtension: 'md',
  mimeType: 'text/markdown;charset=utf-8',
  format: formatMarkdown,
})

const JSON_EXTRACTOR: Extractor<BuiltInExtractorOptions['json']> = Object.freeze({
  id: 'json',
  label: 'JSON',
  fileExtension: 'json',
  mimeType: 'application/json;charset=utf-8',
  format: formatJson,
})

const BUILT_INS: { readonly [Id in BuiltInExtractorId]: Extractor<BuiltInExtractorOptions[Id]> } = Object.freeze({
  csv: CSV_EXTRACTOR,
  tsv: TSV_EXTRACTOR,
  markdown: MARKDOWN_EXTRACTOR,
  json: JSON_EXTRACTOR,
})

export function getBuiltInExtractor<Id extends BuiltInExtractorId>(
  id: Id,
): Extractor<BuiltInExtractorOptions[Id]> {
  return BUILT_INS[id]
}

export function listBuiltInExtractors(): readonly ExtractorDescriptor[] {
  return Object.freeze(Object.values(BUILT_INS).map(({ id, label, fileExtension, mimeType }) => Object.freeze({
    id,
    label,
    fileExtension,
    mimeType,
  })))
}

export function formatWithExtractor<Id extends BuiltInExtractorId>(
  id: Id,
  input: ExtractorInput,
  options?: BuiltInExtractorOptions[Id],
): string {
  const extractor = BUILT_INS[id] as Extractor<BuiltInExtractorOptions[Id]>
  return extractor.format(input, options)
}
