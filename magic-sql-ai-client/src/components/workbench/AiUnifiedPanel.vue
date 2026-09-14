<template>
  <div class="ai-shell" :class="{ collapsed: collapsed }">
    <div v-show="!collapsed" class="pane-resizer pane-resizer-ai" @mousedown="$emit('resize', $event)" />

    <aside
      v-show="!collapsed"
      class="right-panel-unified"
      :style="{ width: `${width}px` }"
    >
      <!-- 顶部工具栏 -->
      <div class="ai-unified-header">
        <div class="ai-header-title">
          <el-icon :size="16"><ChatDotRound /></el-icon>
          <span>AI 助手</span>
        </div>
        <div class="ai-header-actions">
          <el-tooltip :content="generating ? 'AI 运行中不可新建会话' : '新建会话'" placement="bottom">
            <button type="button" class="ai-header-btn is-primary" :disabled="generating" @click="handleNewSession">
              <el-icon :size="14"><Plus /></el-icon>
            </button>
          </el-tooltip>
          <el-popover
            v-model:visible="sessionPopoverVisible"
            trigger="click"
            placement="bottom-end"
            :width="280"
            popper-class="ai-session-popover"
          >
            <template #reference>
              <button type="button" class="ai-header-btn" :disabled="generating" :title="generating ? 'AI 运行中不可切换会话' : '历史会话'">
                <el-icon :size="14"><Clock /></el-icon>
              </button>
            </template>
            <div class="session-popover-panel">
              <AiSessionList
                :sessions="sessions"
                :current-session-id="currentSessionId"
                @load-session="handleLoadSession"
                @delete-session="handleDeleteSession"
              />
            </div>
          </el-popover>
          <button
            type="button"
            class="ai-header-btn"
            :title="contextPanelCollapsed ? '展开上下文' : '收起上下文'"
            @click="$emit('update:contextPanelCollapsed', !contextPanelCollapsed)"
          >
            <el-icon :size="14"><component :is="contextPanelCollapsed ? Expand : Fold" /></el-icon>
          </button>
          <el-popover
            trigger="click"
            placement="bottom-end"
            :width="168"
            popper-class="ai-more-popover"
          >
            <template #reference>
              <button type="button" class="ai-header-btn" title="更多">
                <el-icon :size="14"><MoreFilled /></el-icon>
              </button>
            </template>
            <div class="ai-more-panel">
              <button type="button" class="ai-more-item" @click="openMetrics">
                <el-icon><TrendCharts /></el-icon>
                <span>查看使用统计</span>
              </button>
              <button type="button" class="ai-more-item" @click="$emit('export-session')">
                <el-icon><Download /></el-icon>
                <span>导出会话</span>
              </button>
            </div>
          </el-popover>
          <button type="button" class="ai-header-btn" title="收起 AI 助手" @click="$emit('close')">
            <el-icon :size="14"><Close /></el-icon>
          </button>
        </div>
      </div>

      <!-- 主体内容区 -->
      <div class="ai-unified-body">
        <AiChatMain
          :messages="messages"
          :context-summary="contextSummary"
          :prompt="prompt"
          :generating="generating"
          :show-usage="showUsage"
          :current-session-id="currentSessionId"
          @update:prompt="$emit('update:prompt', $event)"
          @send="forwardSubmit"
          @response-action="forwardResponseAction"
          @stop="$emit('stop')"
          @close="$emit('close')"
          @copy-sql="$emit('copy-sql', $event)"
          @insert-sql="$emit('insert-sql', $event)"
          @replace-sql="$emit('replace-sql', $event)"
          @open-in-new-tab="$emit('open-in-new-tab', $event)"
          @quick-action="$emit('quick-action', $event)"
        >
          <!-- Agent run 状态条：仅在有活动/已结束的 run 时出现，idle 不占位 -->
          <template v-if="agentStatus && agentStatus !== 'idle'" #run-status>
            <AiRunStatusBar
              :status="agentStatus"
              :turn="agentTurn"
              :max-turns="agentMaxTurns"
              :stats="agentStats"
              :error-text="agentError"
              @cancel="$emit('cancel-run')"
            />
          </template>

          <template #input-context>
            <AiContextPanel
              :collapsed="contextPanelCollapsed"
              :connection="connection"
              :database="database"
              :current-sql="currentSql"
              :result-summary="resultSummary"
              @update:collapsed="$emit('update:contextPanelCollapsed', $event)"
              @import-sql="$emit('import-sql')"
              @import-result="$emit('import-result')"
            />
          </template>
        </AiChatMain>
      </div>
    </aside>

    <!-- 纵向 Dock（可拖动、位置记忆、闲置淡化） -->
    <div
      class="ai-floating-dock"
      :class="{ dimmed: dimmed && !dragging, dragging }"
      :style="dockStyle"
      title="工作台入口（可拖动）"
      @pointerdown="onDockPointerDown"
      @pointerenter="wake"
    >
      <button
        type="button"
        class="ai-dock-button ai-dock-button-ai"
        :class="{ active: !collapsed }"
        data-testid="ai-dock-button"
        title="AI 入口"
        @click.stop="onDockClick"
      >
        <el-icon :size="19"><ChatDotRound /></el-icon>
        <span>AI</span>
      </button>
      <button
        type="button"
        class="ai-dock-button ai-dock-button-sql"
        :class="{ active: sqlFilesActive }"
        data-testid="sql-files-dock-button"
        title="SQL 文件"
        @click.stop="onSqlFilesClick"
      >
        <el-icon :size="19"><Document /></el-icon>
        <span>SQL</span>
      </button>
    </div>

    <!-- 悬浮球点击后的居中入口弹窗：AI SQL 助手 / AI 问数 -->
    <teleport to="body">
      <div
        v-if="dockMenuVisible"
        class="ai-dock-modal-mask"
        data-testid="ai-dock-menu"
        @click.self="closeDockMenu"
      >
        <div class="ai-dock-modal" role="dialog" aria-label="AI 入口">
          <button type="button" class="ai-dock-entry" @click="openSqlAssistant">
            <el-icon :size="30"><ChatDotRound /></el-icon>
            <span class="ai-dock-entry-title">AI SQL 助手</span>
            <span class="ai-dock-entry-desc">结合当前连接与编辑器内容，生成、解释、优化 SQL</span>
          </button>
          <button type="button" class="ai-dock-entry" @click="openAskData">
            <el-icon :size="30"><DataAnalysis /></el-icon>
            <span class="ai-dock-entry-title">AI 问数</span>
            <span class="ai-dock-entry-desc">用自然语言直接提问，自动查数并给出结果与图表</span>
          </button>
        </div>
      </div>
    </teleport>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { ChatDotRound, Close, DataAnalysis, Document, Fold, Expand, Clock, Download, MoreFilled, Plus, TrendCharts } from '@element-plus/icons-vue'
