import { describe, expect, it } from 'vitest'
import {
  AI_RESPONSE_ACTION_IDS,
  AI_RESPONSE_VERSION,
  adaptLegacyAiResponse,
  extractSqlFencesFromNarrative,
  isAiResponseActionId,
  isSqlFenceLanguage,
  normalizeSqlDialectFences,
  sanitizeAiResponseActions,
  trimAiResponseForPersistence,
  unwrapSqlFence,
  type AiResponseBlock,
  type AiResponseDocument
} from '../../lib/ai/aiResponse'

function document(blocks: AiResponseBlock[]): AiResponseDocument {
  return {
    version: AI_RESPONSE_VERSION,
    role: 'ai',
    intent: 'answer',
    executionPolicy: { mode: 'none' },
    blocks
  }
}

describe('AI 统一响应协议', () => {
  it('固定 role/version，并用判别联合覆盖八种 block', () => {
    const blocks: AiResponseBlock[] = [
      { type: 'narrative', markdown: '说明' },
      { type: 'object-list', items: [{ name: 'users', objectType: 'table' }] },
      { type: 'sql', sql: 'select 1' },
      { type: 'result', columns: [{ key: 'id' }], rows: [{ id: 1 }] },
      { type: 'clarification', question: '哪个库？' },
      { type: 'diagnosis', summary: '字段不存在' },
      { type: 'write-review', operation: 'update', risk: 'high', summary: '将更新全表' },
      { type: 'suggestions', items: [{ title: '增加过滤条件' }] }
    ]

    const response = document(blocks)
    expect(response).toMatchObject({ version: 1, role: 'ai', blocks })
    expect(response.blocks.map(block => block.type)).toEqual([
      'narrative',
      'object-list',
      'sql',
      'result',
      'clarification',
      'diagnosis',
      'write-review',
      'suggestions'
    ])
  })

  it('action 仅接受白名单标识并丢弃畸形项', () => {
    for (const id of AI_RESPONSE_ACTION_IDS) expect(isAiResponseActionId(id)).toBe(true)
    expect(isAiResponseActionId('run-shell')).toBe(false)
    expect(isAiResponseActionId(null)).toBe(false)

    expect(sanitizeAiResponseActions([
      { id: 'copy-sql', label: '复制', targetBlockId: 'sql-1', disabled: true },
      { id: 'run-shell', label: '执行命令' },
      { id: 'retry' },
      null
    ])).toEqual([
      { id: 'copy-sql', label: '复制', targetBlockId: 'sql-1', disabled: true }
    ])
  })
})

describe('SQL 方言围栏归一化', () => {
  it.each(['sql', 'MYSQL', 'postgresql', 'pgsql', 'plsql', 'TSQL', 'dameng', 'clickhouse'])(
    '识别 SQL 方言标签 %s',
    language => {
      expect(isSqlFenceLanguage(language)).toBe(true)
    }
  )

  it('只归一化已知 SQL 方言，保留缩进、围栏字符与未知语言', () => {
    const markdown = [
      '说明',
      '  ```MySQL',
      'select 1;',
      '  ```',
      '~~~postgresql',
      'select 2;',
      '~~~',
      '```javascript',
      'console.log(1)',
      '```',
      '```',
      'plain code',
      '```'
    ].join('\n')

    expect(normalizeSqlDialectFences(markdown)).toBe([
      '说明',
      '  ```sql',
      'select 1;',
      '  ```',
      '~~~sql',
      'select 2;',
      '~~~',
      '```javascript',
      'console.log(1)',
      '```',
      '```',
      'plain code',
      '```'
    ].join('\n'))
  })

  it('只拆除包裹整段内容的 SQL/无语言围栏', () => {
    expect(unwrapSqlFence('```oracle\nSELECT * FROM dual;\n```')).toBe('SELECT * FROM dual;')
    expect(unwrapSqlFence('~~~\nselect 1\n~~~')).toBe('select 1')
    expect(unwrapSqlFence('```javascript\nselect(1)\n```')).toBe('```javascript\nselect(1)\n```')
    expect(unwrapSqlFence('  select 1  ')).toBe('select 1')
  })

  it('仅提取完整且明确标注 SQL 方言的围栏，保留未知、无语言和未闭合围栏', () => {
    const extracted = extractSqlFencesFromNarrative([
      '先检查条件。',
      '```postgresql',
      'SELECT * FROM users;',
      '```',
      '```javascript',
      'console.log(1)',
      '```',
      '```',
      'plain code',
      '```',
      '```mysql',
      'SELECT * FROM unfinished'
    ].join('\n'))

    expect(extracted.sqlBlocks).toEqual([{ sql: 'SELECT * FROM users;', dialect: 'postgresql' }])
    expect(extracted.narrative).toContain('先检查条件。')
    expect(extracted.narrative).toContain('```javascript')
    expect(extracted.narrative).toContain('plain code')
    expect(extracted.narrative).toContain('```mysql\nSELECT * FROM unfinished')
  })
})

