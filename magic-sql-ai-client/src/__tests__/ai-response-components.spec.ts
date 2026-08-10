import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import AiObjectListBlock from '../components/ai/AiObjectListBlock.vue'
import AiRecoveryBlock from '../components/ai/AiRecoveryBlock.vue'
import AiResponseDocument from '../components/ai/AiResponseDocument.vue'
import AiResultBlock from '../components/ai/AiResultBlock.vue'
import AiSqlBlock from '../components/ai/AiSqlBlock.vue'
import type {
  AiClarificationBlock,
  AiDiagnosisBlock,
  AiObjectListBlock as AiObjectListBlockModel,
  AiResponseDocument as AiResponseDocumentModel,
  AiSuggestionsBlock,
  AiWriteReviewBlock
} from '../lib/ai/aiResponse'

const objectBlock: AiObjectListBlockModel = {
  id: 'objects',
  type: 'object-list',
  title: '业务对象',
  total: 4,
  truncated: true,
  items: [
    {
      name: 'orders',
      objectType: 'TABLE',
      database: 'commerce',
      schema: 'public',
      description: '订单主表',
      status: 'ONLINE'
    },
    {
      name: 'customers',
      objectType: 'VIEW',
      database: 'commerce',
      schema: 'reporting'
    }
  ]
}

function fullDocument(): AiResponseDocumentModel {
  return {
    version: 1,
    role: 'ai',
    intent: 'analyze-result',
    executionPolicy: { mode: 'read-only' },
    blocks: [
      { id: 'intro', type: 'narrative', markdown: '共找到 **2** 个业务对象。' },
      objectBlock,
      {
        id: 'query',
        type: 'sql',
        title: '汇总查询',
        sql: 'SELECT id, total FROM orders',
        dialect: 'postgresql',
        statementType: 'query',
        readOnly: true,
        explanation: '读取订单汇总。'
      },
      {
        id: 'result',
        type: 'result',
        columns: [
          { key: 'id', label: '订单 ID', dataType: 'BIGINT' },
          { key: 'meta', label: '元数据' }
        ],
        rows: [{ id: 7, meta: { source: 'sync' } }],
        rowCount: 10,
        elapsedMs: 23,
        summary: '查询完成',
        truncated: true
      },
      {
        id: 'clarify',
        type: 'clarification',
        question: '请选择时间范围',
        options: [{ value: '7d', label: '最近 7 天' }],
        allowFreeText: true
      },
      {
        id: 'diagnosis',
        type: 'diagnosis',
        summary: '字段不存在',
        errorCode: '42703',
        cause: '字段已改名',
        evidence: ['数据库返回 undefined_column'],
        recommendations: ['刷新表结构']
      },
      {
        id: 'write',
        type: 'write-review',
        operation: 'update',
        risk: 'high',
        summary: '将修改历史订单',
        target: 'public.orders',
        estimatedAffectedRows: 1200,
        warnings: ['缺少时间范围']
      },
      {
        id: 'suggestions',
        type: 'suggestions',
        title: '后续建议',
        items: [{
          title: '打开订单表',
          action: { id: 'open-object', label: '打开', value: 'public.orders' }
        }]
      }
    ],
    actions: [{ id: 'retry', label: '重新分析' }]
  }
}