import AiSessionList from './AiSessionList.vue'
import AiChatMain from './AiChatMain.vue'
import AiContextPanel from './AiContextPanel.vue'
import AiRunStatusBar from './AiRunStatusBar.vue'
import type { AiSession, ChatMessage } from '@/composables/useAiSession'
import type { AiAgentRunStats, AiAgentRunStatus } from '@/lib/ai/aiAgentTypes'
import { AI_CHAT_MODES, type AiChatAction, type AiChatSubmitIntent } from '@/lib/ai/aiChatComposer'
import type { AiObjectListItem } from '@/lib/ai/aiResponse'

type AiResponseUiActionId =
  | 'copy-sql'
  | 'insert-sql'
  | 'append-sql'
  | 'replace-sql'
  | 'open-sql-tab'
  | 'execute-sql'
  | 'confirm-write'
  | 'cancel-write'
  | 'open-object'
  | 'retry'
  | 'submit-clarification'
  | 'refresh-objects'
  | 'open-object-structure'
  | 'generate-select'
  | 'copy-qualified-name'
  | 'review-sql'

interface AiWorkbenchResponseAction {
  id: AiResponseUiActionId
  messageIndex: number
  runId?: string
  blockId?: string
  targetBlockId?: string
  value?: string
  sql?: string
  item?: AiObjectListItem
  qualifiedName?: string
}

