import { ElMessage } from 'element-plus'
import type { Ref, ComputedRef } from 'vue'
import * as XLSX from 'xlsx'
import { generateUpdateSqlForRow } from './dmlGenerator'
import { saveBlob, textBlob } from './fileDownload'
import { formatResultGrid } from '../features/export/resultGridAdapter'
import { postgresBooleanLiteral } from './sqlBooleanDialect'

export interface ResultColumn { prop: string; label: string }
export interface ResultState {
  columns: ResultColumn[]
  breadcrumb?: string
  tableName?: string
  dbType?: string
  exportTableName?: string
  exportQualifiedName?: string[]
}

export interface ExportArtifact {
  filename: string
  format: 'CSV' | 'TSV' | 'MARKDOWN' | 'JSON' | 'XLSX' | 'INSERT SQL'
  rowCount: number
  size: number
}

function binaryBytes(value: unknown): Uint8Array | null {
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (!ArrayBuffer.isView(value)) return null
  return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

export function normalizeExportValue(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Date) return value.toISOString()
  const bytes = binaryBytes(value)
  if (bytes) return `0x${bytesToHex(bytes)}`
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value, (_key, nested) => typeof nested === 'bigint' ? nested.toString() : nested)
    } catch {
      return String(value)
    }
  }
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value)
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  return String(value)
}

export function escapeSqlValue(value: unknown, dbType = 'MYSQL'): string {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'boolean') return postgresBooleanLiteral(value, dbType) ?? (value ? 'TRUE' : 'FALSE')
  if (value instanceof Date) return `'${value.toISOString()}'`

  const bytes = binaryBytes(value)
  if (bytes) {
    const hex = bytesToHex(bytes)
    const upper = dbType.toUpperCase().replace(/[\s_-]/g, '')
    if (upper === 'POSTGRESQL' || upper === 'POSTGRES' || upper === 'PGSQL' || upper === 'GREENPLUM' || upper === 'COCKROACHDB' || upper === 'OPENGAUSS') {
      return `decode('${hex}', 'hex')`
    }
    if (upper === 'SQLSERVER' || upper === 'MSSQL') return `0x${hex}`
    return `X'${hex}'`
  }

  const normalized = normalizeExportValue(value)
  const text = String(normalized ?? '')
  // 仅规范数字字面量才裸输出：带前导零的 '001' / '013800138000' 必须加引号，
  // 否则会被当数值解析、丢掉前导零（VARCHAR 列存的编码/手机号会被改写）
  if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(text)) return text
  return `'${text.replace(/'/g, "''")}'`
}

