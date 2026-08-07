/**
 * WorkbenchView 纯函数工具类
 *
 * 这些函数无依赖、无副作用，可安全提取和测试
 */

import type { SavedQueryItem } from '../api/saved-queries'
import { qualifiedNameParts } from './dbSchemaStrategy'

// ============ 格式化函数 ============

/**
 * 格式化文件大小
 */
export function formatDdlFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/**
 * 格式化 SQL 字面量
 */
export function formatSqlLiteral(value: unknown): string {
  if (value && typeof value === 'object' && 'raw' in (value as any)) {
    return String((value as any).raw)
  }
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL'
  if (typeof value === 'boolean') return value ? '1' : '0'
  return `'${String(value).replace(/'/g, "''")}'`
}

// ============ 验证函数 ============

/**
 * 检查是否为模拟数据插入请求
 */
export function isMockInsertRequest(text: string): boolean {
  const normalized = text.toLowerCase()
  const asksForData = /(模拟|测试|样例|示例|mock|sample|fake|客户|患者|订单|发货|产品|检验|生成.*数据)/i.test(text)
  return asksForData && /(insert|插入|新增|数据|values)/i.test(normalized)
}

// ============ 转换/解析函数 ============

/**
 * 标准化保存的查询名称
 */
export function normalizeSavedQueryName(name: string): string {
  const trimmed = name.trim()
  return trimmed || 'SQL Query'
}

/**
 * 将 API SavedQueryItem 映射到本地 SavedQuery
 */
export interface SavedQuery {
  id: number
  name: string
  sql: string
  connectionId: number
  database: string
  schemaName?: string
  updatedAt: number
}

export function mapApiToLocal(item: SavedQueryItem): SavedQuery {
  return {
    id: item.id,
    name: item.name,
    sql: item.sqlContent,
    connectionId: item.dataSourceId ?? 0,
    database: item.databaseName ?? '',
    schemaName: item.schemaName,
    updatedAt: item.updateTime ? new Date(item.updateTime).getTime() : Date.now()
  }
}

/**
 * 解析 SchemaHint 列定义
 */
export interface SchemaHintColumn {
  name: string
  dataType: string
  nullable: boolean
  autoIncrement: boolean
}

