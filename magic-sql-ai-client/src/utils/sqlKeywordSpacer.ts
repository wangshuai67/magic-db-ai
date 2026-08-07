/**
 * 强制在 SQL 关键字之间添加空格（临时方案）
 * 用于修复后端返回的压缩 SQL
 */
export function forceAddSpacesBetweenKeywords(sql: string): string {
  if (!sql) return ''

  let result = sql

  // SQL 关键字列表（按最长优先匹配）
  const keywords = [
    // DDL
    'CREATE TABLE', 'ALTER TABLE', 'DROP TABLE',
    'CREATE INDEX', 'DROP INDEX',
    'IF NOT EXISTS', 'IF EXISTS',
    'PRIMARY KEY', 'FOREIGN KEY', 'UNIQUE KEY',
    'NOT NULL', 'AUTO_INCREMENT', 'DEFAULT',
    'ON DELETE', 'ON UPDATE',

    // DML
    'INSERT INTO', 'INSERT OR IGNORE INTO', 'INSERT OR REPLACE INTO',
    'DELETE FROM', 'UPDATE', 'SELECT',
    'ORDER BY', 'GROUP BY', 'HAVING',
    'LEFT JOIN', 'RIGHT JOIN', 'INNER JOIN', 'OUTER JOIN',
    'UNION ALL', 'UNION',

    // 数据类型
    'CURRENT_TIMESTAMP', 'CURRENT_DATE', 'CURRENT_TIME',

    // 单个关键字
    'CREATE', 'TABLE', 'ALTER', 'DROP', 'INDEX',
    'INSERT', 'INTO', 'VALUES', 'DELETE', 'FROM', 'UPDATE', 'SET',
    'SELECT', 'WHERE', 'JOIN', 'ON', 'AS',
    'PRIMARY', 'FOREIGN', 'UNIQUE', 'KEY',
    'NOT', 'NULL', 'DEFAULT',
    'IF', 'EXISTS',
    'OR', 'IGNORE', 'REPLACE',
    'INTEGER', 'TEXT', 'REAL', 'BLOB', 'NUMERIC',
    'VARCHAR', 'INT', 'BIGINT', 'DATETIME', 'TIMESTAMP',
    'AND', 'OR', 'IN', 'LIKE', 'BETWEEN',
    'ORDER', 'GROUP', 'BY', 'HAVING', 'LIMIT', 'OFFSET'
  ]

  // 按长度降序排序，优先匹配长关键字
  const sortedKeywords = keywords.sort((a, b) => b.length - a.length)

  // 为每个关键字添加空格
  sortedKeywords.forEach(keyword => {
    const regex = new RegExp(keyword.replace(/\s+/g, ''), 'gi')
    result = result.replace(regex, (match) => {
      // 只替换连在一起的（没有空格的）
      if (match.toLowerCase() === keyword.toLowerCase().replace(/\s+/g, '')) {
        return keyword
      }
      return match
    })
  })

  // 在逗号后添加空格（如果没有）
  result = result.replace(/,(?!\s)/g, ', ')

  // 在左括号后添加空格（如果后面是字母）
  result = result.replace(/\((?=[a-zA-Z])/g, '( ')

  // 在右括号前添加空格（如果前面是字母）
  result = result.replace(/([a-zA-Z])\)/g, '$1 )')

  return result
}
