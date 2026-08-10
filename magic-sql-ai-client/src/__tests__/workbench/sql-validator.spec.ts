import { describe, expect, it } from 'vitest'
import {
  dialectForDbType,
  validateSql,
  toMonacoMarkers,
  SQL_SYNTAX_MARKER_OWNER,
  type SqlDialect
} from '../../utils/workbench/sqlValidator'

describe('dialectForDbType — dbType → parser dialect routing', () => {
  it('maps MySQL-family types to the mysql parser (case/spacing-insensitive)', () => {
    const mysqlLike = ['mysql', 'MySQL', 'MYSQL', 'MariaDB', 'mariadb', 'TiDB', 'tidb']
    for (const t of mysqlLike) expect(dialectForDbType(t)).toBe<SqlDialect>('mysql')
  })

  it('maps PostgreSQL-family types to the postgresql parser', () => {
    const pgLike = ['postgresql', 'PostgreSQL', 'POSTGRESQL', 'openGauss', 'opengauss', 'OPENGAUSS']
    for (const t of pgLike) expect(dialectForDbType(t)).toBe<SqlDialect>('postgresql')
  })

  it('returns null for unsupported / diverging / NoSQL dialects', () => {
    const unsupported = [
      'oracle', 'sqlserver', 'sql server', 'mssql', 'clickhouse', 'sqlite',
      'mongodb', 'redis', 'kafka', 'oceanbase', 'doris', 'starrocks', 'gaussdb', 'db2', 'dm'
    ]
    for (const t of unsupported) expect(dialectForDbType(t)).toBeNull()
  })

  it('returns null for empty / undefined dbType', () => {
    expect(dialectForDbType(undefined)).toBeNull()
    expect(dialectForDbType('')).toBeNull()
    expect(dialectForDbType('   ')).toBeNull()
  })
})

describe('validateSql — empty & unsupported short-circuits', () => {
  it('returns [] for unsupported dialect without touching a parser', async () => {
    expect(await validateSql('SELECT bad syntax here', 'oracle')).toEqual([])
    expect(await validateSql('this is not sql', undefined)).toEqual([])
  })

  it('returns [] for empty / whitespace SQL on a supported dialect', async () => {
    expect(await validateSql('', 'mysql')).toEqual([])
    expect(await validateSql('   \n  \t ', 'postgresql')).toEqual([])
  })

  it('skips oversized scripts instead of parsing on every keystroke', async () => {
    // Well past the 100k guard, and deliberately broken — must still return [].
    const huge = 'SELECT FROM WHERE;\n'.repeat(9000)
    expect(huge.length).toBeGreaterThan(100_000)
    expect(await validateSql(huge, 'mysql')).toEqual([])
  })
})

// The first validate() per dialect pays a one-time ANTLR ATN deserialization
// cost (can exceed the default 5s in CI), so these integration tests get a
// generous timeout. Warm calls are sub-millisecond.
const PARSER_TIMEOUT = 30000

describe('validateSql — real dt-sql-parser integration', () => {
  it('returns no errors for valid MySQL', async () => {
    const errors = await validateSql('SELECT id, name FROM users WHERE id = 1;', 'mysql')
    expect(errors).toEqual([])
  }, PARSER_TIMEOUT)

  it('reports a syntax error for invalid MySQL with 1-based position', async () => {
    // Missing FROM target after a dangling comma / keyword misuse.
    const errors = await validateSql('SELECT FROM WHERE;', 'mysql')
    expect(errors.length).toBeGreaterThan(0)
    const first = errors[0]
    expect(first.startLine).toBeGreaterThanOrEqual(1)
    expect(first.startColumn).toBeGreaterThanOrEqual(1)
    expect(first.endColumn).toBeGreaterThanOrEqual(first.startColumn)
    expect(typeof first.message).toBe('string')
  }, PARSER_TIMEOUT)

  it('returns no errors for valid PostgreSQL', async () => {
    const errors = await validateSql('SELECT id FROM public.users WHERE id > 0;', 'postgresql')
    expect(errors).toEqual([])
  }, PARSER_TIMEOUT)

  it('reports a syntax error for invalid PostgreSQL', async () => {
    const errors = await validateSql('SELECT FROM WHERE ORDER;', 'postgresql')
    expect(errors.length).toBeGreaterThan(0)
  }, PARSER_TIMEOUT)

  it('validates statements independently and collects errors across them', async () => {
    // First statement is valid, second is broken — the error must anchor past line 1.
    const errors = await validateSql('SELECT 1;\nSELCT 2 FORM t;', 'mysql')
    expect(errors.length).toBeGreaterThan(0)
  }, PARSER_TIMEOUT)

  it('accepts MySQL-specific syntax without false positives', async () => {
    const valid = [
      'SELECT `order`.`id` FROM `order`;',
      'INSERT INTO t (a) VALUES (1) ON DUPLICATE KEY UPDATE a = a + 1;',
      'SELECT * FROM t LIMIT 10 OFFSET 20;',
      'WITH x AS (SELECT 1 n) SELECT ROW_NUMBER() OVER (ORDER BY n) FROM x;',
      'SHOW TABLES; EXPLAIN SELECT * FROM t;',
      'SET @x = 1; SELECT @x;',
      'USE mydb;',
      'SELECT /*+ read_from_storage(tikv[t]) */ * FROM t;',
      '-- just a comment\n'
    ]
    for (const sql of valid) {
      expect(await validateSql(sql, 'mysql'), sql).toEqual([])
    }
  }, PARSER_TIMEOUT)

  it('accepts PostgreSQL-specific syntax without false positives', async () => {
    const valid = [
      "CREATE FUNCTION f() RETURNS int AS $$ BEGIN RETURN 1; END $$ LANGUAGE plpgsql;",
      "SELECT data->>'k' FROM t WHERE id::text = '1';",
      'INSERT INTO t (a) VALUES (1) RETURNING id;',
      'INSERT INTO t (a) VALUES (1) ON CONFLICT (a) DO NOTHING;',
      'SELECT "Order"."Id", ARRAY[1,2] FROM "Order";'
    ]
    for (const sql of valid) {
      expect(await validateSql(sql, 'postgresql'), sql).toEqual([])
    }
  }, PARSER_TIMEOUT)
})