export function parseSchemaHintColumn(raw: string): SchemaHintColumn {
  const text = String(raw || '').trim()
  const match = text.match(/^([^:\s]+)\s*:?\s*([^\s,;)]*(?:\([^)]+\))?)/)
  const name = (match?.[1] || text).replace(/^[`"[]|[`"\]]$/g, '')
  const dataType = (match?.[2] || '').toLowerCase()
  return {
    name,
    dataType,
    nullable: !/\bnot\s+null\b/i.test(text),
    autoIncrement: /\b(auto_increment|autoincrement|identity|serial)\b/i.test(text)
  }
}

/**
 * 标准化 AI 生成的 SQL 文本（去除 markdown 代码块标记）
 */
export function normalizeAiSqlText(sql: string): string {
  return sql
    .trim()
    .replace(/^```(?:sql|mysql|postgresql|sqlite|tsql|plsql|redis|mongodb|mongo|javascript|js)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
}

/**
 * 从 AI 响应文本提取 SQL：优先 ```sql 围栏，其次任意围栏，最后原文
 */
export function extractSqlFromAiText(text: string): string {
  const source = String(text || '').trim()
  if (!source) return ''
  const sqlFence = source.match(/```sql\s*([\s\S]*?)```/i)
  if (sqlFence?.[1]?.trim()) return sqlFence[1].trim()
  const anyFence = source.match(/```\s*([\s\S]*?)```/)
  if (anyFence?.[1]?.trim()) return anyFence[1].trim()
  return source
}

/**
 * 从 AI 响应文本提取解释说明：剥掉围栏代码块与 markdown 标题前缀
 */
export function extractExplanationFromAiText(text: string): string {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .trim()
}

// ============ 生成/构建函数 ============

/**
 * 生成 SELECT 语句。
 *
 * 不追加 LIMIT：行数上限由后端 maxRows 控制，而 SQLServer / Oracle 不支持 LIMIT 语法。
 */
export function buildSelect(
  table: string,
  dbType?: string,
  dbName?: string,
  schemaName?: string
): string {
  return `SELECT *\nFROM ${qualifyObjectName(table, dbType, dbName, schemaName)};`
}

/**
 * 生成样本数据值（用于模拟数据插入）
 */
export function sampleSqlValue(
  tableName: string,
  colName: string,
  dataType: string,
  rowIndex: number
): unknown {
  const name = colName.toLowerCase()
  const seq = rowIndex + 1

  if (name === 'id' || name.endsWith('_id')) return seq
  if (name.includes('order_id')) return seq
  if (name.includes('product_id')) return seq
  if (name.includes('qty') || name.includes('quantity') || name.includes('count')) return seq + 1
  if (name.includes('amount') || name.includes('price') || /decimal|numeric|real|float|double/.test(dataType)) {
    return Number((99 + seq * 10.5).toFixed(2))
  }
  if (/int|bigint|smallint|tinyint/.test(dataType)) return seq
  if (name.includes('email') || name.includes('mail')) return `user${seq}@example.com`
  if (name.includes('phone') || name.includes('mobile') || name.includes('tel')) return `1380013800${seq % 10}`
  if (name.includes('gender') || name.includes('sex')) return seq % 2 ? '男' : '女'
  if (name.includes('status')) return ['待付款', '已完成', '待发货', '已取消'][rowIndex % 4]
  if (name.includes('address')) return ['北京市朝阳区', '上海市浦东新区', '广州市天河区', '深圳市南山区'][rowIndex % 4]
  if (name.includes('city')) return ['北京', '上海', '广州', '深圳'][rowIndex % 4]
  if (name.includes('name')) return ['张三', '李四', '王五', '赵六', '孙七'][rowIndex % 5]
  if (name.includes('no') || name.includes('code')) {
    return `${tableName.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'NO'}${String(seq).padStart(4, '0')}`
  }
  if (/datetime|timestamp/.test(dataType) || name.includes('created_at') || name.includes('updated_at')) {
    return { raw: "datetime('now')" }
  }
  if (/date/.test(dataType) || name.includes('birth')) return `199${rowIndex % 10}-0${(rowIndex % 9) + 1}-15`
  if (/bool/.test(dataType) || name.startsWith('is_')) return 1

  return `${colName}_${seq}`
}

const _upperCaseDb = new Set(['ORACLE', 'DM', 'DAMENG', 'DB2', 'H2', 'OCEANBASEORACLE', 'XUGUDB', 'XUGU'])

/**
 * 按方言加引号。SQLServer 用方括号，PG/Oracle 系用双引号（部分方言折叠为大写），其余用反引号。
 */
export function quoteIdentifier(name: string, dbType: string): string {
  const upper = dbType.toUpperCase().replace(/[\s_-]/g, '')
  if (upper === 'SQLSERVER' || upper === 'MSSQL') return `[${name.replace(/]/g, ']]')}]`
  if (
    ['POSTGRESQL', 'POSTGRES', 'PGSQL', 'GREENPLUM', 'OPENGAUSS', 'GAUSSDB', 'KINGBASE', 'KINGBASEES', 'SUNDB',
     'COCKROACHDB', 'REDSHIFT', 'DUCKDB', 'ORACLE', 'DM', 'DAMENG', 'GBASE8S', 'INFORMIX',
     'OCEANBASEORACLE', 'XUGUDB', 'XUGU', 'DB2', 'H2', 'BIGQUERY'].includes(upper)
  ) {
    const n = _upperCaseDb.has(upper) ? name.toUpperCase() : name
    return `"${n.replace(/"/g, '""')}"`
  }
  return `\`${name.replace(/\`/g, '``')}\``
}

/**
 * 按数据库层级策略限定对象名。
 *
 * 不能用「有 schema 用 schema，否则用库名」这种兜底：
 * PG 会报 relation "postgres.pg_stat_activity" does not exist，
 * SQLServer 会报 Invalid object name 'testdb.MY_TBL'。库名只对 MySQL 系（CATALOG_ONLY）成立。
 */
export function qualifyObjectName(name: string, dbType?: string, dbName?: string, schemaName?: string): string {
  const t = dbType || 'MYSQL'
  return qualifiedNameParts(name, t, dbName, schemaName)
    .map(p => quoteIdentifier(p, t))
    .join('.')
}

// ============ 数组/集合操作 ============

/**
 * 过滤保存的查询（按连接、数据库、schema）
 */
export function filterSavedQueries(
  queries: SavedQuery[],
  connectionId: number,
  database: string,
  schemaName?: string
): SavedQuery[] {
  return queries
    .filter(q =>
      q.connectionId === connectionId &&
      q.database === database &&
      (q.schemaName || '') === (schemaName || '')
    )
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

/**
 * 解析超时配置（秒）
 */
export function resolveQueryTimeoutSecs(timeoutSec: number | string | undefined): number | undefined {
  const timeout = Number(timeoutSec || 0)
  if (!Number.isFinite(timeout) || timeout <= 0) return undefined
  return Math.floor(timeout)
}
