import { describe, expect, it, vi } from 'vitest'
import {
  detectDelimiter,
  detectImportFileType,
  generateImportSql,
  parseCsv,
  parseJson,
  parseSqlImport,
  previewImportText,
  readFileAsText,
  type ImportOptions,
} from '../../src/utils/importUtils'


describe('readFileAsText', () => {
  it('uses Blob.text once and strips a UTF-8 BOM', async () => {
    let reads = 0
    const file = {
      text: async () => {
        reads += 1
        return '\uFEFFid,name\n1,Alice'
      },
    } as File

    await expect(readFileAsText(file)).resolves.toBe('id,name\n1,Alice')
    expect(reads).toBe(1)
  })

  it('falls back when Blob.text never settles instead of leaving the import wizard pending forever', async () => {
    const file = new File(['\uFEFFid,name\n1,Alice'], 'fallback.csv', { type: 'text/csv' })
    Object.defineProperty(file, 'text', {
      configurable: true,
      value: () => new Promise<string>(() => undefined),
    })

    await expect(readFileAsText(file, 5)).resolves.toBe('id,name\n1,Alice')
  })

  it('starts FileReader without waiting for hanging Blob and Response timeouts to accumulate', async () => {
    const file = new File(['id,name\n1,Alice'], 'parallel-fallback.csv', { type: 'text/csv' })
    Object.defineProperty(file, 'text', {
      configurable: true,
      value: () => new Promise<string>(() => undefined),
    })
    vi.stubGlobal('Response', class {
      text() {
        return new Promise<string>(() => undefined)
      }
    })

    try {
      const deadline = new Promise<string>((_, reject) => {
        globalThis.setTimeout(() => reject(new Error('parallel fallback did not finish promptly')), 100)
      })
      await expect(Promise.race([readFileAsText(file, 1_000), deadline])).resolves.toBe('id,name\n1,Alice')
    } finally {
      vi.unstubAllGlobals()
    }
  })

})

describe('parseCsv', () => {
  it('parses BOM, CRLF, quoted commas, escaped quotes and embedded newlines', () => {
    const text = '\uFEFFid,name,note\r\n1,"Alice, Jr.","line 1\r\nline 2"\r\n2,"O""Brien",ok'
    const result = parseCsv(text)

    expect(result.headers).toEqual(['id', 'name', 'note'])
    expect(result.rows).toEqual([
      ['1', 'Alice, Jr.', 'line 1\r\nline 2'],
      ['2', 'O"Brien', 'ok'],
    ])
  })

  it('distinguishes an empty CSV field from a missing trailing field', () => {
    const result = parseCsv('id,name,note\n1,,present\n2')
    expect(result.rows[0]).toEqual(['1', '', 'present'])
    expect(result.rows[1]).toEqual(['2', null, null])
  })

  it('maps the exported \\N marker to NULL while preserving empty strings', () => {
    const result = parseCsv('id,null_value,empty_value\n1,\\N,')
    expect(result.rows[0]).toEqual(['1', null, ''])

    const plan = generateImportSql(result.headers, result.rows, {
      tableName: 'round_trip',
      mappings: result.headers.map((header, sourceIndex) => ({ sourceIndex, targetColumn: header, skip: false })),
      mode: 'append',
      batchSize: 100,
      skipHeader: true,
      skipRows: 0,
      dbType: 'SQLITE',
    })
    expect(plan.sql).toContain("('1', NULL, '')")
  })

  it('supports tab and semicolon delimiters and skips blank lines', () => {
    expect(parseCsv('id\tname\n1\tAlice', '\t').rows[0]).toEqual(['1', 'Alice'])
    expect(parseCsv('id;name\n1;Alice', ';').headers).toEqual(['id', 'name'])
    expect(parseCsv('id\n1\n\n2').rows).toHaveLength(2)
  })

  it('returns empty data for empty input', () => {
    expect(parseCsv('')).toEqual({ headers: [], rows: [] })
  })
})

describe('detectDelimiter', () => {
  it('detects common delimiters and falls back to comma', () => {
    expect(detectDelimiter('id\tname\tage')).toBe('\t')
    expect(detectDelimiter('id;name;age')).toBe(';')
    expect(detectDelimiter('id,name,age')).toBe(',')
    expect(detectDelimiter('id name')).toBe(',')
  })
})