const props = defineProps<{
  collapsed: boolean
  width: number
  sessions: AiSession[]
  currentSessionId: string | null
  messages: ChatMessage[]
  contextSummary: { primary: string; secondary: string }
  prompt: string
  generating: boolean
  showUsage?: boolean
  sqlFilesActive?: boolean
  contextPanelCollapsed: boolean
  connection?: { name: string; dbType: string }
  database?: string
  currentSql?: string
  resultSummary?: { rows: number; cols: number; columns: string[] }
  /* --- Agent Runtime（阶段 D），全部可选：不传就完全退回原有行为 --- */
  agentStatus?: AiAgentRunStatus
  agentTurn?: number
  agentMaxTurns?: number
  agentStats?: AiAgentRunStats
  agentError?: string
}>()

const emit = defineEmits<{
  'resize': [event: MouseEvent]
  'toggle': []
  'toggle-sql-files': []
  'close': []
  'new-session': []
  'load-session': [id: string]
  'delete-session': [id: string]
  'update:prompt': [value: string]
  // 输入区只向宿主发送正式的 answerMode + action 载荷。
  'send': [intent: AiChatSubmitIntent]
  'response-action': [action: AiWorkbenchResponseAction]
  'stop': []
  'copy-sql': [sql: string]
  'insert-sql': [sql: string]
  'replace-sql': [sql: string]
  'open-in-new-tab': [sql: string]
  'export-session': []
  'quick-action': [action: 'generate' | 'explain' | 'optimize' | 'data']
  'update:contextPanelCollapsed': [value: boolean]
  'import-sql': []
  'import-result': []
  'cancel-run': []
}>()

const SUBMIT_ACTIONS: readonly AiChatAction[] = [
  'general', 'generate', 'explain', 'optimize', 'fix', 'convert', 'sampleData',
  'query', 'exploreSchema', 'executeAndExplain', 'generateNoExec'
]
const RESPONSE_ACTIONS: ReadonlySet<AiResponseUiActionId> = new Set([
  'copy-sql', 'insert-sql', 'append-sql', 'replace-sql', 'open-sql-tab', 'execute-sql',
  'confirm-write', 'cancel-write', 'open-object', 'retry', 'submit-clarification',
  'refresh-objects', 'open-object-structure', 'generate-select', 'copy-qualified-name', 'review-sql'
])

function forwardSubmit(intent: AiChatSubmitIntent) {
  if (!intent || !('answerMode' in intent) || !intent.answerMode) return
  if (!AI_CHAT_MODES.includes(intent.answerMode) || !SUBMIT_ACTIONS.includes(intent.action)) return
  emit('send', { answerMode: intent.answerMode, action: intent.action })
}

function forwardResponseAction(action: AiWorkbenchResponseAction) {
  if (!action || !RESPONSE_ACTIONS.has(action.id) || !Number.isInteger(action.messageIndex)) return
  const item = action.item
  emit('response-action', {
    id: action.id,
    messageIndex: action.messageIndex,
    ...(typeof action.runId === 'string' ? { runId: action.runId } : {}),
    ...(typeof action.blockId === 'string' ? { blockId: action.blockId } : {}),
    ...(typeof action.targetBlockId === 'string' ? { targetBlockId: action.targetBlockId } : {}),
    ...(typeof action.value === 'string' ? { value: action.value } : {}),
    ...(typeof action.sql === 'string' ? { sql: action.sql } : {}),
    ...(typeof action.qualifiedName === 'string' ? { qualifiedName: action.qualifiedName } : {}),
    ...(item && typeof item.name === 'string' && typeof item.objectType === 'string'
      ? { item: {
          name: item.name,
          objectType: item.objectType,
          ...(item.database ? { database: item.database } : {}),
          ...(item.schema ? { schema: item.schema } : {}),
          ...(item.description ? { description: item.description } : {}),
          ...(item.status ? { status: item.status } : {})
        } }
      : {})
  })
}

