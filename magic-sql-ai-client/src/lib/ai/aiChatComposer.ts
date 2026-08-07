/**
 * AI 面板输入区 / 消息滚动的纯逻辑。
 *
 * 抽出来的理由：这些规则（模式路由、滚动阈值、输入框高度夹取）都是「说不清就会做错」
 * 的细节，放在组件里只能靠挂载测，放在这里可以直接断言。
 * 交互常量与函数集中于此，便于组件复用和精确测试。
 */

import type { AiAnswerMode } from './aiIntentRouter'

export type { AiAnswerMode } from './aiIntentRouter'
/** 兼容既有导入名与未迁移的 `ask`；新代码统一使用 AiAnswerMode。 */
export type AiChatMode = AiAnswerMode | 'ask'

export const AI_CHAT_PRIMARY_MODES: AiAnswerMode[] = ['auto', 'query', 'draft']
export const AI_CHAT_MODES: AiAnswerMode[] = [...AI_CHAT_PRIMARY_MODES, 'agent']

export interface AiChatModeMeta {
  label: string
  badge?: string
  badgeType?: 'success' | 'warning' | 'info' | 'primary'
  hint: string
  placeholder: string
  executionHint?: string
}

export const AI_CHAT_MODE_META: Record<AiAnswerMode, AiChatModeMeta> = {
  auto: {
    label: '智能模式',
    badge: '推荐',
    badgeType: 'primary',
    hint: '自动判断是否执行（安全优先，多数情况生成预览）',
    placeholder: '描述你的问题或 SQL 需求…',
    executionHint: '⚡ 自动判断'
  },
  query: {
    label: '执行模式',
    badge: '会执行',
    badgeType: 'success',
    hint: '总是执行查询或调用工具，基于真实数据回答',
    placeholder: '描述要查询或统计的数据，例如：本月各区域订单总额',
    executionHint: '✓ 总是执行'
  },
  draft: {
    label: '草稿模式',
    badge: '不执行',
    badgeType: 'warning',
    hint: '只生成 SQL 预览，不会执行',
    placeholder: '描述要生成或处理的 SQL…',
    executionHint: '○ 仅预览'
  },
  agent: {
    label: '工具模式',
    badge: 'Agent',
    badgeType: 'info',
    hint: '使用 Agent 工具链完成复杂任务（元数据查询+执行）',
    placeholder: '描述需要 Agent 完成的任务…',
    executionHint: '🔧 工具增强'
  }
}

/** 回答方式记忆沿用旧 key，由 normalizeAnswerMode 兼容迁移旧值。 */
export const AI_CHAT_MODE_STORAGE_KEY = 'magic.ai.chat.mode'

export type AiChatAction =
  | 'general'
  | 'generate'
  | 'explain'
  | 'optimize'
  | 'fix'
  | 'convert'
  | 'sampleData'
  | 'query'
  | 'exploreSchema'
  | 'executeAndExplain'
  | 'generateNoExec'

export interface AiChatActionMeta {
  label: string
  placeholder: string
  icon: 'chat' | 'magic' | 'help' | 'bolt' | 'tools' | 'switch' | 'sample' | 'search' | 'table' | 'play'
}

const DRAFT_ACTIONS: AiChatAction[] = ['general', 'generate', 'explain', 'optimize', 'fix', 'convert', 'sampleData']
// 移除 generateNoExec：在"执行模式"下提供"生成但不执行"选项语义矛盾，
// 用户想要不执行应直接选择"草稿模式"
const QUERY_ACTIONS: AiChatAction[] = ['general', 'query', 'exploreSchema', 'executeAndExplain']

export const AI_CHAT_ACTIONS: Record<AiAnswerMode, AiChatAction[]> = {
  auto: DRAFT_ACTIONS,
  query: QUERY_ACTIONS,
  draft: DRAFT_ACTIONS,
  agent: QUERY_ACTIONS
}

