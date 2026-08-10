import { describe, expect, it } from 'vitest'
import { createSqlDialectAdapter, tokenizeSql } from '../../sql/semantic'

describe('SQL semantic dialect adapters', () => {
  it('normalizes MySQL-family names and escapes backtick identifiers', () => {
    const dialect = createSqlDialectAdapter('MARIADB')

    expect(dialect.id).toBe('mysql')
    expect(dialect.quoteIdentifier('order`item')).toBe('`order``item`')
    expect(dialect.unquoteIdentifier('`order``item`')).toEqual({
      value: 'order`item',
      quoted: true,
      closed: true,
    })
  })

  it('preserves PostgreSQL quoted case while folding unquoted identifiers', () => {
    const dialect = createSqlDialectAdapter('Greenplum')

    expect(dialect.id).toBe('postgresql')
    expect(dialect.normalizeIdentifier('CamelCase', false)).toBe('camelcase')
    expect(dialect.normalizeIdentifier('CamelCase', true)).toBe('CamelCase')
    expect(dialect.quoteIdentifier('a"b')).toBe('"a""b"')
  })
})

describe('tokenizeSql', () => {
  it('emits stable absolute spans for comments, quoted names, strings and parameters', () => {
    const sql = '/* head */ SELECT `u`.`name`, :limit FROM `users` AS `u` WHERE note = \'a; b\''
    const offset = 41
    const tokens = tokenizeSql(sql, { dialect: 'mysql', offset, includeTrivia: true })
      .filter(token => token.kind !== 'whitespace')

    expect(tokens.map(token => token.kind)).toEqual([
      'comment', 'keyword', 'quotedIdentifier', 'punctuation', 'quotedIdentifier', 'punctuation',
      'parameter', 'keyword', 'quotedIdentifier', 'keyword', 'quotedIdentifier', 'keyword',
      'identifier', 'operator', 'string',
    ])
    for (const token of tokens) {
      expect(sql.slice(token.span.start - offset, token.span.end - offset)).toBe(token.text)
    }
    expect(tokens.find(token => token.text === '`name`')).toMatchObject({
      normalized: 'name',
      closed: true,
    })
  })

  it('keeps PostgreSQL dollar-quoted bodies and nested comments as single tokens', () => {
    const sql = 'SELECT $$body; -- still text$$, /* outer /* nested */ done */ "CamelCase", $1'
    const tokens = tokenizeSql(sql, { dialect: 'postgresql', includeTrivia: true })
      .filter(token => token.kind !== 'whitespace')

    expect(tokens.filter(token => token.kind === 'string').map(token => token.text)).toEqual([
      '$$body; -- still text$$',
    ])
    expect(tokens.filter(token => token.kind === 'comment').map(token => token.text)).toEqual([
      '/* outer /* nested */ done */',
    ])
    expect(tokens.find(token => token.text === '"CamelCase"')).toMatchObject({
      kind: 'quotedIdentifier',
      normalized: 'CamelCase',
      closed: true,
    })
    expect(tokens.at(-1)).toMatchObject({ kind: 'parameter', text: '$1' })
  })

  it('marks unfinished lexical tokens instead of throwing', () => {
    expect(tokenizeSql("SELECT 'open", { dialect: 'postgresql', includeTrivia: false }).at(-1)).toMatchObject({
      kind: 'string',
      text: "'open",
      closed: false,
    })
    expect(tokenizeSql('SELECT `open', { dialect: 'mysql', includeTrivia: false }).at(-1)).toMatchObject({
      kind: 'quotedIdentifier',
      text: '`open',
      closed: false,
    })
  })
})
