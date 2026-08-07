import type { SqlResult } from '../api/sql'
import { splitSqlScriptTexts } from './workbench/sqlScriptSplitter'

const METADATA_CHANGING_SQL = /^(CREATE|ALTER|DROP|TRUNCATE|RENAME|COMMENT)\b/i

function stripLeadingSqlComments(sql: string): string {
  let rest = sql
  while (rest) {
    rest = rest.trimStart()
    if (rest.startsWith('--') || rest.startsWith('#')) {
      const newline = rest.indexOf('\n')
      return newline === -1 ? '' : stripLeadingSqlComments(rest.slice(newline + 1))
    }
    if (rest.startsWith('/*')) {
      const close = rest.indexOf('*/', 2)
      return close === -1 ? '' : stripLeadingSqlComments(rest.slice(close + 2))
    }
    break
  }
  return rest
}

export function isMetadataChangingStatement(sql: string): boolean {
  return METADATA_CHANGING_SQL.test(stripLeadingSqlComments(sql))
}

/**
 * @param dbType 数据源类型。省略时退化为通用规则（只认 `;`）——这只影响"要不要刷新
 *   对象树"的判断，不影响执行；但传入后 `DELIMITER` / `GO` / Oracle `/` 包住的
 *   `CREATE PROCEDURE` 才能被正确识别成一条 DDL，而不是被切碎后首段不匹配。
 */
export function containsMetadataChangingSql(sql: string, dbType?: string | null): boolean {
  return splitSqlScriptTexts(dbType, sql).some(isMetadataChangingStatement)
}

/**
 * Returns true only when at least one metadata-changing statement actually
 * succeeded. Batch item status takes precedence so a failed CREATE does not
 * refresh the tree, while a successful DDL before a later batch failure does.
 */
export function didExecutionChangeMetadata(
  sql: string,
  result: Pick<SqlResult, 'success' | 'sqlType' | 'batchItems'>,
  dbType?: string | null,
): boolean {
  if (result.batchItems?.length) {
    return result.batchItems.some(item =>
      item.success !== false &&
      (String(item.sqlType || '').toUpperCase() === 'DDL' || isMetadataChangingStatement(item.sql || ''))
    )
  }
  if (!result.success) return false
  return String(result.sqlType || '').toUpperCase() === 'DDL' || containsMetadataChangingSql(sql, dbType)
}