export const AI_CHAT_ACTION_META: Record<AiChatAction, AiChatActionMeta> = {
  general: { label: '通用问答', placeholder: '问我任何问题…', icon: 'chat' },
  generate: { label: '生成 SQL', placeholder: '描述你想查询什么，例如：统计最近 7 天每个用户的订单数', icon: 'magic' },
  explain: { label: '解释 SQL', placeholder: '可留空，或补充你关心的点', icon: 'help' },
  optimize: { label: '优化 SQL', placeholder: '可留空，或说明优化目标，例如：减少全表扫描', icon: 'bolt' },
  fix: { label: '修复错误', placeholder: '粘贴报错或说明期望结果', icon: 'tools' },
  convert: { label: '转换方言', placeholder: '例如：转换成 PostgreSQL / MySQL / SQL Server', icon: 'switch' },
  sampleData: { label: '生成样例', placeholder: '描述要生成的样例数据或测试语句', icon: 'sample' },
  query: { label: '查询数据', placeholder: '描述要查询或统计的数据，例如：本月各区域订单总额', icon: 'search' },
  exploreSchema: { label: '查看表结构', placeholder: '描述想了解的表或结构，例如：orders 表的字段和索引', icon: 'table' },
  executeAndExplain: { label: '执行并解释', placeholder: '描述要执行并分析的只读 SQL 或数据问题', icon: 'play' },
  generateNoExec: { label: '生成但不执行', placeholder: '描述要生成的 SQL，Agent 不会执行它', icon: 'magic' }
}

/** 这些专项动作可以直接使用当前连接、编辑器 SQL 或结果集作为正文上下文。 */
export const AI_CHAT_CONTEXT_ACTIONS: AiChatAction[] = [
  'generate',
  'explain',
  'optimize',
  'fix',
  'convert',
  'sampleData',
  'query',
  'exploreSchema',
  'executeAndExplain',
  'generateNoExec'
]

export type AiChatSubmitIntent =
  | {
      answerMode: AiAnswerMode
      action: AiChatAction
      mode?: never
    }
  | {
      /** @deprecated 仅供尚未迁移的宿主接线通过类型检查。Composer 不会发送此形态。 */
      mode: AiChatMode | undefined
      action: AiChatAction
      answerMode?: never
    }

export function defaultChatAction(answerMode: AiAnswerMode): AiChatAction {
  return AI_CHAT_ACTIONS[answerMode][0]
}

export function normalizeChatAction(value: unknown, answerMode: AiAnswerMode): AiChatAction {
  const actions = AI_CHAT_ACTIONS[answerMode]
  return typeof value === 'string' && actions.includes(value as AiChatAction)
    ? value as AiChatAction
    : defaultChatAction(answerMode)
}

export function normalizeAnswerMode(value: unknown): AiAnswerMode {
  if (value === 'ask') return 'draft'
  return typeof value === 'string' && AI_CHAT_MODES.includes(value as AiAnswerMode)
    ? value as AiAnswerMode
    : 'auto'
}

/** @deprecated 使用 normalizeAnswerMode；保留名称供旧 localStorage 接线平滑迁移。 */
export function normalizeChatMode(value: unknown): AiAnswerMode {
  return normalizeAnswerMode(value)
}

export function canSubmitChatPrompt(prompt: string, action: AiChatAction): boolean {
  return Boolean((prompt ?? '').trim()) || AI_CHAT_CONTEXT_ACTIONS.includes(action)
}

/**
 * 兼容旧 Ask / Agent 生产路由；新回答方式的 routeAiIntent 接线由宿主负责。
 * `/` 命令仍有最高优先级。专项动作在正文为空时可借用宿主当前上下文。
 */
export function routeChatSubmit(
  raw: string,
  answerMode: AiAnswerMode | 'ask',
  action: AiChatAction = 'general'
): { kind: 'ask' | 'agent' | 'noop'; text: string } {
  const text = (raw ?? '').trim()
  const normalizedMode = normalizeAnswerMode(answerMode)
  if (!text) {
    return canSubmitChatPrompt('', action)
      ? { kind: normalizedMode === 'agent' ? 'agent' : 'ask', text: '' }
      : { kind: 'noop', text: '' }
  }

  if (text.startsWith('/')) {
    const [command, ...rest] = text.split(/\s+/)
    if (command.toLowerCase() === '/agent') {
      const body = rest.join(' ').trim()
      return body ? { kind: 'agent', text: body } : { kind: 'noop', text: '' }
    }
    return { kind: 'ask', text }
  }

  return normalizedMode === 'agent' ? { kind: 'agent', text } : { kind: 'ask', text }
}

/* ===== 消息区滚动 ===== */

export const MESSAGE_SCROLL_RESUME_THRESHOLD_PX = 16
export const MESSAGE_SCROLL_BUTTON_SHOW_THRESHOLD_PX = 120
export const MESSAGE_SCROLL_BUTTON_HIDE_THRESHOLD_PX = 48

export interface ScrollMetrics {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}

export function bottomDistance(el: ScrollMetrics): number {
  return Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight)
}

export function isAtBottom(el: ScrollMetrics): boolean {
  return bottomDistance(el) <= MESSAGE_SCROLL_RESUME_THRESHOLD_PX
}

