import request from '../utils/request'
import { searchSqlHistory, type SqlHistoryItem } from './sql'

export interface SchemaChangeDdlHistoryItem {
  id: number
  dataSourceId: number
  dataSourceName?: string
  databaseName?: string
  sqlContent: string
  executionTime?: number
  rowCount?: number
  status: number
  createTime?: string
  ddlType: string
  objectType: string
  objectName: string
  riskLevel: 'HIGH' | 'MEDIUM_HIGH' | 'MEDIUM' | 'LOW' | 'REVIEW' | string
  riskDescription: string
  parsed: boolean
}

export interface SchemaChangeDdlHistoryParams {
  dataSourceId?: number
  databaseName?: string
  ddlType?: string
  keyword?: string
  startTime?: string
  endTime?: string
  page?: number
  pageSize?: number
}

export interface SchemaChangeDdlHistoryPage {
  records: SchemaChangeDdlHistoryItem[]
  total: number
  page: number
  pageSize: number
}

export async function searchSchemaChangeDdlHistory(params: SchemaChangeDdlHistoryParams) {
  try {
    return await request.get<SchemaChangeDdlHistoryPage>('/schema-change-ddl/history', {
      params,
      silentErrorNotification: true
    } as any)
  } catch (error: any) {
    if (!shouldFallbackToSqlHistory(error)) throw error
    return fallbackSearchFromSqlHistory(params)
  }
}

function shouldFallbackToSqlHistory(error: any) {
  const status = error?.response?.status
  const message = String(error?.response?.data?.message || error?.message || '')
  return status === 404 || /No static resource|schema-change-ddl\/history/i.test(message)
}

async function fallbackSearchFromSqlHistory(params: SchemaChangeDdlHistoryParams): Promise<SchemaChangeDdlHistoryPage> {
  const page = params.page || 1
  const pageSize = params.pageSize || 20
  const res = await searchSqlHistory({
    dataSourceId: params.dataSourceId,
    databaseName: params.databaseName,
    keyword: params.keyword,
    status: 1,
    startTime: params.startTime,
    endTime: params.endTime,
    page: 1,
    pageSize: 500
  } as any)
  const data = (res as any)?.data ?? res
  const requiredType = String(params.ddlType || '').toUpperCase()
  const all = ((data.records || []) as SqlHistoryItem[])
    .map(toDdlHistoryItem)
    .filter((item): item is SchemaChangeDdlHistoryItem => Boolean(item))
    .filter(item => !requiredType || item.ddlType === requiredType)
  const start = Math.max(0, (page - 1) * pageSize)
  return {
    records: all.slice(start, start + pageSize),
    total: all.length,
    page,
    pageSize
  }
}

function toDdlHistoryItem(row: SqlHistoryItem): SchemaChangeDdlHistoryItem | null {
  const info = parseDdl(row.sqlContent || '')
  if (!info) return null
  const risk = assessRisk(row.sqlContent || '', info)
  return {
    id: row.id,
    dataSourceId: row.dataSourceId,
    dataSourceName: row.dataSourceName,
    databaseName: row.databaseName,
    sqlContent: row.sqlContent,
    executionTime: row.executionTime,
    rowCount: row.rowCount,
    status: row.status,
    createTime: row.createTime,
    ddlType: info.ddlType,
    objectType: info.objectType,
    objectName: info.objectName,
    parsed: info.parsed,
    riskLevel: risk.level,
    riskDescription: risk.description
  }
}

