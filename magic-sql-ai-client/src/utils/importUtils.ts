/**
 * 数据导入工具
 * 使用成熟 parser 解析 CSV / JSON / SQL，并生成可逐批核对的 INSERT 计划。
 */

import Papa from 'papaparse'
import { q as ddlQ } from './ddlGenerator'
import { splitSqlScriptTexts } from './workbench/sqlScriptSplitter'
import { postgresBooleanLiteral } from './sqlBooleanDialect'

export type ImportCell = string | number | boolean | null
export type ImportFileType = 'csv' | 'json' | 'sql'

export interface ParsedTabularData {
  headers: string[]
  rows: ImportCell[][]
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/** 使用 Papa Parse 解析 CSV，支持 BOM、字段内换行、引号和 CRLF。 */
export function parseCsv(text: string, delimiter = ',', _encoding?: string): ParsedTabularData {
  const normalized = stripBom(text)
  if (!normalized.trim()) return { headers: [], rows: [] }
  const parsed = Papa.parse<string[]>(normalized, {
    delimiter,
    skipEmptyLines: 'greedy',
  })
  if (parsed.errors.length) {
    const detail = parsed.errors
      .map(error => `第 ${(error.row ?? 0) + 1} 行: ${error.message}`)
      .join('; ')
    throw new Error(`CSV 解析失败：${detail}`)
  }
  const data = parsed.data
  const headers = (data.shift() ?? []).map((value, index) => {
    const header = index === 0 ? stripBom(String(value ?? '')) : String(value ?? '')
    return header.trim()
  })
  if (!headers.length || headers.every(header => !header)) return { headers: [], rows: [] }
  const rows = data.map(row => headers.map((_, index) => {
    if (index >= row.length) return null
    const value = String(row[index] ?? '')
    return value === '\\N' ? null : value
  }))
  return { headers, rows }
}

/** 自动检测 CSV 分隔符，检测失败时回退逗号。 */
export function detectDelimiter(text: string): string {
  const parsed = Papa.parse<string[]>(stripBom(text), { preview: 5, skipEmptyLines: 'greedy' })
  return parsed.meta.delimiter || ','
}

/** 只接受 JSON 对象数组；缺失字段保留为 null，值类型不做字符串化。 */
export function parseJson(text: string): ParsedTabularData {
  const trimmed = stripBom(text).trim()
  if (!trimmed) return { headers: [], rows: [] }
  const parsed: unknown = JSON.parse(trimmed)
  if (!Array.isArray(parsed)) throw new Error('JSON 导入仅支持对象数组，根节点必须是数组')
  if (!parsed.length) return { headers: [], rows: [] }
  const records = parsed.map((record, index) => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error(`JSON 第 ${index + 1} 项不是对象`)
    }
    return record as Record<string, unknown>
  })
  const headers: string[] = []
  const seen = new Set<string>()
  for (const record of records) {
    for (const key of Object.keys(record)) {
      if (!seen.has(key)) {
        seen.add(key)
        headers.push(key)
      }
    }
  }
  const rows = records.map(record => headers.map(header => normalizeJsonCell(record[header])))
  return { headers, rows }
}

function normalizeJsonCell(value: unknown): ImportCell {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  return JSON.stringify(value)
}

/** SQL 值转义：null 与空字符串严格区分，并保留 JSON 的数字/布尔类型。 */
function isBooleanColumnType(targetType?: string): boolean {
  return /^\s*(?:BOOLEAN|BOOL|BIT)(?:\s*\([^)]*\))?\s*$/i.test(targetType || '')
}

function sqlVal(value: ImportCell, targetType?: string, dbType?: string): string {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'NULL'
    return String(value)
  }
  if (typeof value === 'boolean') {
    return (isBooleanColumnType(targetType) ? postgresBooleanLiteral(value, dbType) : undefined)
      ?? (value ? '1' : '0')
  }
  if (isBooleanColumnType(targetType)) {
    const normalized = value.trim().toLowerCase()
    if (normalized === 'true' || normalized === 'false') {
      const bool = normalized === 'true'
      return postgresBooleanLiteral(bool, dbType) ?? (bool ? '1' : '0')
    }
  }
  return `'${value.replace(/'/g, "''")}'`
}