export function canScroll(el: ScrollMetrics): boolean {
  return el.scrollHeight > el.clientHeight + MESSAGE_SCROLL_RESUME_THRESHOLD_PX
}

/**
 * 回到底部按钮的显隐。show/hide 用两个不同阈值（120 / 48）是为了做迟滞，
 * 否则在临界距离附近流式输出会让按钮疯狂闪烁。
 */
export function shouldShowScrollButton(el: ScrollMetrics, currentlyVisible: boolean): boolean {
  if (!canScroll(el)) return false
  const distance = bottomDistance(el)
  return distance > (currentlyVisible ? MESSAGE_SCROLL_BUTTON_HIDE_THRESHOLD_PX : MESSAGE_SCROLL_BUTTON_SHOW_THRESHOLD_PX)
}

/**
 * 用户向上滚 → 暂停自动跟随；重新贴底 → 恢复。
 * 流式输出时如果不做这件事，用户往上翻历史会被下一个 token 拽回底部。
 */
export function nextAutoScrollState(
  el: ScrollMetrics,
  prev: { paused: boolean; buttonVisible: boolean; lastScrollTop: number }
): { paused: boolean; buttonVisible: boolean; lastScrollTop: number } {
  // 只有「明显向上滚」才算用户干预，2px 容差避开亚像素抖动
  const scrolledUp = el.scrollTop < prev.lastScrollTop - 2
  let paused = prev.paused || scrolledUp
  if (isAtBottom(el)) paused = false
  const buttonVisible = paused ? shouldShowScrollButton(el, prev.buttonVisible) : false
  return { paused, buttonVisible, lastScrollTop: el.scrollTop }
}

/* ===== 输入框高度 ===== */

export const AI_TEXTAREA_MIN_HEIGHT_PX = 64
export const AI_TEXTAREA_MAX_PANEL_RATIO = 0.5
export const AI_TEXTAREA_HEIGHT_STORAGE_KEY = 'magic.ai.textarea.height'

/** 输入框最多吃掉面板一半高度，再减去输入区自身的边框/工具条占位 */
export function maxTextareaHeight(panelHeight: number, chromeHeight: number): number {
  if (!panelHeight || panelHeight <= 0) return AI_TEXTAREA_MIN_HEIGHT_PX * 3
  return Math.max(AI_TEXTAREA_MIN_HEIGHT_PX, Math.floor(panelHeight * AI_TEXTAREA_MAX_PANEL_RATIO - chromeHeight))
}

export function clampTextareaHeight(height: number, panelHeight: number, chromeHeight: number): number {
  const max = maxTextareaHeight(panelHeight, chromeHeight)
  const value = Number.isFinite(height) ? Math.round(height) : AI_TEXTAREA_MIN_HEIGHT_PX
  return Math.max(AI_TEXTAREA_MIN_HEIGHT_PX, Math.min(max, value))
}

/* ===== 动作 → 意图路由 ===== */

/**
 * 非 general 动作送入意图路由的「代表性 prompt」。
 *
 * 关键语义：用户选了具体动作后，路由依据是**动作**而不是用户措辞——
 * 否则「解释一下这条 SQL 为什么慢」会被当成 diagnosis，而用户明确点的是「解释 SQL」。
 * 这些字符串必须能被 aiIntentRouter 稳定判成目标 intent，改动前先跑 ai-action-route.spec.ts。
 */
export const AI_ACTION_ROUTE_PROMPT: Partial<Record<AiChatAction, string>> = {
  generate: '生成 SQL',
  explain: '解释 SQL',
  optimize: '优化 SQL',
  fix: 'SQL 报错并修复',
  convert: '转换 SQL 方言',
  sampleData: '生成样例数据 SQL',
  query: '统计并查询订单数据',
  exploreSchema: '查看表结构详情',
  executeAndExplain: '分析 SQL 执行结果',
  generateNoExec: '生成 SQL'
}

/**
 * 计算送入 routeAiIntent 的 (prompt, answerMode)。
 *
 * `generateNoExec`（生成但不执行）强制降级为 draft：即使用户处在 agent 模式，
 * 这个动作也必须只产出 SQL、不得执行——这是该动作的全部意义。
 */
export function resolveActionRouteInput(
  prompt: string,
  answerMode: AiAnswerMode,
  action: AiChatAction
): { prompt: string; answerMode: AiAnswerMode } {
  return {
    prompt: action === 'general' ? prompt : AI_ACTION_ROUTE_PROMPT[action] || prompt,
    answerMode: action === 'generateNoExec' ? 'draft' : answerMode
  }
}