describe('legacy text/sql adapter', () => {
  it('把普通旧文本转换成 narrative，并默认禁止自动执行', () => {
    expect(adaptLegacyAiResponse({ role: 'ai', text: ' 查询完成 ' })).toEqual({
      version: 1,
      role: 'ai',
      intent: 'answer',
      executionPolicy: { mode: 'none' },
      blocks: [{ id: 'legacy-narrative', type: 'narrative', markdown: '查询完成' }]
    })
  })

  it('把解释和围栏 SQL 拆成 narrative + 无围栏 sql block', () => {
    const response = adaptLegacyAiResponse(
      {
        role: 'ai',
        text: '请先确认过滤条件',
        sql: '```postgresql\nSELECT * FROM users WHERE active = true;\n```'
      },
      {
        dialect: 'POSTGRESQL',
        intent: 'review-write',
        executionPolicy: { mode: 'confirm-write', confirmationRequired: true },
        runId: 'run-1',
        partial: false
      }
    )

    expect(response).toMatchObject({
      intent: 'review-write',
      executionPolicy: { mode: 'confirm-write', confirmationRequired: true },
      runId: 'run-1',
      partial: false
    })
    expect(response.blocks).toEqual([
      { id: 'legacy-narrative', type: 'narrative', markdown: '请先确认过滤条件' },
      {
        id: 'legacy-sql',
        type: 'sql',
        sql: 'SELECT * FROM users WHERE active = true;',
        dialect: 'POSTGRESQL',
        statementType: 'unknown'
      }
    ])
  })

  it('text 与 sql 相同或 text 本身是 fenced SQL 时不重复 narrative', () => {
    const duplicated = adaptLegacyAiResponse({ text: 'select 1', sql: 'select 1' })
    expect(duplicated.blocks).toEqual([
      { id: 'legacy-sql', type: 'sql', sql: 'select 1', dialect: undefined, statementType: 'unknown' }
    ])

    const fencedOnly = adaptLegacyAiResponse('```mysql\nselect 2\n```')
    expect(fencedOnly.intent).toBe('compose-sql')
    expect(fencedOnly.blocks).toEqual([
      { id: 'legacy-sql', type: 'sql', sql: 'select 2', dialect: undefined, statementType: 'unknown' }
    ])
  })

  it('空旧消息得到空 block，并过滤 options 中的未知 action', () => {
    const response = adaptLegacyAiResponse(
      { text: '   ', sql: '' },
      {
        actions: [
          { id: 'retry', label: '重试' },
          { id: 'run-shell', label: '命令' }
        ] as never
      }
    )
    expect(response.blocks).toEqual([])
    expect(response.actions).toEqual([{ id: 'retry', label: '重试' }])
  })
})