describe('parseJson', () => {
  it('preserves number, boolean and null types and fills missing keys with null', () => {
    const result = parseJson('[{"id":1,"active":true,"note":null},{"id":2,"name":"Bob"}]')
    expect(result.headers).toEqual(['id', 'active', 'note', 'name'])
    expect(result.rows).toEqual([
      [1, true, null, null],
      [2, null, null, 'Bob'],
    ])
  })

  it('serializes nested values without losing content', () => {
    const result = parseJson('[{"id":1,"meta":{"source":"ui"},"tags":["a","b"]}]')
    expect(result.rows[0]).toEqual([1, '{"source":"ui"}', '["a","b"]'])
  })

  it('rejects non-array roots and non-object array entries', () => {
    expect(() => parseJson('{"id":1}')).toThrow('根节点必须是数组')
    expect(() => parseJson('[{"id":1},2]')).toThrow('第 2 项不是对象')
  })

  it('returns empty data for an empty array', () => {
    expect(parseJson('[]')).toEqual({ headers: [], rows: [] })
  })
})

describe('previewImportText', () => {
  it('builds a CSV preview from already-read text without reading the File again', () => {
    const preview = previewImportText('roundtrip.csv', '\uFEFFid,name,note\r\n1,\u5f20\u4e09,\\N\r\n2,\u7a7a\u503c,')
    expect(preview).toEqual({
      fileType: 'csv',
      totalRows: 2,
      headers: ['id', 'name', 'note'],
      previewRows: [
        ['1', '\u5f20\u4e09', null],
        ['2', '\u7a7a\u503c', ''],
      ],
    })
  })

  it('builds JSON and SQL previews from the same in-memory text path', () => {
    expect(previewImportText('rows.json', '[{"id":1},{"id":2}]').totalRows).toBe(2)
    expect(previewImportText('seed.sql', "INSERT INTO t VALUES ('a;b'); SELECT 1;")).toMatchObject({
      fileType: 'sql',
      totalRows: 2,
      headers: ['SQL'],
    })
  })
})

describe('SQL import parsing', () => {
  it('recognizes supported extensions and rejects unsupported files', () => {
    expect(detectImportFileType('DATA.CSV')).toBe('csv')
    expect(detectImportFileType('seed.json')).toBe('json')
    expect(detectImportFileType('script.sql')).toBe('sql')
    expect(() => detectImportFileType('sheet.xlsx')).toThrow('不支持的导入文件类型')
  })

  it('splits multi-statement SQL while preserving semicolons inside strings', () => {
    const statements = parseSqlImport("INSERT INTO t VALUES ('a;b');\nUPDATE t SET value = 'c' WHERE id = 1;")
    expect(statements).toHaveLength(2)
    expect(statements[0]).toContain("'a;b'")
    expect(statements[1]).toContain('UPDATE t')
  })

  it('rejects empty SQL files', () => {
    expect(() => parseSqlImport('  -- comment only')).toThrow('不包含可执行语句')
    expect(() => parseSqlImport('/* block only */')).toThrow('不包含可执行语句')
    expect(() => parseSqlImport('# mysql style only')).toThrow('不包含可执行语句')
    expect(() => parseSqlImport('')).toThrow('不包含可执行语句')
    expect(() => parseSqlImport(';;\n;')).toThrow('不包含可执行语句')
  })

  it('keeps leading comments attached to the statement they belong to', () => {
    // 方言切分器把前导注释挂到后一条语句上——注释要保留（错误行号回溯要用），
    // 但"只有注释"的文件必须被拦住（上一条用例）。
    const statements = parseSqlImport('-- header\nSELECT 1;')
    expect(statements).toHaveLength(1)
    expect(statements[0]).toContain('-- header')
    expect(statements[0]).toContain('SELECT 1')
  })

  it('honours dbType so routine bodies are not split apart', () => {
    const sql = [
      'DELIMITER //',
      'CREATE PROCEDURE p()',
      'BEGIN',
      '  SELECT 1;',
      '  SELECT 2;',
      'END //',
      'DELIMITER ;',
    ].join('\n')
    // 传 MYSQL：整个过程体一条
    expect(parseSqlImport(sql, 'MYSQL')).toHaveLength(1)
    // 不传：退化成通用 `;` 规则，过程体被切碎（这是缺省代价，调用点应传 dbType）
    expect(parseSqlImport(sql).length).toBeGreaterThan(1)
  })

  it('honours SQL Server GO batches when dbType is given', () => {
    const sql = 'CREATE TABLE t(id int);\nGO\nINSERT INTO t VALUES (1);\nGO'
    const statements = parseSqlImport(sql, 'SQLSERVER')
    expect(statements).toHaveLength(2)
    // GO 是客户端批边界，不能作为语句发给服务器
    expect(statements.some(s => /^\s*GO\s*$/i.test(s))).toBe(false)
  })
})

