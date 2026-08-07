import { identifierPartFromText, type SqlDialectAdapter } from './dialect'
import type { SqlIdentifierPath, SqlToken } from './types'

export function isIdentifierToken(token: SqlToken | undefined): token is SqlToken {
  return !!token && (token.kind === 'identifier' || token.kind === 'quotedIdentifier')
}

export function parseIdentifierPath(
  tokens: readonly SqlToken[],
  startIndex: number,
  adapter: SqlDialectAdapter,
): { path: SqlIdentifierPath; nextIndex: number; tokenIndexes: number[] } | null {
  if (!isIdentifierToken(tokens[startIndex])) return null
  const parts = []
  const tokenIndexes: number[] = []
  let index = startIndex

  while (isIdentifierToken(tokens[index])) {
    const current = tokens[index]
    parts.push(identifierPartFromText(current.text, current.span, adapter))
    tokenIndexes.push(index)
    index++
    if (tokens[index]?.text !== '.' || !isIdentifierToken(tokens[index + 1])) break
    index += 1
  }

  const first = parts[0]
  const last = parts[parts.length - 1]
  return {
    path: {
      text: tokens.slice(startIndex, index).map(value => value.text).join(''),
      parts,
      span: { start: first.span.start, end: last.span.end },
    },
    nextIndex: index,
    tokenIndexes,
  }
}

export function lastIdentifierPart(path: SqlIdentifierPath): string {
  return path.parts[path.parts.length - 1]?.normalized ?? ''
}