describe('持久化裁剪', () => {
  it('逐分支裁剪八种 block 的长文本、列表和结果行列', () => {
    const long = 'abcdef'
    const circular: Record<string, unknown> = { value: long, bigint: 12n }
    circular.self = circular
    const source = document([
      { id: 'n', type: 'narrative', markdown: long },
      {
        id: 'o',
        type: 'object-list',
        title: long,
        items: [
          { name: long, objectType: long, database: long, schema: long, description: long, status: long },
          { name: 'second', objectType: 'table' }
        ]
      },
      {
        id: 's',
        type: 'sql',
        sql: '```mysql\nabcdef\n```',
        dialect: long,
        title: long,
        explanation: long
      },
      {
        id: 'r',
        type: 'result',
        columns: [
          { key: long, label: long, dataType: long },
          { key: 'second' }
        ],
        rows: [circular, { value: 'second' }],
        summary: long
      },
      {
        id: 'c',
        type: 'clarification',
        question: long,
        context: long,
        options: [
          { value: long, label: long, description: long },
          { value: '2', label: 'second' }
        ]
      },
      {
        id: 'd',
        type: 'diagnosis',
        summary: long,
        cause: long,
        errorCode: long,
        evidence: [long, 'second'],
        recommendations: [long, 'second']
      },
      {
        id: 'w',
        type: 'write-review',
        operation: 'delete',
        risk: 'high',
        summary: long,
        target: long,
        sqlBlockId: long,
        warnings: [long, 'second']
      },
      {
        id: 'g',
        type: 'suggestions',
        title: long,
        items: [
          {
            title: long,
            description: long,
            action: { id: 'submit-clarification', label: long, value: long }
          },
          { title: 'second' }
        ]
      }
    ])

    const trimmed = trimAiResponseForPersistence(source, {
      maxTextLength: 3,
      maxItemsPerBlock: 1,
      maxResultRows: 1,
      maxResultColumns: 1
    })

    expect(trimmed.blocks[0]).toEqual({ id: 'n', type: 'narrative', markdown: 'abc…' })
    expect(trimmed.blocks[1]).toMatchObject({
      type: 'object-list',
      title: 'abc…',
      truncated: true,
      items: [{
        name: 'abc…',
        objectType: 'abc…',
        database: 'abc…',
        schema: 'abc…',
        description: 'abc…',
        status: 'abc…'
      }]
    })
    expect(trimmed.blocks[2]).toMatchObject({
      type: 'sql',
      sql: 'abc…',
      dialect: 'abc…',
      title: 'abc…',
      explanation: 'abc…'
    })
    expect(trimmed.blocks[3]).toMatchObject({
      type: 'result',
      columns: [{ key: 'abc…', label: 'abc…', dataType: 'abc…' }],
      rows: [],
      summary: 'abc…',
      truncated: true
    })
    expect(trimmed.blocks[4]).toMatchObject({
      type: 'clarification',
      question: 'abc…',
      context: 'abc…',
      options: [{ value: 'abc…', label: 'abc…', description: 'abc…' }]
    })
    expect(trimmed.blocks[5]).toMatchObject({
      type: 'diagnosis',
      summary: 'abc…',
      cause: 'abc…',
      errorCode: 'abc…',
      evidence: ['abc…'],
      recommendations: ['abc…']
    })
    expect(trimmed.blocks[6]).toMatchObject({
      type: 'write-review',
      summary: 'abc…',
      target: 'abc…',
      sqlBlockId: 'abc…',
      warnings: ['abc…']
    })
    expect(trimmed.blocks[7]).toMatchObject({
      type: 'suggestions',
      title: 'abc…',
      items: [{
        title: 'abc…',
        description: 'abc…',
        action: { id: 'submit-clarification', label: 'abc…', value: 'abc…' }
      }]
    })
    expect(source.blocks[0]).toEqual({ id: 'n', type: 'narrative', markdown: long })
  })

  it('限制 block/action 数量、裁剪 runId，并删除全部非法 action', () => {
    const source: AiResponseDocument = {
      ...document([
        { type: 'narrative', markdown: 'one' },
        { type: 'narrative', markdown: 'two' }
      ]),
      runId: 'run-long',
      actions: [
        { id: 'copy-sql', label: 'copy-long' },
        { id: 'retry', label: 'retry-long' },
        { id: 'run-shell', label: 'bad' }
      ] as never
    }

    const trimmed = trimAiResponseForPersistence(source, {
      maxBlocks: 1,
      maxActions: 1,
      maxTextLength: 4
    })
    expect(trimmed.blocks).toHaveLength(1)
    expect(trimmed.runId).toBe('run-…')
    expect(trimmed.actions).toEqual([{ id: 'copy-sql', label: 'copy…' }])

    const withoutActions = trimAiResponseForPersistence({
      ...source,
      actions: [{ id: 'run-shell', label: 'bad' }] as never
    })
    expect('actions' in withoutActions).toBe(false)
  })

  it('结果行含 bigint 或循环引用时仍完全移除，元数据可 JSON 序列化', () => {
    const circular: Record<string, unknown> = { id: 1 }
    circular.self = circular
    const source = document([{
      type: 'result',
      columns: [{ key: 'payload' }],
      rows: [{ circular, bigint: 9n, nested: { next: { value: 'deep' } }, list: [1, 2] }],
      rowCount: 1,
      elapsedMs: 5,
      summary: '一行'
    }])

    const trimmed = trimAiResponseForPersistence(source)
    expect(trimmed.blocks[0]).toMatchObject({
      type: 'result',
      columns: [{ key: 'payload' }],
      rows: [],
      rowCount: 1,
      elapsedMs: 5,
      summary: '一行',
      truncated: true
    })
    expect((source.blocks[0] as { rows: unknown[] }).rows).toHaveLength(1)
    expect(() => JSON.stringify(trimmed)).not.toThrow()
  })

  it('持久化 clarification 原问题与显式空 Schema 的响应作用域', () => {
    const source: AiResponseDocument = {
      ...document([{
        id: 'clarify',
        type: 'clarification',
        question: '请选择数据库',
        originalPrompt: '列出所有表',
        options: [{ value: 'database:demo', label: 'demo' }],
        allowFreeText: false
      }]),
      scope: {
        connectionId: 7,
        database: 'demo',
        schemaName: '',
        dbType: 'POSTGRESQL',
        workbenchTabId: 'tab-7'
      }
    }

    const trimmed = trimAiResponseForPersistence(source)
    expect(trimmed.blocks[0]).toEqual(expect.objectContaining({
      type: 'clarification',
      originalPrompt: '列出所有表'
    }))
    expect(trimmed.scope).toEqual(source.scope)
  })
})