describe('generateImportSql', () => {
  const baseOptions: ImportOptions = {
    tableName: 'users',
    mappings: [
      { sourceIndex: 0, targetColumn: 'id', skip: false },
      { sourceIndex: 1, targetColumn: 'name', skip: false },
    ],
    mode: 'append',
    batchSize: 100,
    skipHeader: true,
    skipRows: 0,
    dbType: 'MYSQL',
  }

  it('returns an execution plan instead of reporting planned rows as inserted rows', () => {
    const result = generateImportSql(['id', 'name'], [['001', 'Alice'], ['002', 'Bob']], baseOptions)
    expect(result.sql).toContain('INSERT INTO `users`')
    expect(result.sql).toContain("('001', 'Alice')")
    expect(result.plannedRows).toBe(2)
    expect(result.batches).toHaveLength(1)
    expect('insertedRows' in result).toBe(false)
  })

  it('creates stable batch source ranges based on file row numbers', () => {
    const result = generateImportSql(
      ['id', 'name'],
      [['1', 'A'], ['2', 'B'], ['3', 'C']],
      { ...baseOptions, batchSize: 2 },
    )
    expect(result.batches.map(batch => ({
      index: batch.index,
      start: batch.sourceStartRow,
      end: batch.sourceEndRow,
      rows: batch.rowCount,
    }))).toEqual([
      { index: 0, start: 2, end: 3, rows: 2 },
      { index: 1, start: 4, end: 4, rows: 1 },
    ])
  })

  it('honors skipped source rows and skipped mappings', () => {
    const result = generateImportSql(
      ['id', 'name'],
      [['1', 'A'], ['2', 'B'], ['3', 'C']],
      {
        ...baseOptions,
        skipRows: 1,
        mappings: [
          { sourceIndex: 0, targetColumn: 'id', skip: false },
          { sourceIndex: 1, targetColumn: 'name', skip: true },
        ],
      },
    )
    expect(result.plannedRows).toBe(2)
    expect(result.skippedRows).toBe(1)
    expect(result.sql).toContain('`id`')
    expect(result.sql).not.toContain('`name`')
    expect(result.batches[0].sourceStartRow).toBe(3)
  })

  it('keeps empty strings distinct from SQL NULL and preserves JSON primitive types', () => {
    const options: ImportOptions = {
      ...baseOptions,
      mappings: [
        { sourceIndex: 0, targetColumn: 'empty_text', skip: false },
        { sourceIndex: 1, targetColumn: 'null_value', skip: false },
        { sourceIndex: 2, targetColumn: 'amount', skip: false },
        { sourceIndex: 3, targetColumn: 'active', skip: false },
      ],
    }
    const result = generateImportSql(
      ['empty_text', 'null_value', 'amount', 'active'],
      [['', null, 12.3, true]],
      options,
    )
    expect(result.sql).toContain("('', NULL, 12.3, 1)")
  })

  it('converts CSV boolean text only for BOOLEAN, BOOL and BIT target columns', () => {
    const options: ImportOptions = {
      ...baseOptions,
      mappings: [
        { sourceIndex: 0, targetColumn: 'boolean_value', skip: false },
        { sourceIndex: 1, targetColumn: 'bool_value', skip: false },
        { sourceIndex: 2, targetColumn: 'bit_value', skip: false },
        { sourceIndex: 3, targetColumn: 'text_value', skip: false },
        { sourceIndex: 4, targetColumn: 'business_code', skip: false },
      ],
      columnTypes: {
        boolean_value: 'BOOLEAN',
        bool_value: 'BOOL',
        bit_value: 'BIT(1)',
        text_value: 'TEXT',
        business_code: 'VARCHAR(10)',
      },
    }
    const result = generateImportSql(
      ['boolean_value', 'bool_value', 'bit_value', 'text_value', 'business_code'],
      [['true', 'FALSE', ' true ', 'true', '001']],
      options,
    )
    expect(result.sql).toContain("(1, 0, 1, 'true', '001')")
  })

  it('uses PostgreSQL boolean keywords without misclassifying null, numbers, Chinese or ordinary text', () => {
    const options: ImportOptions = {
      ...baseOptions,
      dbType: 'POSTGRESQL',
      mappings: [
        { sourceIndex: 0, targetColumn: 'csv_true', skip: false },
        { sourceIndex: 1, targetColumn: 'csv_false', skip: false },
        { sourceIndex: 2, targetColumn: 'json_boolean', skip: false },
        { sourceIndex: 3, targetColumn: 'null_value', skip: false },
        { sourceIndex: 4, targetColumn: 'number_value', skip: false },
        { sourceIndex: 5, targetColumn: 'chinese_text', skip: false },
        { sourceIndex: 6, targetColumn: 'ordinary_text', skip: false },
      ],
      columnTypes: {
        csv_true: 'BOOLEAN',
        csv_false: 'BOOL',
        json_boolean: 'BOOLEAN',
        null_value: 'BOOLEAN',
        number_value: 'INTEGER',
        chinese_text: 'TEXT',
        ordinary_text: 'VARCHAR',
      },
    }
    const result = generateImportSql(
      ['csv_true', 'csv_false', 'json_boolean', 'null_value', 'number_value', 'chinese_text', 'ordinary_text'],
      [[' true ', 'FALSE', true, null, 1, '真', 'truthy']],
      options,
    )
    expect(result.sql).toContain("(TRUE, FALSE, TRUE, NULL, 1, '真', 'truthy')")
  })

  it('escapes apostrophes and uses database-specific identifier quoting', () => {
    const mysql = generateImportSql(['id', 'name'], [['1', "O'Reilly"]], baseOptions)
    expect(mysql.sql).toContain("O''Reilly")

    const postgres = generateImportSql(
      ['id', 'name'],
      [[1, 'Alice']],
      { ...baseOptions, dbType: 'POSTGRESQL', schemaName: 'public' },
    )
    expect(postgres.sql).toContain('"public"."users"')
    expect(postgres.sql).toContain("(1, 'Alice')")
  })

  it('uses single-row INSERT statements for Oracle-family databases while preserving batch accounting', () => {
    for (const dbType of ['Oracle', 'DM', 'OceanBase Oracle']) {
      const result = generateImportSql(
        ['id', 'name'],
        [['1', 'alpha'], ['2', 'beta'], ['3', 'gamma']],
        { ...baseOptions, dbType, batchSize: 100 },
      )
      expect(result.batches).toHaveLength(1)
      expect(result.batches[0].rowCount).toBe(3)
      expect(result.batches[0].sourceStartRow).toBe(2)
      expect(result.batches[0].sourceEndRow).toBe(4)
      expect(result.batches[0].sql.match(/INSERT INTO/g)).toHaveLength(3)
      expect(result.batches[0].sql).not.toContain('),\n(')
    }

    const mysql = generateImportSql(
      ['id', 'name'],
      [['1', 'alpha'], ['2', 'beta'], ['3', 'gamma']],
      { ...baseOptions, dbType: 'MySQL', batchSize: 100 },
    )
    expect(mysql.batches[0].sql.match(/INSERT INTO/g)).toHaveLength(1)
    expect(mysql.batches[0].sql).toContain('),\n(')
  })

  it('returns a localized error when no active mappings exist', () => {
    const result = generateImportSql(
      ['id'],
      [['1']],
      { ...baseOptions, mappings: [{ sourceIndex: 0, targetColumn: 'id', skip: true }] },
    )
    expect(result.errors).toContain('没有可用的字段映射')
    expect(result.sql).toBe('')
    expect(result.plannedRows).toBe(0)
  })
})