const router = useRouter()
const sessionPopoverVisible = ref(false)

// ---- 悬浮 Dock：可拖动 + 位置记忆 + 闲置淡化 ----
const DOCK_WIDTH = 52
const DOCK_HEIGHT = 108
const STORAGE_KEY = 'ai-floating-dock-pos'
const IDLE_MS = 2000
const DRAG_THRESHOLD = 4

const dockPos = ref<{ x: number; y: number } | null>(loadDockPos())
const dragging = ref(false)
const dimmed = ref(false)
let dragStart: { mouseX: number; mouseY: number; x: number; y: number } | null = null
let movedDist = 0
let idleTimer: number | null = null

function loadDockPos(): { x: number; y: number } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const p = JSON.parse(raw)
    if (typeof p.x === 'number' && typeof p.y === 'number') {
      // 屏幕分辨率变化时，避免记忆位置跑到可视区域外
      return clampDockPos(p.x, p.y)
    }
  } catch { /* ignore */ }
  return null
}

function saveDockPos(p: { x: number; y: number }) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(p)) } catch { /* ignore */ }
}

function clampDockPos(x: number, y: number) {
  const maxX = window.innerWidth - DOCK_WIDTH
  const maxY = window.innerHeight - DOCK_HEIGHT
  return {
    x: Math.max(0, Math.min(x, maxX)),
    y: Math.max(0, Math.min(y, maxY)),
  }
}

// 无保存位置时返回空对象，沿用 CSS 默认的 right/bottom 定位
const dockStyle = computed(() => {
  if (dockPos.value) {
    return { left: `${dockPos.value.x}px`, top: `${dockPos.value.y}px`, right: 'auto', bottom: 'auto' }
  }
  // 面板展开时默认位置（视口右下）正好压进面板内部：发送按钮被 dock 遮挡点不动
  // （2026-09-10 e2e 实测 elementFromPoint 命中 ai-dock-button-sql）。展开时把 dock
  // 移到面板左缘外侧；用户拖过位置（dockPos）则尊重用户选择。
  if (!props.collapsed) {
    return { right: `calc(${props.width}px + 24px)` }
  }
  return {}
})

function wake() {
  dimmed.value = false
  if (idleTimer) window.clearTimeout(idleTimer)
  idleTimer = window.setTimeout(() => { dimmed.value = true }, IDLE_MS)
}

function onDockPointerDown(e: PointerEvent) {
  if (e.button !== 0) return
  closeDockMenu()
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  dragStart = { mouseX: e.clientX, mouseY: e.clientY, x: rect.left, y: rect.top }
  movedDist = 0
  dragging.value = false
  wake()
  window.addEventListener('pointermove', onDockPointerMove)
  window.addEventListener('pointerup', onDockPointerUp)
}

function onDockPointerMove(e: PointerEvent) {
  if (!dragStart) return
  const dx = e.clientX - dragStart.mouseX
  const dy = e.clientY - dragStart.mouseY
  movedDist = Math.max(movedDist, Math.hypot(dx, dy))
  if (movedDist > DRAG_THRESHOLD) dragging.value = true
  dockPos.value = clampDockPos(dragStart.x + dx, dragStart.y + dy)
}

function onDockPointerUp() {
  if (dragging.value && dockPos.value) saveDockPos(dockPos.value)
  dragStart = null
  // 保留 dragging 一小段时间，防止 mouseup 触发 click 误判为点击
  window.removeEventListener('pointermove', onDockPointerMove)
  window.removeEventListener('pointerup', onDockPointerUp)
  setTimeout(() => { dragging.value = false }, 0)
}

function onDockClick() {
  // 拖动产生的位移不触发弹窗
  if (movedDist > DRAG_THRESHOLD) return
  if (!props.collapsed) {
    closeDockMenu()
    emit('toggle')
    return
  }
  dockMenuVisible.value = true
}