function q(name: string, dbType?: string): string {
  return ddlQ(name, dbType || 'MYSQL')
}

function qualifiedTableName(tableName: string, schemaName?: string, dbType?: string): string {
  return schemaName ? `${q(schemaName, dbType)}.${q(tableName, dbType)}` : q(tableName, dbType)
}

function insertBatchSql(table: string, targetColumns: string[], valuesList: string[], dbType?: string): string {
  const normalized = String(dbType || '').toUpperCase().replace(/[\s_-]/g, '')
  if (['ORACLE', 'DM', 'DAMENG', 'OCEANBASEORACLE', 'ORACLEAUTONOMOUS'].includes(normalized)) {
    return valuesList.map(values => `INSERT INTO ${table} (${targetColumns.join(', ')}) VALUES ${values};`).join('\n')
  }
  return `INSERT INTO ${table} (${targetColumns.join(', ')}) VALUES\n${valuesList.join(',\n')};`
}

export interface ImportMapping {
  sourceIndex: number
  targetColumn: string
  skip: boolean
}

export interface ImportOptions {
  tableName: string
  schemaName?: string
  mappings: ImportMapping[]
  mode: 'append' | 'overwrite' | 'skip_dup'
  batchSize: number
  skipHeader: boolean
  skipRows: number
  dbType?: string
  columnTypes?: Record<string, string>
}

export interface ImportPreview {
  fileType: ImportFileType | null
  totalRows: number
  headers: string[]
  previewRows: ImportCell[][]
  /** true 表示仅基于文件头部切片预览（大文件直传路径），totalRows 只是头部行数而非全量。 */
  truncated?: boolean
}

export interface ImportBatchPlan {
  index: number
  sourceStartRow: number
  sourceEndRow: number
  rowCount: number
  sql: string
}

export interface ImportPlan {
  totalRows: number
  plannedRows: number
  skippedRows: number
  errors: string[]
  sql: string
  batches: ImportBatchPlan[]
}

export interface ImportBatchResult extends ImportBatchPlan {
  success: boolean
  affectedRows: number
  error?: string
}

export interface ImportResult {
  totalRows: number
  insertedRows: number
  updatedRows: number
  skippedRows: number
  failedRows: number
  actualRows: number | null
  countMatched: boolean
  errors: string[]
  sql: string
  batchResults: ImportBatchResult[]
}

const DEFAULT_FILE_READ_ATTEMPT_TIMEOUT_MS = 4_000