function parseDdl(sql: string) {
  const s = stripComments(sql)
  const ddl = s.match(/^\s*(CREATE|ALTER|DROP|TRUNCATE|RENAME)\b/i)?.[1]?.toUpperCase()
  if (!ddl) return null
  const create = s.match(/^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMPORARY\s+)?(TABLE|INDEX|UNIQUE\s+INDEX|VIEW|DATABASE|SCHEMA|PROCEDURE|FUNCTION|TRIGGER)\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(;]+)/i)
  if (create) return { ddlType: 'CREATE', objectType: normalizeObject(create[1]), objectName: cleanName(create[2]), parsed: true }
  const alter = s.match(/^\s*ALTER\s+(TABLE|DATABASE|SCHEMA|VIEW)\s+(?:IF\s+EXISTS\s+)?([^\s(;]+)/i)
  if (alter) return { ddlType: 'ALTER', objectType: normalizeObject(alter[1]), objectName: cleanName(alter[2]), parsed: true }
  const drop = s.match(/^\s*DROP\s+(TABLE|INDEX|VIEW|DATABASE|SCHEMA|PROCEDURE|FUNCTION|TRIGGER)\s+(?:IF\s+EXISTS\s+)?([^\s(;]+)/i)
  if (drop) return { ddlType: 'DROP', objectType: normalizeObject(drop[1]), objectName: cleanName(drop[2]), parsed: true }
  const truncate = s.match(/^\s*TRUNCATE\s+(?:TABLE\s+)?([^\s(;]+)/i)
  if (truncate) return { ddlType: 'TRUNCATE', objectType: 'TABLE', objectName: cleanName(truncate[1]), parsed: true }
  const rename = s.match(/^\s*RENAME\s+TABLE\s+([^\s;]+)\s+TO\s+([^\s;]+)/i)
  if (rename) return { ddlType: 'RENAME', objectType: 'TABLE', objectName: `${cleanName(rename[1])} -> ${cleanName(rename[2])}`, parsed: true }
  return { ddlType: ddl, objectType: 'UNKNOWN', objectName: '\u672a\u8bc6\u522b\u5bf9\u8c61', parsed: false }
}

function assessRisk(sql: string, info: { parsed: boolean }) {
  const upper = stripComments(sql).toUpperCase()
  if (!info.parsed) return { level: 'REVIEW', description: '\u672a\u8bc6\u522b DDL\uff0c\u9700\u4eba\u5de5\u786e\u8ba4' }
  if (/\bDROP\s+(TABLE|DATABASE|SCHEMA)\b/.test(upper) || /\bTRUNCATE\b/.test(upper)) return { level: 'HIGH', description: '\u7834\u574f\u6027\u7ed3\u6784\u53d8\u66f4' }
  if (/\bDROP\s+COLUMN\b/.test(upper) || /\b(MODIFY|CHANGE)\s+(COLUMN\s+)?/.test(upper)) return { level: 'MEDIUM_HIGH', description: '\u5b57\u6bb5\u5220\u9664\u6216\u7c7b\u578b\u53d8\u66f4' }
  if (/\bCREATE\s+UNIQUE\s+INDEX\b/.test(upper) || /\bADD\s+UNIQUE\b/.test(upper)) return { level: 'MEDIUM_HIGH', description: '\u552f\u4e00\u7ea6\u675f\u6216\u552f\u4e00\u7d22\u5f15\u53d8\u66f4' }
  if (/\bCREATE\s+TABLE\b/.test(upper) || /\bADD\s+COLUMN\b/.test(upper) || /\bCREATE\s+INDEX\b/.test(upper)) return { level: 'MEDIUM', description: '\u65b0\u589e\u7ed3\u6784\u5bf9\u8c61' }
  return { level: 'LOW', description: '\u7ed3\u6784\u53d8\u66f4' }
}

function stripComments(sql: string) {
  return sql.replace(/^(\s*(--[^\n]*\n|\/\*[\s\S]*?\*\/))*\s*/i, '').trim()
}
function normalizeObject(value: string) {
  const type = value.toUpperCase().replace(/\s+/g, '_')
  return type === 'SCHEMA' ? 'DATABASE' : type
}
function cleanName(value: string) {
  return value.replace(/^[`"']+|[`"';]+$/g, '') || '\u672a\u8bc6\u522b\u5bf9\u8c61'
}