function onSqlFilesClick() {
  if (movedDist > DRAG_THRESHOLD) return
  closeDockMenu()
  emit('toggle-sql-files')
}

// ---- 悬浮 Dock 入口弹窗：AI SQL 助手 / AI 问数 ----
const dockMenuVisible = ref(false)

function closeDockMenu() {
  dockMenuVisible.value = false
}

// 面板经其他途径（编辑器右键命令等）展开时，关闭仍悬停的入口弹窗
watch(() => props.collapsed, v => { if (!v) closeDockMenu() })
watch(() => props.generating, value => { if (value) sessionPopoverVisible.value = false })

function openSqlAssistant() {
  closeDockMenu()
  emit('toggle')
}

function openAskData() {
  closeDockMenu()
  router.push('/ask-data')
}

function onGlobalPointerDown(e: PointerEvent) {
  if (!dockMenuVisible.value) return
  const target = e.target as HTMLElement | null
  if (target?.closest('.ai-dock-modal-mask') || target?.closest('.ai-floating-dock')) return
  closeDockMenu()
}

function onDockMenuKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') closeDockMenu()
}

onMounted(() => {
  wake()
  window.addEventListener('pointermove', wake, { passive: true })
  window.addEventListener('pointerdown', onGlobalPointerDown, true)
  window.addEventListener('keydown', onDockMenuKeydown)
})

onBeforeUnmount(() => {
  if (idleTimer) window.clearTimeout(idleTimer)
  window.removeEventListener('pointermove', wake)
  window.removeEventListener('pointerdown', onGlobalPointerDown, true)
  window.removeEventListener('keydown', onDockMenuKeydown)
  window.removeEventListener('pointermove', onDockPointerMove)
  window.removeEventListener('pointerup', onDockPointerUp)
})

function handleNewSession() {
  if (props.generating) return
  emit('new-session')
  sessionPopoverVisible.value = false
}

function handleLoadSession(id: string) {
  if (props.generating) return
  emit('load-session', id)
  sessionPopoverVisible.value = false
}

function handleDeleteSession(id: string) {
  if (props.generating) return
  emit('delete-session', id)
}

function openMetrics() {
  router.push('/ai-metrics')
}
</script>

<style scoped>
.ai-shell {
  position: relative;
  max-width: calc(100vw - 24px);
  min-height: 0;
}

.ai-shell.collapsed {
  width: auto;
  height: auto;
  max-width: none;
}

.pane-resizer-ai {
  position: absolute;
  left: -4px;
  top: 0;
  bottom: 0;
  width: 8px;
  cursor: ew-resize;
  z-index: 10;
}