describe('AiResponseDocument', () => {
  it('按协议渲染 narrative、object-list、sql、result 与全部恢复类 block', () => {
    const wrapper = mount(AiResponseDocument, { props: { document: fullDocument() } })

    expect(wrapper.find('.narrative-block strong').text()).toBe('2')
    expect(wrapper.text()).toContain('共找到 2 个业务对象。')
    expect(wrapper.text()).toContain('orders')
    expect(wrapper.text()).toContain('SELECT id, total FROM orders')
    expect(wrapper.text()).toContain('查询完成')
    expect(wrapper.text()).toContain('请选择时间范围')
    expect(wrapper.text()).toContain('字段不存在')
    expect(wrapper.text()).toContain('将修改历史订单')
    expect(wrapper.text()).toContain('打开订单表')
    expect(wrapper.text()).toContain('重新分析')
  })

  it('安全渲染 narrative 的基础 Markdown，不解释模型返回的原始 HTML', () => {
    const document = fullDocument()
    document.blocks = [{
      type: 'narrative',
      markdown: '**重点**\n`SELECT 1`\n<img src=x onerror="alert(1)">'
    }]
    const wrapper = mount(AiResponseDocument, { props: { document } })

    expect(wrapper.find('strong').text()).toBe('重点')
    expect(wrapper.find('code').text()).toBe('SELECT 1')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.html()).not.toContain('onerror')
  })

  it('只向外转发固定语义 action，不动态 emit 模型 action 名', async () => {
    const wrapper = mount(AiResponseDocument, { props: { document: fullDocument() } })

    await wrapper.find('.object-refresh').trigger('click')
    await wrapper.find('.object-actions button').trigger('click')
    await wrapper.find('.ai-sql-block .ai-btn-primary').trigger('click')
    await wrapper.find('.suggestion-items button').trigger('click')
    await wrapper.find('.document-actions button').trigger('click')

    expect(wrapper.emitted('action')).toEqual([
      [{ id: 'refresh-objects', blockId: 'objects' }],
      [{
        id: 'open-object',
        blockId: 'objects',
        item: objectBlock.items[0],
        qualifiedName: 'commerce.public.orders'
      }],
      [{ id: 'execute-sql', blockId: 'query', sql: 'SELECT id, total FROM orders' }],
      [{ id: 'open-object', value: 'public.orders' }],
      [{ id: 'retry' }]
    ])
    expect(wrapper.emitted('retry')).toBeUndefined()
    expect(wrapper.emitted('open-object')).toBeUndefined()
  })

  it('元数据意图不展示任何 SQL 插入入口，并过滤文档级插入 action', () => {
    const document: AiResponseDocumentModel = {
      version: 1,
      role: 'ai',
      intent: 'inspect-objects',
      executionPolicy: { mode: 'read-only' },
      blocks: [{
        id: 'metadata-sql',
        type: 'sql',
        sql: 'SELECT table_name FROM information_schema.tables',
        statementType: 'query',
        readOnly: true
      }],
      actions: [
        { id: 'insert-sql', label: '插入 SQL', targetBlockId: 'metadata-sql' },
        { id: 'copy-sql', label: '复制 SQL', targetBlockId: 'metadata-sql' }
      ]
    }

    const wrapper = mount(AiResponseDocument, { props: { document } })

    expect(wrapper.find('.edit-toggle').exists()).toBe(false)
    expect(wrapper.find('.sql-edit-actions').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('插入 SQL')
    expect(wrapper.text()).not.toContain('新查询页')
    expect(wrapper.findAll('.document-actions button').map(button => button.text())).toEqual(['复制 SQL'])
  })
})

describe('AiObjectListBlock', () => {
  it('支持搜索、计数、scope、截断提示与全部对象语义事件', async () => {
    const wrapper = mount(AiObjectListBlock, { props: { block: objectBlock } })

    expect(wrapper.text()).toContain('2 项（共 4 项）')
    expect(wrapper.text()).toContain('commerce / public')
    expect(wrapper.text()).toContain('仅展示部分对象')

    await wrapper.find('input[type="search"]').setValue('reporting')
    await nextTick()
    expect(wrapper.findAll('.object-item')).toHaveLength(1)
    expect(wrapper.text()).toContain('1 / 2 项（共 4 项）')
    expect(wrapper.text()).toContain('customers')

    const buttons = wrapper.findAll('.object-actions button')
    for (const button of buttons) await button.trigger('click')
    await wrapper.find('.object-refresh').trigger('click')

    const expectedPayload = {
      blockId: 'objects',
      item: objectBlock.items[1],
      qualifiedName: 'commerce.reporting.customers'
    }
    expect(wrapper.emitted('open-object')?.[0]).toEqual([expectedPayload])
    expect(wrapper.emitted('open-structure')?.[0]).toEqual([expectedPayload])
    expect(wrapper.emitted('generate-select')?.[0]).toEqual([expectedPayload])
    expect(wrapper.emitted('copy-qualified-name')?.[0]).toEqual([expectedPayload])
    expect(wrapper.emitted('refresh')).toHaveLength(1)
  })
})

describe('AiSqlBlock', () => {
  const queryBlock = {
    id: 'query',
    type: 'sql' as const,
    sql: 'SELECT * FROM orders',
    statementType: 'query' as const,
    readOnly: true
  }

  it('只读安全查询显示运行、新查询页、复制及展开后的次级编辑动作', async () => {
    const wrapper = mount(AiSqlBlock, {
      props: { block: queryBlock, purpose: 'query', safety: 'safe' }
    })

    expect(wrapper.text()).toContain('运行')
    expect(wrapper.text()).toContain('新查询页')
    expect(wrapper.text()).not.toContain('审查')

    await wrapper.find('.edit-toggle').trigger('click')
    expect(wrapper.text()).toContain('插入光标处')
    expect(wrapper.text()).toContain('追加到末尾')
    expect(wrapper.text()).toContain('替换当前 SQL')

    await wrapper.find('.ai-btn-primary').trigger('click')
    await wrapper.find('.ai-btn-secondary').trigger('click')
    await wrapper.find('.sql-actions .ai-btn-ghost:not(.edit-toggle)').trigger('click')
    const editButtons = wrapper.findAll('.sql-edit-actions button')
    for (const button of editButtons) await button.trigger('click')

    const payload = { blockId: 'query', sql: 'SELECT * FROM orders' }
    expect(wrapper.emitted('run')?.[0]).toEqual([payload])
    expect(wrapper.emitted('open-query')?.[0]).toEqual([payload])
    expect(wrapper.emitted('copy')?.[0]).toEqual([payload])
    expect(wrapper.emitted('insert')?.[0]).toEqual([payload])
    expect(wrapper.emitted('append')?.[0]).toEqual([payload])
    expect(wrapper.emitted('replace')?.[0]).toEqual([payload])
  })

  it('写语句或阻断安全状态不显示运行而显示审查', () => {
    const wrapper = mount(AiSqlBlock, {
      props: {
        block: { ...queryBlock, statementType: 'dml', readOnly: false },
        purpose: 'write',
        safety: 'blocked'
      }
    })

    const primaryActionLabels = wrapper.findAll('.sql-actions button').map(button => button.text())
    expect(primaryActionLabels).not.toContain('运行')
    expect(primaryActionLabels).toContain('在编辑器中审查')
    expect(wrapper.text()).toContain('禁止直接运行')
  })
})