function withReadTimeout<T>(promise: Promise<T>, timeoutMs: number, method: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = globalThis.setTimeout(() => reject(new Error(`${method}超时`)), timeoutMs)
    promise.then(
      value => {
        globalThis.clearTimeout(timer)
        resolve(value)
      },
      error => {
        globalThis.clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function readWithFileReader(file: Blob, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    const timer = globalThis.setTimeout(() => {
      reader.abort()
      reject(new Error('FileReader超时'))
    }, timeoutMs)
    const finish = (callback: () => void) => {
      globalThis.clearTimeout(timer)
      callback()
    }
    reader.onload = () => finish(() => resolve(String(reader.result ?? '')))
    reader.onerror = () => finish(() => reject(reader.error ?? new Error('FileReader读取失败')))
    reader.onabort = () => finish(() => reject(new Error('FileReader读取已中止')))
    reader.readAsText(file, 'utf-8')
  })
}

export async function readFileAsText(
  file: Blob,
  attemptTimeoutMs = DEFAULT_FILE_READ_ATTEMPT_TIMEOUT_MS,
): Promise<string> {
  const attempts: Array<{ method: string; read: () => Promise<string> }> = []
  if (typeof file.text === 'function') {
    attempts.push({ method: 'Blob.text', read: () => file.text() })
  }
  if (typeof Response === 'function') {
    attempts.push({ method: 'Response', read: () => new Response(file).text() })
  }
  if (typeof FileReader === 'function') {
    attempts.push({ method: 'FileReader', read: () => readWithFileReader(file, attemptTimeoutMs) })
  }
  if (!attempts.length) {
    throw new Error('文件读取失败（当前环境不支持文件读取）')
  }

  return new Promise<string>((resolve, reject) => {
    const failures: string[] = []
    let pending = attempts.length

    for (const attempt of attempts) {
      let readPromise: Promise<string>
      try {
        readPromise = attempt.read()
      } catch (error) {
        readPromise = Promise.reject(error)
      }

      withReadTimeout(readPromise, attemptTimeoutMs, attempt.method).then(
        value => resolve(stripBom(value)),
        error => {
          failures.push(`${attempt.method}: ${error instanceof Error ? error.message : String(error)}`)
          pending -= 1
          if (pending === 0) {
            reject(new Error(`文件读取失败（${failures.join('；')}）`))
          }
        },
      )
    }
  })
}

export function detectImportFileType(fileName: string): ImportFileType {
  const ext = fileName.split('.').pop()?.toLowerCase()
  if (ext === 'csv' || ext === 'json' || ext === 'sql') return ext
  throw new Error(`不支持的导入文件类型: ${ext || '未知'}`)
}

/**
 * @param dbType 目标数据源类型。省略时退化为通用规则（只认 `;`）。传入后导出文件里的
 *   `DELIMITER` 过程体 / `GO` 批次 / Oracle `/` 才不会被切碎成多条送去执行。
 */
/** 去掉行注释与块注释后是否还剩内容。用于剔除"纯注释"伪语句。 */
function hasExecutableContent(statement: string): boolean {
  return statement
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|\n)\s*(--|#)[^\n]*/g, '$1')
    .trim() !== ''
}

export function parseSqlImport(text: string, dbType?: string | null): string[] {
  // 方言切分器会把前导注释挂到**后一条**语句上；文件里只有注释时就会剩下一条
  // 纯注释"语句"。直接执行它没有意义（且部分驱动会报错），所以这里按内容过滤，
  // 而不是靠 trim() —— trim() 拦不住 `-- comment only`。
  const statements = splitSqlScriptTexts(dbType, stripBom(text))
    .filter(statement => statement.trim() !== '' && hasExecutableContent(statement))
  if (!statements.length) throw new Error('SQL 文件不包含可执行语句')
  return statements
}

export function previewImportText(fileName: string, text: string, dbType?: string | null): ImportPreview {
  const fileType = detectImportFileType(fileName)
  if (fileType === 'sql') {
    const statements = parseSqlImport(text, dbType)
    return {
      fileType,
      totalRows: statements.length,
      headers: ['SQL'],
      previewRows: statements.slice(0, 50).map(statement => [statement]),
    }
  }
  const parsed = fileType === 'json' ? parseJson(text) : parseCsv(text, detectDelimiter(text))
  return {
    fileType,
    totalRows: parsed.rows.length,
    headers: parsed.headers,
    previewRows: parsed.rows.slice(0, 50),
  }
}

export async function previewImportFile(file: File, dbType?: string | null): Promise<ImportPreview> {
  return previewImportText(file.name, await readFileAsText(file), dbType)
}

/** 大文件直传路径的头部预览：只读文件头 256KB，解析前约 50 行供表头/列映射预览。 */
export const IMPORT_HEAD_PREVIEW_BYTES = 256 * 1024
export const IMPORT_HEAD_PREVIEW_MAX_ROWS = 50

function completeCsvHeadText(headText: string): string {
  let inQuotes = false
  let lastRecordBreak = -1
  for (let index = 0; index < headText.length; index += 1) {
    const char = headText[index]
    if (char === '"') {
      if (inQuotes && headText[index + 1] === '"') index += 1
      else inQuotes = !inQuotes
      continue
    }
    if (!inQuotes && (char === '\n' || char === '\r')) {
      if (char === '\r' && headText[index + 1] === '\n') index += 1
      lastRecordBreak = index + 1
    }
  }
  return lastRecordBreak >= 0 ? headText.slice(0, lastRecordBreak) : headText
}

function completeJsonObjectArrayHeadText(headText: string): string {
  const arrayStart = headText.indexOf('[')
  if (arrayStart < 0) throw new Error('JSON 文件根节点必须是数组')
  let arrayDepth = 1
  let objectDepth = 0
  let inString = false
  let escaped = false
  let lastRecordEnd = -1
  for (let index = arrayStart + 1; index < headText.length; index += 1) {
    const char = headText[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
    } else if (char === '[') {
      arrayDepth += 1
    } else if (char === ']') {
      arrayDepth -= 1
    } else if (char === '{') {
      objectDepth += 1
    } else if (char === '}') {
      objectDepth -= 1
      if (objectDepth === 0 && arrayDepth === 1) lastRecordEnd = index + 1
    }
  }
  if (lastRecordEnd < 0) throw new Error('JSON 文件头部未包含完整记录，无法生成预览')
  return `[${headText.slice(arrayStart + 1, lastRecordEnd).replace(/,\s*$/, '')}]`
}

/**
 * 基于文件头部文本生成预览。CSV 只保留引号外换行结束的完整记录；
 * JSON 只保留根数组中完整闭合的对象，忽略字符串及嵌套对象里的右花括号。
 * SQL 文件不走头部预览（调用方保持整文件路径）。
 */
export function previewImportHeadText(fileName: string, headText: string): ImportPreview {
  const fileType = detectImportFileType(fileName)
  if (fileType === 'sql') throw new Error('SQL 文件不支持头部切片预览')
  if (fileType === 'csv') {
    const complete = completeCsvHeadText(headText)
    const parsed = parseCsv(complete, detectDelimiter(complete))
    return {
      fileType,
      totalRows: parsed.rows.length,
      headers: parsed.headers,
      previewRows: parsed.rows.slice(0, IMPORT_HEAD_PREVIEW_MAX_ROWS),
      truncated: true,
    }
  }
  const parsed = parseJson(completeJsonObjectArrayHeadText(headText))
  return {
    fileType,
    totalRows: parsed.rows.length,
    headers: parsed.headers,
    previewRows: parsed.rows.slice(0, IMPORT_HEAD_PREVIEW_MAX_ROWS),
    truncated: true,
  }
}

/** 仅用 File.slice 读取文件头部小片生成预览，不读取全文件。 */
export async function previewImportFileHead(file: File): Promise<ImportPreview> {
  const headText = await readFileAsText(file.slice(0, IMPORT_HEAD_PREVIEW_BYTES))
  return previewImportHeadText(file.name, headText)
}

/** 生成执行计划；plannedRows 仅表示计划行数，不代表数据库已成功写入。 */
export function generateImportSql(
  _headers: string[],
  rows: ImportCell[][],
  options: ImportOptions,
): ImportPlan {
  const { tableName, schemaName, mappings, skipRows, dbType } = options
  const batchSize = Math.max(1, Math.floor(options.batchSize || 1))
  const activeMappings = mappings.filter(mapping => !mapping.skip && mapping.targetColumn)
  if (!activeMappings.length) {
    return {
      totalRows: rows.length,
      plannedRows: 0,
      skippedRows: rows.length,
      errors: ['没有可用的字段映射'],
      sql: '',
      batches: [],
    }
  }
  const targetColumns = activeMappings.map(mapping => q(mapping.targetColumn, dbType))
  const dataRows = rows.slice(Math.max(0, skipRows))
  const batches: ImportBatchPlan[] = []
  for (let batchStart = 0; batchStart < dataRows.length; batchStart += batchSize) {
    const batch = dataRows.slice(batchStart, batchStart + batchSize)
    const valuesList = batch.map(row => {
      const values = activeMappings.map(mapping => {
        const raw = mapping.sourceIndex < row.length ? row[mapping.sourceIndex] : null
        return sqlVal(raw, options.columnTypes?.[mapping.targetColumn], dbType)
      })
      return `(${values.join(', ')})`
    })
    if (!valuesList.length) continue
    const sourceStartRow = Math.max(0, skipRows) + batchStart + 2
    const sql = insertBatchSql(
      qualifiedTableName(tableName, schemaName, dbType),
      targetColumns,
      valuesList,
      dbType,
    )
    batches.push({
      index: batches.length,
      sourceStartRow,
      sourceEndRow: sourceStartRow + valuesList.length - 1,
      rowCount: valuesList.length,
      sql,
    })
  }
  return {
    totalRows: dataRows.length,
    plannedRows: batches.reduce((sum, batch) => sum + batch.rowCount, 0),
    skippedRows: Math.max(0, skipRows),
    errors: [],
    sql: batches.map(batch => batch.sql).join('\n\n'),
    batches,
  }
}