.right-panel-unified {
  display: flex;
  flex-direction: column;
  background: var(--bg-panel, #ffffff);
  box-sizing: border-box;
  height: 100%;
  max-height: 100%;
  max-width: calc(100vw - 24px);
  min-height: 0;
  overflow: hidden;
  pointer-events: auto;
  border: 0;
  border-left: 1px solid var(--border-color, #e5e7eb);
  border-radius: 0;
  box-shadow: none;
}

/* 顶部统一标题栏 */
.ai-unified-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-color, #e5e7eb);
  background: var(--bg-elevated, #f9fafb);
  flex-shrink: 0;
}

.ai-header-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary, #111827);
}

.ai-header-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.ai-header-btn {
  width: 26px;
  height: 26px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted, #6b7280);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s ease;
}

.ai-header-btn:hover {
  border-color: var(--border-color, #e5e7eb);
  background: var(--bg-hover, #f3f4f6);
  color: var(--text-primary, #111827);
}

.ai-header-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ai-header-btn:disabled:hover {
  border-color: transparent;
  background: transparent;
  color: var(--text-muted, #6b7280);
}

.ai-header-btn.is-primary {
  border-color: color-mix(in srgb, var(--accent, #3b82f6) 42%, transparent);
  background: color-mix(in srgb, var(--accent, #3b82f6) 12%, var(--bg-elevated, #f9fafb));
  color: var(--accent-strong, #2563eb);
}

.ai-header-btn.is-primary:hover {
  background: var(--accent, #3b82f6);
  color: #fff;
}

.ai-more-panel {
  display: grid;
  gap: 4px;
}

.ai-more-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 7px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary, #374151);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.ai-more-item:hover {
  background: var(--bg-hover, #f3f4f6);
  color: var(--text-primary, #111827);
}

/* 主体内容区 - 使用 flex 布局 */
.ai-unified-body {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  background: var(--bg-panel, #ffffff);
}

.ai-unified-body > * {
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.ai-floating-dock {
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 100;
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 52px;
  height: 108px;
  box-sizing: border-box;
  padding: 3px;
  border: 1px solid color-mix(in srgb, var(--accent, #3b82f6) 30%, var(--border-color, #e5e7eb));
  border-radius: 14px;
  background: color-mix(in srgb, var(--bg-panel, #fff) 94%, transparent);
  box-shadow: 0 14px 32px rgba(15, 23, 42, 0.22);
  cursor: grab;
  pointer-events: auto;
  touch-action: none;
  user-select: none;
  transition:
    transform 0.16s ease,
    box-shadow 0.16s ease,
    filter 0.16s ease,
    opacity 0.25s ease;
}

.ai-floating-dock.dimmed {
  opacity: 0.32;
}

.ai-floating-dock.dragging {
  transition: none;
  cursor: grabbing;
}

.ai-floating-dock:hover {
  opacity: 1;
  transform: translateY(-2px);
  filter: saturate(1.08);
  box-shadow:
    0 18px 38px rgba(15, 23, 42, 0.26),
    0 0 0 4px color-mix(in srgb, var(--accent, #3b82f6) 12%, transparent);
}

.ai-floating-dock.dragging,
.ai-floating-dock.dragging:hover {
  transform: none;
  filter: none;
}

.ai-dock-button {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 0;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--text-muted, #6b7280);
  cursor: pointer;
}

.ai-dock-button:hover {
  border-color: var(--border-color, #e5e7eb);
  background: var(--bg-hover, #f3f4f6);
  color: var(--text-primary, #111827);
}

.ai-dock-button.active {
  border-color: color-mix(in srgb, var(--accent, #3b82f6) 52%, transparent);
  background: linear-gradient(135deg, var(--accent, #3b82f6), var(--accent-strong, #2563eb));
  color: #fff;
  box-shadow: 0 4px 12px color-mix(in srgb, var(--accent, #3b82f6) 28%, transparent);
}

.ai-dock-button span {
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
}

/* 悬浮 Dock 入口弹窗（teleport 到 body，遮罩 + 居中卡片） */
.ai-dock-modal-mask {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(15, 23, 42, 0.38);
  backdrop-filter: blur(2px);
  z-index: 3000;
}

.ai-dock-modal {
  display: flex;
  gap: 16px;
  padding: 24px;
  background: var(--bg-panel, #ffffff);
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 14px;
  box-shadow: 0 24px 64px rgba(15, 23, 42, 0.28);
}

.ai-dock-entry {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: 200px;
  padding: 22px 16px 18px;
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 12px;
  background: var(--bg-elevated, #f9fafb);
  color: var(--accent-strong, #2563eb);
  cursor: pointer;
  text-align: center;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease;
}

.ai-dock-entry:hover {
  border-color: color-mix(in srgb, var(--accent, #3b82f6) 55%, transparent);
  box-shadow: 0 8px 24px color-mix(in srgb, var(--accent, #3b82f6) 18%, transparent);
  transform: translateY(-2px);
}

.ai-dock-entry-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary, #111827);
}

.ai-dock-entry-desc {
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-muted, #6b7280);
}

.session-popover-panel {
  height: 360px;
  min-height: 0;
  overflow: hidden;
}
</style>