describe('AiResultBlock', () => {
  it('展示行列耗时、类型、截断状态并稳定格式化结果值', () => {
    const wrapper = mount(AiResultBlock, {
      props: {
        block: {
          type: 'result',
          columns: [
            { key: 'nullable', label: '空值', dataType: 'TEXT' },
            { key: 'payload', label: '载荷', dataType: 'JSON' }
          ],
          rows: [{ nullable: null, payload: { ok: true } }],
          rowCount: 8,
          elapsedMs: 15,
          truncated: true
        }
      }
    })

    expect(wrapper.text()).toContain('8 行 · 2 列 · 15 ms')
    expect(wrapper.text()).toContain('TEXT')
    expect(wrapper.text()).toContain('NULL')
    expect(wrapper.text()).toContain('{"ok":true}')
    expect(wrapper.text()).toContain('结果已截断')
  })
})

describe('AiRecoveryBlock', () => {
  it('澄清块支持选项与自由文本提交', async () => {
    const block: AiClarificationBlock = {
      id: 'clarify',
      type: 'clarification',
      question: '选择环境',
      options: [{ value: 'prod', label: '生产环境' }],
      allowFreeText: true
    }
    const wrapper = mount(AiRecoveryBlock, { props: { block } })

    await wrapper.find('.clarification-options button').trigger('click')
    await wrapper.find('.clarification-form input').setValue(' staging ')
    await wrapper.find('.clarification-form').trigger('submit')

    expect(wrapper.emitted('submit-clarification')).toEqual([
      [{ blockId: 'clarify', value: 'prod' }],
      [{ blockId: 'clarify', value: 'staging' }]
    ])
  })

  it('诊断、写审查与建议只发出各自固定事件', async () => {
    const diagnosis: AiDiagnosisBlock = { id: 'd', type: 'diagnosis', summary: '连接超时' }
    const diagnosisWrapper = mount(AiRecoveryBlock, { props: { block: diagnosis } })
    await diagnosisWrapper.find('.recovery-actions button').trigger('click')
    expect(diagnosisWrapper.emitted('retry')?.[0]).toEqual([{ blockId: 'd' }])

    const review: AiWriteReviewBlock = {
      id: 'w',
      type: 'write-review',
      operation: 'delete',
      risk: 'high',
      summary: '删除历史数据',
      sqlBlockId: 'sql-write'
    }
    const reviewWrapper = mount(AiRecoveryBlock, { props: { block: review } })
    expect(reviewWrapper.text()).toContain('在编辑器中审查')
    expect(reviewWrapper.text()).not.toContain('确认执行')
    const reviewButtons = reviewWrapper.findAll('.recovery-actions button')
    await reviewButtons[0].trigger('click')
    await reviewButtons[1].trigger('click')
    expect(reviewWrapper.emitted('cancel-write')?.[0]).toEqual([{ blockId: 'w', targetBlockId: 'sql-write' }])
    expect(reviewWrapper.emitted('confirm-write')?.[0]).toEqual([{ blockId: 'w', targetBlockId: 'sql-write' }])

    const suggestions: AiSuggestionsBlock = {
      id: 's',
      type: 'suggestions',
      items: [{ title: '重试', action: { id: 'retry', label: '重试' } }]
    }
    const suggestionWrapper = mount(AiRecoveryBlock, { props: { block: suggestions } })
    await suggestionWrapper.find('.suggestion-items button').trigger('click')
    expect(suggestionWrapper.emitted('suggestion')?.[0]).toEqual([{ id: 'retry', label: '重试' }])
    expect(suggestionWrapper.emitted('retry')).toBeUndefined()
  })
})
