import { expect, test } from '../fixtures/authenticated.fixture'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiEvictMetadataCache,
  apiExecuteSelect,
  apiExecuteSql,
} from '../helpers/api-helpers'
import { runCleanupActions, runCleanupAllowingMissingObject } from '../helpers/cleanup-helpers'
import {
  FOUR_DB_DIALECTS,
  fourDbTableName,
  requireFourDbConfigs,
  selectedFourDbEngines,
} from '../config/four-db-matrix'
import { getDatabaseByType } from '../config/databases'

/**
 * 四库真实 AskData + Agent 门禁：
 * 1. 每库真实建表并写入含特殊字符的 4 行数据（复用 four-db-matrix 方言助手）；
 * 2. 真实 SELECT 取列与样例行，POST /api/ai/ask-data —— 该接口是"结果分析"契约
 *    （AiContextSnapshot.executedSql/columns/sampleRows 必填），真实 Provider 基于样例回答，
 *    断言回答非空且含行数数字；
 * 3. POST /api/ai/agent/runs SSE —— 真实 Provider 工具循环查真实库，断言终态唯一且为
 *    run.completed、发生 tool.completed、最终消息含数字；
 * 4. drop + residue=0 + 删除临时数据源。
 *
 * 与设计表门禁一样需要真实 Provider（花钱、依赖网络）：
 * ENABLE_FOUR_DB_MATRIX=1 且 ENABLE_REAL_AI_TESTS=1 才执行。
 */
const MATRIX_ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_FOUR_DB_MATRIX?.trim() || '')
const REAL_AI_ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_AI_TESTS?.trim() || '')
const ENABLED = MATRIX_ENABLED && REAL_AI_ENABLED
const PROVIDER = process.env.REAL_AI_PROVIDER || 'deepseek'
const API_BASE_URL = `${process.env.TEST_BASE_URL || 'http://localhost:18080'}/api`
const RUN_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
const TARGETS = selectedFourDbEngines()

test.skip(!ENABLED, '四库真实 AskData/Agent 需显式设置 ENABLE_FOUR_DB_MATRIX=1 且 ENABLE_REAL_AI_TESTS=1')
test.describe.configure({ mode: 'serial' })

test('四库 AI 问数/Agent 配置门禁', () => {
  const configured = requireFourDbConfigs()
  expect(configured.map(target => target.engine)).toEqual(TARGETS)
  if (!process.env.E2E_FOUR_DB_ONLY) expect(configured).toHaveLength(4)
})

interface AgentEvent { name: string; data: unknown }

/** 解析 SSE 文本为事件列表（event: 行 + data: JSON 行，空行分块）。 */
function parseSseEvents(text: string): AgentEvent[] {
  const events: AgentEvent[] = []
  for (const block of text.split(/\n\n+/)) {
    const name = block.match(/^event:\s*(\S+)/m)?.[1]
    if (!name) continue
    const dataLine = block.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('')
    let data: unknown = null
    if (dataLine) {
      try { data = JSON.parse(dataLine) } catch { data = dataLine }
    }
    events.push({ name, data })
  }
  return events
}

/** 终态事件必须恰好一个（run.completed / run.failed / run.cancelled），返回其名称。 */
function assertSingleTerminalEvent(events: AgentEvent[]): string {
  const terminal = events
    .map(event => event.name)
    .filter(name => name === 'run.completed' || name === 'run.failed' || name === 'run.cancelled')
  expect(terminal, `terminal events=${JSON.stringify(terminal)}, all=${events.map(e => e.name).join(',')}`).toHaveLength(1)
  return terminal[0]
}