export function escapeCsvValue(value: unknown): string {
  const normalized = normalizeExportValue(value)
  if (normalized === null) return '\\N'
  const text = String(normalized)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return ''
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export async function downloadBlob(filename: string, content: string | Blob, mime = 'text/plain'): Promise<boolean> {
  const blob = content instanceof Blob ? content : textBlob(content, mime)
  try {
    return await saveBlob(filename, blob)
  } catch (error: any) {
    ElMessage.error('\u4fdd\u5b58\u5931\u8d25: ' + (error?.message || '\u672a\u77e5\u9519\u8bef'))
    return false
  }
}

function getTableName(state: ResultState): string {
  if (state.exportTableName?.trim()) return state.exportTableName.trim()
  if (state.tableName?.trim()) return state.tableName.trim()
  const parts = (state.breadcrumb || '').split('\u00b7').map(item => item.trim()).filter(Boolean)
  return parts.length >= 2 ? (parts.at(-1) || 'result') : 'result'
}

function quoteId(name: string, dbType = 'MYSQL'): string {
  const upper = dbType.toUpperCase().replace(/[\s_-]/g, '')
  if (upper === 'SQLSERVER' || upper === 'MSSQL') return `[${name.replace(/]/g, ']]')}]`
  if (['POSTGRESQL', 'POSTGRES', 'PGSQL', 'GREENPLUM', 'ORACLE', 'OPENGAUSS', 'GAUSSDB', 'KINGBASE', 'KINGBASEES', 'COCKROACHDB', 'H2', 'DB2', 'DM', 'DAMENG', 'XUGUDB', 'XUGU', 'OCEANBASEORACLE'].includes(upper)) {
    return `"${name.replace(/"/g, '""')}"`
  }
  return '`' + name.replace(/`/g, '``') + '`'
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function useResultExport(
  resultState: Ref<ResultState> | ComputedRef<ResultState>,
  filteredRows: Ref<Record<string, unknown>[]> | ComputedRef<Record<string, unknown>[]>,
  dbType: string | Ref<string> | ComputedRef<string> = 'MYSQL'
) {
  function currentDbType() { return resultState.value.dbType || (typeof dbType === 'string' ? dbType : dbType.value) }
  function tableName() { return getTableName(resultState.value) }
  function qualifiedTableName() {
    const parts = resultState.value.exportQualifiedName?.filter(Boolean)
    return (parts?.length ? parts : [tableName()]).map(part => quoteId(part, currentDbType())).join('.')
  }
  function hasExportableRows(rows: Record<string, unknown>[]) {
    if (rows.length) return true
    ElMessage.warning('\u5f53\u524d\u7ed3\u679c\u4e3a\u7a7a\uff0c\u6682\u65e0\u53ef\u5bfc\u51fa\u7684\u6570\u636e')
    return false
  }
  function buildCsv(): string {
    return formatResultGrid('csv', resultState.value.columns, filteredRows.value, {
      includeHeader: true,
      rowDelimiter: '\n',
      nullText: '\\N',
      prefix: '\uFEFF',
    })
  }
  function buildTsv(): string {
    return formatResultGrid('tsv', resultState.value.columns, filteredRows.value, {
      includeHeader: true,
      rowDelimiter: '\n',
      nullText: '\\N',
    })
  }
  function buildMarkdown(): string {
    return formatResultGrid('markdown', resultState.value.columns, filteredRows.value, {
      includeHeader: true,
    })
  }
  function buildJson(): string {
    return formatResultGrid('json', resultState.value.columns, filteredRows.value, {
      pretty: 2,
    })
  }
  function buildInsertForRow(row: Record<string, unknown>): string {
    const columns = resultState.value.columns.map(column => column.prop)
    const dialect = currentDbType()
    return `INSERT INTO ${qualifiedTableName()} (${columns.map(column => quoteId(column, dialect)).join(', ')}) VALUES (${columns.map(column => escapeSqlValue(row[column], dialect)).join(', ')});`
  }
  function buildInsertSql(): string {
    return filteredRows.value.map(buildInsertForRow).join('\n')
  }
  function buildUpdateForRow(row: Record<string, unknown>, primaryKeyColumns: string[] = []): string {
    // 与 buildInsertForRow 保持一致：导出的 UPDATE 也要带限定前缀，
    // 否则 SQLServer / Oracle 下非默认 schema 的表执行时会报对象不存在
    const parts = resultState.value.exportQualifiedName?.filter(Boolean) || []
    const qualifier = parts.length > 1 ? parts[parts.length - 2] : undefined
    return generateUpdateSqlForRow(tableName(), row, primaryKeyColumns, currentDbType(), qualifier)
  }
  function buildXlsxBlob(): Blob {
    const { columns } = resultState.value
    const rows = filteredRows.value
    const sheetRows = [
      columns.map(column => column.label),
      ...rows.map(row => columns.map(column => normalizeExportValue(row[column.prop])))
    ]
    const worksheet = XLSX.utils.aoa_to_sheet(sheetRows)
    worksheet['!cols'] = columns.map(column => ({
      wch: Math.min(80, Math.max(
        String(column.label).length,
        ...rows.slice(0, 200).map(row => String(normalizeExportValue(row[column.prop]) ?? '').length)
      ) + 2)
    }))
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Data')
    const bytes = XLSX.write(workbook, { bookType: 'xlsx', type: 'array', compression: true }) as ArrayBuffer
    return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  }
  async function saveExport(
    extension: string,
    format: ExportArtifact['format'],
    content: string | Blob,
    mime: string
  ): Promise<ExportArtifact | undefined> {
    const rows = filteredRows.value
    if (!hasExportableRows(rows)) return
    const filename = `${tableName()}-${Date.now()}.${extension}`
    const blob = content instanceof Blob ? content : textBlob(content, mime)
    const saved = await downloadBlob(filename, blob)
    if (!saved) return
    const artifact = { filename, format, rowCount: rows.length, size: blob.size }
    ElMessage.success(`\u5df2\u5bfc\u51fa ${filename}\uff08${format}\uff0c${rows.length} \u884c\uff0c${formatSize(blob.size)}\uff09`)
    return artifact
  }
  async function exportCsv() {
    if (!hasExportableRows(filteredRows.value)) return
    return saveExport('csv', 'CSV', buildCsv(), 'text/csv')
  }
  async function exportTsv() {
    if (!hasExportableRows(filteredRows.value)) return
    return saveExport('tsv', 'TSV', buildTsv(), 'text/tab-separated-values;charset=utf-8')
  }
  async function exportMarkdown() {
    if (!hasExportableRows(filteredRows.value)) return
    return saveExport('md', 'MARKDOWN', buildMarkdown(), 'text/markdown;charset=utf-8')
  }
  async function exportJson() {
    if (!hasExportableRows(filteredRows.value)) return
    return saveExport('json', 'JSON', buildJson(), 'application/json;charset=utf-8')
  }
  async function exportInsert() {
    if (!hasExportableRows(filteredRows.value)) return
    return saveExport('sql', 'INSERT SQL', buildInsertSql(), 'application/sql')
  }
  async function exportXls() {
    if (!hasExportableRows(filteredRows.value)) return
    return saveExport('xlsx', 'XLSX', buildXlsxBlob(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  }

  return {
    exportCsv,
    exportTsv,
    exportMarkdown,
    exportJson,
    exportInsert,
    exportXls,
    buildCsv,
    buildTsv,
    buildMarkdown,
    buildJson,
    buildInsertSql,
    buildXlsxBlob,
    buildInsertForRow,
    buildUpdateForRow,
    tableName,
  }
}
