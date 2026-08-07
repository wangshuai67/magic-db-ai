/**
 * 把后端事件翻译成"人能看懂的一行字"。
 *
 * 只做纯函数映射，不碰 Vue、不碰 DOM，这样 12 项必测里的顺序/合并/去重都能在
 * Vitest 里直接断言，不用挂载组件。
 */
import type {
  AiAgentArtifactCompletedData,
  AiAgentArtifactPayload,
  AiAgentArtifactSnapshot,
  AiAgentErrorCode,
  AiAgentEventEnvelope,
  AiAgentStepItem,
  AiAgentStepTone,
  ContextCompactedData,
  ToolEventData
} from './aiAgentTypes'

/** P0 只有 4 个只读工具，写死中文名比让模型自己编要稳。 */
const TOOL_LABELS: Record<string, string> = {
  'metadata.tables': '查询表列表',
  'metadata.table_detail': '查询表结构',
  'sql.execute_select': '执行查询',
  'sql.explain': '分析执行计划'
}

export function toolLabel(toolName?: string): string {
  if (!toolName) return '调用工具'
  return TOOL_LABELS[toolName] ?? toolName
}

/** 14 个错误码的中文文案。未知码回落到原始码，不吞掉信息。 */
const ERROR_MESSAGES: Record<AiAgentErrorCode, string> = {
  INVALID_REQUEST: '请求参数不合法',
  PROVIDER_AUTH: 'AI 服务鉴权失败，请检查密钥配置',
  PROVIDER_RATE_LIMIT: 'AI 服务限流，请稍后重试',
  PROVIDER_TIMEOUT: 'AI 服务响应超时',
  CONTEXT_LENGTH: '上下文超出模型长度限制',
  TOOL_NOT_FOUND: '工具不存在',
  TOOL_ARGUMENT_INVALID: '工具参数不合法',
  TOOL_TIMEOUT: '工具执行超时',
  TOOL_EXECUTION_FAILED: '工具执行失败',
  TOOL_LOOP_DETECTED: '检测到重复调用，已中止',
  MAX_TURNS_EXCEEDED: '已达到最大推理轮数',
  RUN_TIMEOUT: '本次运行超时',
  RUN_CANCELLED: '已取消',
  INTERNAL_ERROR: '内部错误'
}

export function errorCodeText(code?: string): string {
  if (!code) return '未知错误'
  return ERROR_MESSAGES[code as AiAgentErrorCode] ?? code
}

/**
 * 步骤合并键。
 *
 * 同一个 `toolCallId` 的 started / completed / failed 必须落到同一张卡片上。
 * 但 toolCallId 并不总是可靠——某些 provider 在流式模式下会复用固定 id，
 * 所以给一个 denylist，命中就退化成"事件类型 + 序号"的独立键。
 */
const REPEATING_TOOL_CALL_IDS = new Set(['', 'cli-tool-call', 'null', 'undefined'])

export function toolCallStepKey(toolCallId: string | undefined, index: number, eventType: string): string {
  const id = (toolCallId ?? '').trim()
  if (id && !REPEATING_TOOL_CALL_IDS.has(id)) return `tool-${id}`
  return `tool-${eventType}-${index}`
}

/** Agent 步骤卡片使用的 5 档色调。 */
export function toneForStep(step: Pick<AiAgentStepItem, 'status' | 'truncated'>): AiAgentStepTone {
  if (step.status === 'failed') return 'danger'
  if (step.status === 'running') return 'active'
  if (step.status === 'info') return 'muted'
  return step.truncated ? 'warning' : 'success'
}

function artifactObject(value: unknown): AiAgentArtifactPayload | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as AiAgentArtifactPayload
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

/** artifact.completed → 当前 run 的结构化快照；未知类型保留，坏载荷只跳过快照。 */
export function agentEventToArtifactSnapshot(
  envelope: AiAgentEventEnvelope
): AiAgentArtifactSnapshot | null {
  if (envelope.event !== 'artifact.completed') return null
  const data = (envelope.data ?? {}) as AiAgentArtifactCompletedData
  const source = artifactObject(data.artifact)
  if (!source) return null

  const artifact = { ...source }
  const artifactType = optionalText(data.artifactType) ?? optionalText(artifact.type) ?? 'unknown'
  return Object.freeze({
    key: `artifact-${envelope.runId}-${envelope.eventId}`,
    eventId: envelope.eventId,
    runId: envelope.runId,
    turn: envelope.turn,
    timestamp: envelope.timestamp,
    toolCallId: optionalText(data.toolCallId),
    toolName: optionalText(data.toolName),
    artifactType,
    artifact,
    truncated: data.truncated === true || artifact.truncated === true
  })
}

/**
 * 事件 → 步骤卡片。返回 null 表示该事件不产生卡片
 * （比如 model.started / turn.started / artifact.completed 不再堆卡片）。
 */
export function agentEventToStep(
  envelope: AiAgentEventEnvelope,
  index: number
): AiAgentStepItem | null {
  const event = envelope.event
  const seq = envelope.eventId

  if (event === 'tool.started' || event === 'tool.completed' || event === 'tool.failed') {
    const data = (envelope.data ?? {}) as ToolEventData
    const status: AiAgentStepItem['status'] =
      event === 'tool.started' ? 'running' : event === 'tool.completed' ? 'success' : 'failed'
    const item: AiAgentStepItem = {
      key: toolCallStepKey(data.toolCallId, index, 'tool'),
      label: toolLabel(data.toolName),
      status,
      tone: 'muted',
      toolName: data.toolName,
      argsSummary: data.argumentsSummary,
      resultSummary: data.resultSummary,
      truncated: data.truncated,
      durationMs: data.durationMs,
      errorCode: data.errorCode,
      errorMessage: data.errorMessage,
      seq
    }
    item.tone = toneForStep(item)
    return item
  }

  if (event === 'context.compacted') {
    const data = (envelope.data ?? {}) as ContextCompactedData
    const dropped = data.droppedMessages ?? 0
    const remaining = data.remainingMessages ?? 0
    return {
      key: `context-${envelope.eventId}`,
      label: `上下文已压缩（丢弃 ${dropped} 条，保留 ${remaining} 条）`,
      status: 'info',
      tone: 'muted',
      seq
    }
  }

  return null
}

/**
 * 合并写入。
 *
 * 关键点：end 事件（tool.completed / tool.failed）不一定带上 start 事件里的
 * `argsSummary`。直接整卡替换会把已显示的参数摘要抹成空白，所以缺字段时保留旧值。
 */
export function upsertAgentStep(steps: AiAgentStepItem[], step: AiAgentStepItem): void {
  const idx = steps.findIndex((s) => s.key === step.key)
  if (idx < 0) {
    steps.push(step)
    return
  }
  const existing = steps[idx]
  const merged: AiAgentStepItem = { ...step }
  if (merged.argsSummary === undefined) merged.argsSummary = existing.argsSummary
  if (merged.resultSummary === undefined) merged.resultSummary = existing.resultSummary
  if (merged.toolName === undefined) merged.toolName = existing.toolName
  if (merged.truncated === undefined) merged.truncated = existing.truncated
  if (merged.durationMs === undefined) merged.durationMs = existing.durationMs
  // 顺序按首次出现，不因为 completed 事件晚到而把卡片挪到末尾
  merged.seq = existing.seq
  merged.tone = toneForStep(merged)
  steps.splice(idx, 1, merged)
}

/** 耗时的短文案：小于 1s 用 ms，其余用 s。 */
export function formatDuration(ms?: number): string {
  if (ms === undefined || ms === null || Number.isNaN(ms)) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(1)}s`
}
