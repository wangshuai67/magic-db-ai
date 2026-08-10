import { describe, expect, it } from 'vitest'
import {
  createCustomDelimitedExtractor,
  formatDateTime,
  formatWithExtractor,
  getBuiltInExtractor,
  listBuiltInExtractors,
  type ExtractorInput,
} from '../../features/export/extractors'

const columns = [
  { key: 'id', header: 'ID' },
  { key: 'name', header: 'Display Name' },
  { key: 'note', header: 'Note' },
  { key: 'nil', header: 'Nullable' },
  { key: 'empty', header: 'Empty' },
  { key: 'created', header: 'Created At' },
  { key: 'unicode', header: 'Unicode' },
] as const

const row = {
  id: 7,
  name: 'Ada, "DB"',
  note: 'line1\nline2|x\tz',
  nil: null,
  empty: '',
  created: new Date('2026-07-30T01:02:03.004Z'),
  unicode: '雪😀',
}

const input: ExtractorInput = { columns, rows: [row] }

describe('built-in extractor registry', () => {
  it('exposes immutable descriptors for all built-in formats', () => {
    expect(listBuiltInExtractors()).toEqual([
      { id: 'csv', label: 'CSV', fileExtension: 'csv', mimeType: 'text/csv;charset=utf-8' },
      { id: 'tsv', label: 'TSV', fileExtension: 'tsv', mimeType: 'text/tab-separated-values;charset=utf-8' },
      { id: 'markdown', label: 'Markdown', fileExtension: 'md', mimeType: 'text/markdown;charset=utf-8' },
      { id: 'json', label: 'JSON', fileExtension: 'json', mimeType: 'application/json;charset=utf-8' },
    ])
    expect(Object.isFrozen(getBuiltInExtractor('csv'))).toBe(true)
  })
})

describe('CSV extractor', () => {
  it('keeps NULL distinct from empty strings and quotes delimiters, quotes, and newlines', () => {
    expect(formatWithExtractor('csv', input, {
      columnOrder: ['name', 'nil', 'empty', 'note'],
    })).toBe([
      'Display Name,Nullable,Empty,Note',
      '"Ada, ""DB""",\\N,,"line1\nline2|x\tz"',
    ].join('\n'))
  })

  it('supports deterministic column order, headers, separators, wrappers, dates, and ASCII Unicode escaping', () => {
    expect(formatWithExtractor('csv', input, {
      includeHeader: false,
      columnOrder: ['created', 'unicode'],
      rowDelimiter: '\r\n',
      prefix: 'BEGIN\r\n',
      suffix: '\r\nEND',
      dateTime: { mode: 'zoned', timeZone: 'Asia/Shanghai', includeMilliseconds: false },
      unicodeEscape: 'ascii',
    })).toBe('BEGIN\r\n2026-07-30T09:02:03[Asia/Shanghai],\\u96ea\\ud83d\\ude00\r\nEND')
  })
})

describe('TSV extractor', () => {
  const cases = [
    { label: 'tab', value: 'a\tb', expected: 'a\\tb' },
    { label: 'line feed', value: 'a\nb', expected: 'a\\nb' },
    { label: 'carriage return', value: 'a\rb', expected: 'a\\rb' },
    { label: 'quote', value: 'a"b', expected: 'a\\"b' },
    { label: 'backslash', value: 'a\\b', expected: 'a\\\\b' },
  ]

  it.each(cases)('uses an explicit backslash strategy for $label', ({ value, expected }) => {
    expect(formatWithExtractor('tsv', {
      columns: [{ key: 'value' }],
      rows: [{ value }],
    }, { includeHeader: false })).toBe(expected)
  })
})

describe('Markdown extractor', () => {
  it('escapes pipes and backslashes and converts embedded newlines without losing NULL/empty distinction', () => {
    expect(formatWithExtractor('markdown', input, {
      columnOrder: ['note', 'nil', 'empty'],
    })).toBe([
      '| Note | Nullable | Empty |',
      '| --- | --- | --- |',
      '| line1<br>line2\\|x\tz | NULL |  |',
    ].join('\n'))
  })

  it('supports headerless output, wrappers, line-break policy, and Unicode escaping', () => {
    expect(formatWithExtractor('markdown', {
      columns: [{ key: 'value' }],
      rows: [{ value: '雪\n😀' }],
    }, {
      includeHeader: false,
      lineBreak: 'space',
      unicodeEscape: 'ascii',
      prefix: '<',
      suffix: '>',
    })).toBe('<| \\u96ea \\ud83d\\ude00 |>')
  })
})

