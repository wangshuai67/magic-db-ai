export const DEFAULT_AUTO_WIDTH_SAMPLE_LIMIT = 100

export interface DataGridAutoWidthColumn {
  key: string
  title: string
  minWidth?: number
  maxWidth?: number
}

export interface DataGridAutoWidthInput<Row extends Record<string, unknown>> {
  columns: readonly DataGridAutoWidthColumn[]
  rowCount: number
  getRowAt(index: number): Row | undefined
  sampleLimit?: number
  horizontalPadding?: number
}

export interface DataGridAutoWidthResult {
  widths: Record<string, number>
  sampledRows: number
}

function boundedSampleLimit(value?: number): number {
  const limit = value ?? DEFAULT_AUTO_WIDTH_SAMPLE_LIMIT
  if (!Number.isInteger(limit) || limit < 0 || limit > 1000) {
    throw new Error('Data grid auto width sampleLimit must be an integer between 0 and 1000')
  }
  return limit
}

export function estimateDataGridTextWidth(value: unknown): number {
  const text = value === null || value === undefined ? '' : String(value)
  let width = 0
  for (const char of text) {
    if (/^[\u0000-\u007f]$/.test(char)) width += char === '\t' ? 28 : 7
    else width += 14
  }
  return width
}

export function measureDataGridColumnWidths<Row extends Record<string, unknown>>(
  input: DataGridAutoWidthInput<Row>,
): DataGridAutoWidthResult {
  if (!Number.isInteger(input.rowCount) || input.rowCount < 0) {
    throw new Error('Data grid auto width rowCount must be a non-negative integer')
  }
  const sampleLimit = boundedSampleLimit(input.sampleLimit)
  const sampleWindowSize = Math.min(input.rowCount, sampleLimit)
  const padding = input.horizontalPadding ?? 28
  if (!Number.isFinite(padding) || padding < 0) throw new Error('Data grid auto width padding must be non-negative')

  const sampled: Row[] = []
  for (let rowIndex = 0; rowIndex < sampleWindowSize; rowIndex++) {
    const row = input.getRowAt(rowIndex)
    if (row) sampled.push(row)
  }

  const widths: Record<string, number> = {}
  for (const column of input.columns) {
    const minWidth = column.minWidth ?? 60
    const maxWidth = column.maxWidth ?? 480
    if (!Number.isFinite(minWidth) || !Number.isFinite(maxWidth) || minWidth < 0 || maxWidth < minWidth) {
      throw new Error(`Invalid auto width bounds for column ${column.key}`)
    }
    let measured = estimateDataGridTextWidth(column.title) + padding
    for (const row of sampled) {
      measured = Math.max(measured, estimateDataGridTextWidth(row[column.key]) + padding)
    }
    widths[column.key] = Math.min(maxWidth, Math.max(minWidth, Math.ceil(measured)))
  }
  return { widths, sampledRows: sampled.length }
}
