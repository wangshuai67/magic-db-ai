import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock('element-plus', () => ({
  ElMessage: { warning: vi.fn(), success: vi.fn(), error: vi.fn() },
}))

import {
  formatResultGrid,
  formatResultGridClipboard,
  formatResultGridHeaders,
} from '../../features/export/resultGridAdapter'
import { useResultExport, type ResultState } from '../../utils/resultExport'

const columns = [
  { prop: 'id', label: 'ID' },
  { prop: 'name', label: 'Name' },
]

describe('result grid extractor wiring', () => {
  it('keeps the existing CSV profile byte-compatible for common database values', () => {
    expect(formatResultGrid('csv', [
      ...columns,
      { prop: 'note', label: 'Note' },
    ], [{ id: 1, name: 'A,B', note: null }], {
      includeHeader: true,
      rowDelimiter: '\n',
      nullText: '\\N',
      prefix: '\uFEFF',
    })).toBe('\uFEFFID,Name,Note\n1,"A,B",\\N')
  })

  it('copies rows as headerless TSV by default and deterministically escapes boundaries', () => {
    expect(formatResultGridClipboard('tsv', columns, [{ id: 1, name: 'A\tB\nC\\D' }]))
      .toBe('1\tA\\tB\\nC\\\\D')
    expect(formatResultGridClipboard('tsv', columns, [{ id: null, name: '' }]))
      .toBe('\t')
  })

  it('supports explicit TSV headers and header-only copying', () => {
    expect(formatResultGridClipboard('tsv', columns, [{ id: 1, name: 'Alice' }], { includeHeader: true }))
      .toBe('ID\tName\n1\tAlice')
    expect(formatResultGridHeaders(columns)).toBe('ID\tName')
  })

  it('formats Markdown with headers and escaped pipes/newlines', () => {
    expect(formatResultGridClipboard('markdown', columns, [{ id: 1, name: 'A|B\nC' }], { includeHeader: true }))
      .toBe('| ID | Name |\n| --- | --- |\n| 1 | A\\|B<br>C |')
  })

  it('uses column props for JSON and normalizes database edge values', () => {
    const jsonColumns = [
      { prop: 'db_id', label: 'ID' },
      { prop: 'payload', label: 'Payload' },
      { prop: 'missing', label: 'Missing' },
    ]
    const output = formatResultGridClipboard('json', jsonColumns, [{
      db_id: 9007199254740993n,
      payload: { ok: true, nested: 2n },
      missing: undefined,
    }])
    expect(output).toBe(JSON.stringify([{
      db_id: '9007199254740993',
      payload: { ok: true, nested: '2' },
      missing: null,
    }], null, 2))
  })

  it('routes useResultExport CSV, TSV, Markdown, and JSON builders through the shared profiles', () => {
    const state: ResultState = { tableName: 'users', columns }
    const api = useResultExport(ref(state), ref([{ id: 1, name: 'Alice' }]))

    expect(api.buildCsv()).toBe('\uFEFFID,Name\n1,Alice')
    expect(api.buildTsv()).toBe('ID\tName\n1\tAlice')
    expect(api.buildMarkdown()).toBe('| ID | Name |\n| --- | --- |\n| 1 | Alice |')
    expect(api.buildJson()).toBe(JSON.stringify([{ id: 1, name: 'Alice' }], null, 2))
  })

  it('keeps full export on the background path while exposing loaded-result text formats', () => {
    const outputPanel = readFileSync('src/components/workbench/OutputPanel.vue', 'utf8')
    expect(outputPanel).toContain("if (cmd === 'csv_full') startFullExport('CSV')")
    expect(outputPanel).toContain("if (cmd === 'tsv_loaded') exportSmallText('tsv')")
    expect(outputPanel).toContain("if (cmd === 'markdown_loaded') exportSmallText('markdown')")
    expect(outputPanel).toContain("if (cmd === 'json_loaded') exportSmallText('json')")
    expect(outputPanel).toContain("formatResultGrid('tsv', props.resultState.columns, rows")
  })
})