describe('validateSql — false-positive suppression', () => {
  it('skips MySQL DELIMITER scripts entirely (client directive, not server SQL)', async () => {
    const script = 'DELIMITER $$\nCREATE PROCEDURE p() BEGIN SELECT 1; END$$\nDELIMITER ;'
    expect(await validateSql(script, 'mysql')).toEqual([])
    expect(await validateSql(script, 'mariadb')).toEqual([])
  }, PARSER_TIMEOUT)

  it('allows MariaDB INSERT ... RETURNING but still flags it for plain MySQL', async () => {
    const sql = 'INSERT INTO t (a) VALUES (1) RETURNING id;'
    expect(await validateSql(sql, 'mariadb')).toEqual([])
    expect((await validateSql(sql, 'mysql')).length).toBeGreaterThan(0)
  }, PARSER_TIMEOUT)

  it('stays quiet on half-typed SQL at the caret instead of squiggling it', async () => {
    // Normal editor state between keystrokes — must not be reported.
    for (const sql of ['SELECT * FROM ', 'SELECT * FROM users WHERE', 'SELECT id,']) {
      expect(await validateSql(sql, 'mysql'), sql).toEqual([])
    }
    expect(await validateSql('SELECT * FROM ', 'postgresql')).toEqual([])
  }, PARSER_TIMEOUT)

  it('still reports genuine errors in complete statements', async () => {
    const broken = [
      'SELECT FROM WHERE;',
      'SELCT * FORM t WHRE;',
      'SELECT FROM WHERE;\nSELECT 1;'
    ]
    for (const sql of broken) {
      expect((await validateSql(sql, 'mysql')).length, sql).toBeGreaterThan(0)
    }
  }, PARSER_TIMEOUT)
})

describe('toMonacoMarkers — ParseError → Monaco IMarkerData', () => {
  it('maps fields 1:1 and tags Error severity', () => {
    const markers = toMonacoMarkers([
      { startLine: 2, endLine: 2, startColumn: 5, endColumn: 9, message: 'boom' } as any
    ])
    expect(markers).toHaveLength(1)
    const m = markers[0]
    expect(m.startLineNumber).toBe(2)
    expect(m.endLineNumber).toBe(2)
    expect(m.startColumn).toBe(5)
    expect(m.endColumn).toBe(9)
    expect(m.message).toBe('boom')
    // Mock MarkerSeverity.Error === 8
    expect(m.severity).toBe(8)
  })

  it('widens zero-width / collapsed ranges by one column so the squiggle shows', () => {
    const markers = toMonacoMarkers([
      { startLine: 1, endLine: 1, startColumn: 7, endColumn: 7, message: 'x' } as any,
      { startLine: 1, endLine: 1, startColumn: 3, endColumn: 2, message: 'y' } as any
    ])
    expect(markers[0].endColumn).toBe(8)
    expect(markers[1].endColumn).toBe(4)
  })

  it('returns an empty array for no errors', () => {
    expect(toMonacoMarkers([])).toEqual([])
  })
})

describe('SQL_SYNTAX_MARKER_OWNER', () => {
  it('is a stable non-empty owner id', () => {
    expect(SQL_SYNTAX_MARKER_OWNER).toBe('sql-syntax')
  })
})
