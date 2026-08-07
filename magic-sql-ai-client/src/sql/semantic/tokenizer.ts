import { createSqlDialectAdapter } from './dialect'
import type { SqlSemanticDialectId, SqlToken, SqlTokenKind } from './types'

const KEYWORDS = new Set([
  'ALL', 'AND', 'AS', 'ASC', 'BY', 'CASE', 'CROSS', 'DESC', 'DISTINCT', 'ELSE', 'END',
  'EXCEPT', 'EXISTS', 'FETCH', 'FROM', 'FULL', 'GROUP', 'HAVING', 'INNER', 'INTERSECT',
  'INTO', 'JOIN', 'LATERAL', 'LEFT', 'LIMIT', 'NOT', 'NULL', 'OFFSET', 'ON', 'OR', 'ORDER',
  'OUTER', 'RECURSIVE', 'RIGHT', 'SELECT', 'THEN', 'UNION', 'USING', 'WHEN', 'WHERE', 'WITH',
])

const MULTI_CHAR_OPERATORS = ['->>', '#>>', '::', '<=>', '>=', '<=', '<>', '!=', '||', '&&', ':=', '->', '#>']
const PUNCTUATION = new Set(['(', ')', ',', '.', ';'])

function isIdentifierStart(char: string | undefined): boolean {
  return !!char && (/[A-Za-z_$]/.test(char) || char.charCodeAt(0) > 127)
}

function isIdentifierContinue(char: string | undefined): boolean {
  return !!char && (/[A-Za-z0-9_$]/.test(char) || char.charCodeAt(0) > 127)
}

function token(kind: SqlTokenKind, sql: string, start: number, end: number, offset: number): SqlToken {
  return { kind, text: sql.slice(start, end), span: { start: start + offset, end: end + offset } }
}

export interface TokenizeSqlOptions {
  dialect?: SqlSemanticDialectId | string
  offset?: number
  includeTrivia?: boolean
}

export function tokenizeSql(sql: string, options: TokenizeSqlOptions = {}): SqlToken[] {
  const adapter = createSqlDialectAdapter(options.dialect)
  const offset = options.offset ?? 0
  const includeTrivia = options.includeTrivia !== false
  const tokens: SqlToken[] = []
  let index = 0

  const push = (value: SqlToken) => {
    if (includeTrivia || (value.kind !== 'whitespace' && value.kind !== 'comment')) tokens.push(value)
  }

  while (index < sql.length) {
    const start = index
    const char = sql[index]
    const next = sql[index + 1]

    if (/\s/.test(char)) {
      index++
      while (index < sql.length && /\s/.test(sql[index])) index++
      push(token('whitespace', sql, start, index, offset))
      continue
    }

    if ((char === '-' && next === '-') || (adapter.id === 'mysql' && char === '#')) {
      index += char === '#' ? 1 : 2
      while (index < sql.length && sql[index] !== '\n' && sql[index] !== '\r') index++
      push(token('comment', sql, start, index, offset))
      continue
    }

    if (char === '/' && next === '*') {
      index += 2
      let depth = 1
      while (index < sql.length && depth > 0) {
        if (sql[index] === '/' && sql[index + 1] === '*') {
          depth++
          index += 2
        } else if (sql[index] === '*' && sql[index + 1] === '/') {
          depth--
          index += 2
        } else {
          index++
        }
      }
      const value = token('comment', sql, start, index, offset)
      value.closed = depth === 0
      push(value)
      continue
    }

    if (adapter.id === 'postgresql' && char === '$') {
      const delimiterMatch = sql.slice(index).match(/^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/)
      if (delimiterMatch) {
        const delimiter = delimiterMatch[0]
        index += delimiter.length
        const closing = sql.indexOf(delimiter, index)
        if (closing >= 0) index = closing + delimiter.length
        else index = sql.length
        const value = token('string', sql, start, index, offset)
        value.closed = closing >= 0
        push(value)
        continue
      }
    }

    if (char === "'") {
      index++
      let closed = false
      while (index < sql.length) {
        if (sql[index] === "'" && sql[index + 1] === "'") {
          index += 2
        } else if (adapter.id === 'mysql' && sql[index] === '\\' && index + 1 < sql.length) {
          index += 2
        } else if (sql[index] === "'") {
          index++
          closed = true
          break
        } else {
          index++
        }
      }
      const value = token('string', sql, start, index, offset)
      value.closed = closed
      push(value)
      continue
    }

    const quotePair = adapter.identifierQuotes.find(([open]) => char === open)
    if (quotePair) {
      const [, close] = quotePair
      index++
      let closed = false
      while (index < sql.length) {
        if (sql[index] === close && sql[index + 1] === close) {
          index += 2
        } else if (sql[index] === close) {
          index++
          closed = true
          break
        } else {
          index++
        }
      }
      const value = token('quotedIdentifier', sql, start, index, offset)
      const unquoted = adapter.unquoteIdentifier(value.text)
      value.normalized = adapter.normalizeIdentifier(unquoted.value, true)
      value.closed = closed
      push(value)
      continue
    }

    if (char === '?' || (char === ':' && isIdentifierStart(next)) || (char === '@' && isIdentifierStart(next))) {
      index++
      while (isIdentifierContinue(sql[index])) index++
      push(token('parameter', sql, start, index, offset))
      continue
    }

    if (adapter.id === 'postgresql' && char === '$' && /[0-9]/.test(next || '')) {
      index += 2
      while (/[0-9]/.test(sql[index] || '')) index++
      push(token('parameter', sql, start, index, offset))
      continue
    }

    if (/[0-9]/.test(char)) {
      index++
      while (/[0-9_]/.test(sql[index] || '')) index++
      if (sql[index] === '.' && /[0-9]/.test(sql[index + 1] || '')) {
        index++
        while (/[0-9_]/.test(sql[index] || '')) index++
      }
      if (/[eE]/.test(sql[index] || '') && /[+\-0-9]/.test(sql[index + 1] || '')) {
        index++
        if (/[+\-]/.test(sql[index] || '')) index++
        while (/[0-9]/.test(sql[index] || '')) index++
      }
      push(token('number', sql, start, index, offset))
      continue
    }

    if (isIdentifierStart(char)) {
      index++
      while (isIdentifierContinue(sql[index])) index++
      const value = token('identifier', sql, start, index, offset)
      const upper = value.text.toUpperCase()
      if (KEYWORDS.has(upper)) value.kind = 'keyword'
      value.normalized = value.kind === 'keyword' ? upper : adapter.normalizeIdentifier(value.text, false)
      push(value)
      continue
    }

    const operator = MULTI_CHAR_OPERATORS.find(candidate => sql.startsWith(candidate, index))
    if (operator) {
      index += operator.length
      push(token('operator', sql, start, index, offset))
      continue
    }

    index++
    if (PUNCTUATION.has(char)) push(token('punctuation', sql, start, index, offset))
    else if (/[+\-*/%=<>!~^|&:]/.test(char)) push(token('operator', sql, start, index, offset))
    else push(token('unknown', sql, start, index, offset))
  }

  return tokens
}

export function isTrivia(tokenValue: SqlToken): boolean {
  return tokenValue.kind === 'whitespace' || tokenValue.kind === 'comment'
}