for (const engine of TARGETS) {
  test(`[${engine}] 真实 AskData 分析与 Agent 工具循环`, async ({ request }) => {
    test.setTimeout(300_000)
    const config = getDatabaseByType(engine)
    if (!config) throw new Error(`Four-database AskData/Agent gate BLOCKED: ${engine} configuration is unavailable`)

    const dialect = FOUR_DB_DIALECTS[engine]
    const databaseName = dialect.executionDatabaseName(config)
    const tableName = fourDbTableName(engine, `ask_${RUN_ID}`)
    const connectionName = `E2E-FourDB-AskAgent-${engine}-${RUN_ID}`
    let dataSourceId: number | undefined
    let tableCreated = false
    let primaryError: unknown

    try {
      dataSourceId = await apiCreateDataSource(request, { ...config, name: connectionName })
      const execute = async (sql: string, select = false) => {
        const result = select
          ? await apiExecuteSelect(request, { dataSourceId, databaseName, schemaName: dialect.schemaName, sql, maxRows: 50 })
          : await apiExecuteSql(request, { dataSourceId, databaseName, schemaName: dialect.schemaName, sql })
        expect(result.success, result.message).toBe(true)
        return result
      }

      await execute(dialect.createTableSql(tableName))
      tableCreated = true
      for (const sql of dialect.insertRowsSql(tableName)) await execute(sql)
      await apiEvictMetadataCache(request, dataSourceId)

      // 真实取数：列清单 + 样例行，作为 AskData 的 snapshot 输入
      const executedSql = `${dialect.baseSelectSql(tableName)} ORDER BY ${dialect.quoteIdentifier('id')}`
      const selected = await execute(executedSql, true)
      expect(selected.data).toHaveLength(4)

      const askResponse = await request.post(`${API_BASE_URL}/ai/ask-data`, {
        data: {
          dataSourceId,
          databaseName,
          schemaName: dialect.schemaName,
          dbType: engine,
          modelProvider: PROVIDER,
          question: `表 ${tableName} 一共有多少行数据？请基于已执行 SQL 的结果回答。`,
          executedSql,
          rowCount: selected.data.length,
          columns: (selected.columns || []).map(name => ({ name, dataType: 'string' })),
          sampleRows: selected.data.slice(0, 4),
        },
        timeout: 180_000,
      })
      const askBody = await askResponse.json() as { code?: number; message?: string; data?: { answer?: string } }
      expect(askResponse.ok(), askBody.message).toBe(true)
      expect(askBody.code, askBody.message).toBe(200)
      const answer = String(askBody.data?.answer || '')
      expect(answer.trim().length, 'ask-data answer must not be empty').toBeGreaterThan(3)
      expect(answer, `answer must mention the row count, got: ${answer.slice(0, 120)}`).toMatch(/\d/)

      const agentResponse = await request.fetch(`${API_BASE_URL}/ai/agent/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        data: JSON.stringify({
          conversationId: null,
          prompt: `请使用可用的数据库工具查询表 ${tableName} 的总行数，然后用一句话回答数字。`,
          context: { dataSourceId, databaseName, schemaName: dialect.schemaName, workbenchTabId: 'e2e-four-db-ask-agent' },
          provider: PROVIDER,
          maxTurns: 8,
        }),
        timeout: 240_000,
      })
      expect(agentResponse.ok()).toBe(true)
      const events = parseSseEvents(await agentResponse.text())
      const terminal = assertSingleTerminalEvent(events)
      expect(terminal, `agent must complete, terminal=${terminal}`).toBe('run.completed')
      const toolCount = events.filter(event => event.name === 'tool.completed').length
      expect(toolCount, 'agent must have executed at least one real tool call').toBeGreaterThanOrEqual(1)
      const messages = events.filter(event => event.name === 'message.completed').map(event => event.data)
      expect(messages.length).toBeGreaterThanOrEqual(1)
      const lastMessage = messages[messages.length - 1]
      expect(JSON.stringify(lastMessage), 'agent final message must reference the row count').toMatch(/\d/)
    } catch (error) {
      primaryError = error
      throw error
    } finally {
      const cleanup = []
      if (dataSourceId && tableCreated) {
        cleanup.push({
          label: `${engine} drop ${tableName}`,
          run: () => runCleanupAllowingMissingObject(`drop ${tableName}`, () => apiExecuteSql(request, {
            dataSourceId: dataSourceId!,
            databaseName,
            schemaName: dialect.schemaName,
            sql: dialect.dropTableSql(tableName),
          })),
        })
        cleanup.push({
          label: `${engine} residue ${tableName}`,
          run: async () => {
            const residue = await apiExecuteSql(request, {
              dataSourceId: dataSourceId!,
              databaseName,
              schemaName: dialect.schemaName,
              sql: dialect.residueSql(tableName),
            })
            if (!residue.success) throw new Error(residue.message)
            const count = Number(Object.values(residue.data?.[0] || {})[0] ?? Number.NaN)
            if (count !== 0) throw new Error(`${engine} AskData/Agent cleanup residue=${count} for ${tableName}`)
          },
        })
      }
      if (dataSourceId) {
        cleanup.push({
          label: `${engine} delete datasource ${dataSourceId}`,
          run: () => apiDeleteDataSource(request, dataSourceId!),
        })
      }
      try {
        await runCleanupActions(cleanup, `${engine} four-db AskData/Agent`)
      } catch (cleanupError) {
        if (primaryError) throw new AggregateError([primaryError, cleanupError], `${engine} test and cleanup both failed`)
        throw cleanupError
      }
    }
  })
}