describe('JSON extractor', () => {
  it('preserves JSON null and empty strings, uses source keys, and obeys column order', () => {
    expect(formatWithExtractor('json', input, {
      columnOrder: ['empty', 'nil', 'id'],
    })).toBe('[{"empty":"","nil":null,"id":7}]')
  })

  it('rejects duplicate header property names instead of silently overwriting values', () => {
    expect(() => formatWithExtractor('json', {
      columns: [
        { key: 'leftId', header: 'id' },
        { key: 'rightId', header: 'id' },
      ],
      rows: [{ leftId: 1, rightId: 2 }],
    }, { propertyNames: 'header' })).toThrow('Duplicate JSON property name: id')
  })

  it('can opt into header property names, text sentinels, pretty output, date formatting, and ASCII-only JSON', () => {
    const output = formatWithExtractor('json', input, {
      columnOrder: ['nil', 'empty', 'created', 'unicode'],
      propertyNames: 'header',
      nullMode: 'text',
      nullText: '<NULL>',
      emptyStringText: '<EMPTY>',
      pretty: 2,
      dateTime: { mode: 'iso', includeMilliseconds: false },
      unicodeEscape: 'ascii',
    })
    expect(output).toBe([
      '[',
      '  {',
      '    "Nullable": "<NULL>",',
      '    "Empty": "<EMPTY>",',
      '    "Created At": "2026-07-30T01:02:03Z",',
      '    "Unicode": "\\u96ea\\ud83d\\ude00"',
      '  }',
      ']',
    ].join('\n'))
    expect(JSON.parse(output)).toEqual([{
      Nullable: '<NULL>',
      Empty: '<EMPTY>',
      'Created At': '2026-07-30T01:02:03Z',
      Unicode: '雪😀',
    }])
  })
})

describe('date/time policy', () => {
  it.each([
    { options: {}, expected: '2026-07-30T01:02:03.004Z' },
    { options: { mode: 'iso' as const, includeMilliseconds: false }, expected: '2026-07-30T01:02:03Z' },
    { options: { mode: 'epoch-millis' as const }, expected: '1785373323004' },
    { options: { mode: 'zoned' as const, timeZone: 'Asia/Shanghai' }, expected: '2026-07-30T09:02:03.004[Asia/Shanghai]' },
  ])('formats dates deterministically as $expected', ({ options, expected }) => {
    expect(formatDateTime(row.created, options)).toBe(expected)
  })

  it('rejects invalid IANA time zones without silently changing the date', () => {
    expect(() => formatDateTime(row.created, { mode: 'zoned', timeZone: 'Mars/Olympus' }))
      .toThrow('Invalid IANA time zone: Mars/Olympus')
  })
})

describe('safe custom delimited extractor', () => {
  it('supports bounded wrappers and separators through declarative configuration only', () => {
    const extractor = createCustomDelimitedExtractor({
      version: 1,
      id: 'custom:double-colon',
      label: 'Double colon',
      fileExtension: 'txt',
      delimiter: '::',
      rowDelimiter: '||',
      quoteCharacter: "'",
      escapeMode: 'quote',
      includeHeader: false,
      prefix: '<rows>',
      suffix: '</rows>',
      nullText: 'NULL',
      columnOrder: ['value', 'nil'],
    })
    expect(extractor.format({
      columns: [{ key: 'nil' }, { key: 'value' }],
      rows: [{ value: "a::b||c'", nil: null }],
    })).toBe("<rows>'a::b||c'''::NULL</rows>")
  })

  it.each([
    {
      label: 'unsupported version',
      config: { version: 2, id: 'custom:x', label: 'X', fileExtension: 'txt' },
      message: 'Unsupported custom extractor config version',
    },
    {
      label: 'script field',
      config: { version: 1, id: 'custom:x', label: 'X', fileExtension: 'txt', script: 'return row' },
      message: 'Unsupported custom extractor option: script',
    },
    {
      label: 'function value',
      config: { version: 1, id: 'custom:x', label: 'X', fileExtension: 'txt', prefix: () => 'x' },
      message: 'Executable custom extractor values are not allowed',
    },
    {
      label: 'oversized delimiter',
      config: { version: 1, id: 'custom:x', label: 'X', fileExtension: 'txt', delimiter: 'x'.repeat(17) },
      message: 'delimiter exceeds 16 characters',
    },
    {
      label: 'unknown escape mode',
      config: { version: 1, id: 'custom:x', label: 'X', fileExtension: 'txt', escapeMode: 'eval' },
      message: 'Unsupported escapeMode: eval',
    },
    {
      label: 'nested executable-shaped date option',
      config: { version: 1, id: 'custom:x', label: 'X', fileExtension: 'txt', dateTime: { formatter: 'script' } },
      message: 'Unsupported dateTime option: formatter',
    },
  ])('rejects $label', ({ config, message }) => {
    expect(() => createCustomDelimitedExtractor(config)).toThrow(message)
  })
})

describe('column contract validation', () => {
  it.each([
    {
      input: { columns: [{ key: 'id' }, { key: 'id' }], rows: [] },
      options: {},
      message: 'Duplicate extractor column key: id',
    },
    {
      input: { columns: [{ key: 'id' }], rows: [] },
      options: { columnOrder: ['missing'] },
      message: 'Unknown columnOrder key: missing',
    },
    {
      input: { columns: [{ key: 'id' }], rows: [] },
      options: { columnOrder: ['id', 'id'] },
      message: 'Duplicate columnOrder key: id',
    },
  ])('rejects ambiguous schemas: $message', ({ input: invalidInput, options, message }) => {
    expect(() => formatWithExtractor('csv', invalidInput, options)).toThrow(message)
  })
})
