<template>
  <div class="ai-composer">
    <div ref="cardEl" class="ai-composer-card">
      <!-- 顶边可拖动改高度：拖条就在卡片顶部，不额外占一行 -->
      <div class="ai-composer-grip" title="拖动调整输入框高度" @mousedown="onGripDown" />

      <textarea
        ref="textareaEl"
        class="ai-composer-input"
        :style="{ height: `${height}px` }"
        :value="prompt"
        :placeholder="activeActionMeta.placeholder"
        @input="onInput"
        @keydown="onKeydown"
      />

      <div class="ai-composer-footer">
        <el-popover
          v-model:visible="modeMenuOpen"
          trigger="click"
          placement="top-start"
          :width="224"
          popper-class="ai-mode-popover"
        >
          <template #reference>
            <button type="button" class="ai-composer-chip" :aria-label="modeActionLabel">
              <el-icon :size="12"><component :is="answerModeIcon(answerMode)" /></el-icon>
              <span>{{ modeActionLabel }}</span>
              <el-icon :size="11" class="ai-composer-chip-caret"><ArrowDown /></el-icon>
            </button>
          </template>
          <div class="ai-mode-panel" @click.stop>
            <div class="ai-mode-options">
              <button
                v-for="m in AI_CHAT_PRIMARY_MODES"
                :key="m"
                type="button"
                class="ai-mode-option"
                :class="{ active: m === answerMode }"
                @click="pickAnswerMode(m)"
              >
                <el-icon :size="13"><component :is="answerModeIcon(m)" /></el-icon>
                <span>{{ AI_CHAT_MODE_META[m].label }}</span>
                <span
                  v-if="AI_CHAT_MODE_META[m].badge"
                  class="ai-mode-badge"
                  :class="AI_CHAT_MODE_META[m].badgeType"
                >
                  {{ AI_CHAT_MODE_META[m].badge }}
                </span>
                <el-icon v-if="m === answerMode" :size="13" class="ai-mode-check"><Check /></el-icon>
              </button>
            </div>
            <div class="ai-mode-divider" />
            <button
              type="button"
              class="ai-mode-option is-advanced"
              :class="{ active: answerMode === 'agent' }"
              @click="pickAnswerMode('agent')"
            >
              <el-icon :size="13"><Cpu /></el-icon>
              <span>{{ AI_CHAT_MODE_META.agent.label }}</span>
              <span
                v-if="AI_CHAT_MODE_META.agent.badge"
                class="ai-mode-badge"
                :class="AI_CHAT_MODE_META.agent.badgeType"
              >
                {{ AI_CHAT_MODE_META.agent.badge }}
              </span>
              <el-icon v-if="answerMode === 'agent'" :size="13" class="ai-mode-check"><Check /></el-icon>
            </button>
            <!-- 执行提示说明 -->
            <div v-if="AI_CHAT_MODE_META[answerMode].executionHint" class="ai-execution-hint">
              {{ AI_CHAT_MODE_META[answerMode].executionHint }}
            </div>
            <div class="ai-mode-divider" />
            <div class="ai-action-list">
              <button
                v-for="action in modeActions"
                :key="action"
                type="button"
                class="ai-action-item"
                :class="{ active: action === activeAction }"
                @click="pickAction(action)"
              >
                <el-icon :size="14" class="ai-action-icon"><component :is="actionIcon(action)" /></el-icon>
                <span>{{ AI_CHAT_ACTION_META[action].label }}</span>
                <el-icon v-if="action === activeAction" :size="13" class="ai-action-check"><Check /></el-icon>
              </button>
            </div>
          </div>
        </el-popover>

        <span class="ai-composer-spacer" />

        <span class="ai-composer-tip">Enter 发送 · Shift+Enter 换行</span>

        <button
          v-if="generating"
          type="button"
          class="ai-composer-send is-stop"
          title="停止生成"
          @click="$emit('stop')"
        >
          <el-icon :size="13"><VideoPause /></el-icon>
        </button>
        <button
          v-else
          type="button"
          class="ai-composer-send"
          :disabled="!canSubmit"
          title="发送（Enter）"
          @click="submit"
        >
          <el-icon :size="15"><Top /></el-icon>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, type Component } from 'vue'
import {
  ArrowDown, ChatLineRound, Check, Cpu, DataAnalysis, MagicStick, Operation,
  QuestionFilled, Search, Switch, Top, Tools, VideoPause, View, WarningFilled
} from '@element-plus/icons-vue'
import {
  AI_CHAT_ACTIONS,
  AI_CHAT_ACTION_META,
  AI_CHAT_MODE_META,
  AI_CHAT_PRIMARY_MODES,
  AI_TEXTAREA_HEIGHT_STORAGE_KEY,
  AI_TEXTAREA_MIN_HEIGHT_PX,
  canSubmitChatPrompt,
  clampTextareaHeight,
  defaultChatAction,
  normalizeAnswerMode,
  normalizeChatAction,
  type AiAnswerMode,
  type AiChatAction,
  type AiChatMode,
  type AiChatSubmitIntent
} from '@/lib/ai/aiChatComposer'

const props = defineProps<{
  prompt: string
  answerMode?: AiAnswerMode
  /** @deprecated 仅供旧 AiChatMain 接线迁移，统一归一化后再渲染。 */
  mode?: AiChatMode
  generating: boolean
}>()

const emit = defineEmits<{
  'update:prompt': [value: string]
  'update:answerMode': [value: AiAnswerMode]
  /** @deprecated 仅供旧 AiChatMain 接线迁移。 */
  'update:mode': [value: AiAnswerMode]
  'send': [intent: AiChatSubmitIntent]
  'stop': []
}>()

const cardEl = ref<HTMLElement>()
const textareaEl = ref<HTMLTextAreaElement>()
const modeMenuOpen = ref(false)
const height = ref(AI_TEXTAREA_MIN_HEIGHT_PX)
const answerMode = computed(() => normalizeAnswerMode(props.answerMode ?? props.mode))
const selectedActions = ref<Record<AiAnswerMode, AiChatAction>>({
  auto: defaultChatAction('auto'),
  query: defaultChatAction('query'),
  draft: defaultChatAction('draft'),
  agent: defaultChatAction('agent')
})

const activeAction = computed(() => normalizeChatAction(
  selectedActions.value[answerMode.value],
  answerMode.value
))
const activeActionMeta = computed(() => AI_CHAT_ACTION_META[activeAction.value])
const modeActions = computed(() => AI_CHAT_ACTIONS[answerMode.value])
const modeActionLabel = computed(() => `${AI_CHAT_MODE_META[answerMode.value].label} · ${activeActionMeta.value.label}`)
const canSubmit = computed(() => canSubmitChatPrompt(props.prompt, activeAction.value))

const ACTION_ICONS: Record<AiChatActionMetaIcon, Component> = {
  chat: ChatLineRound,
  magic: MagicStick,
  help: QuestionFilled,
  bolt: WarningFilled,
  tools: Tools,
  switch: Switch,
  sample: DataAnalysis,
  search: Search,
  table: View,
  play: Operation
}
type AiChatActionMetaIcon = (typeof AI_CHAT_ACTION_META)[AiChatAction]['icon']

function actionIcon(action: AiChatAction): Component {
  return ACTION_ICONS[AI_CHAT_ACTION_META[action].icon]
}

function answerModeIcon(answerMode: AiAnswerMode): Component {
  if (answerMode === 'query') return Search
  if (answerMode === 'draft') return ChatLineRound
  if (answerMode === 'agent') return Cpu
  return MagicStick
}

// 输入区自身的边框 + 底部工具条占位，夹取最大高度时要扣掉
const CHROME_HEIGHT_PX = 56

function panelHeight(): number {
  // 取整个 AI 面板的高度而不是卡片高度：卡片高度本身受输入框影响，会自激
  const panel = cardEl.value?.closest('.ai-chat-main') as HTMLElement | null
  return panel?.clientHeight ?? 0
}

function applyHeight(next: number) {
  height.value = clampTextareaHeight(next, panelHeight(), CHROME_HEIGHT_PX)
}

let resizeStartY = 0
let resizeStartHeight = 0

function onGripDown(e: MouseEvent) {
  e.preventDefault()
  resizeStartY = e.clientY
  resizeStartHeight = height.value
  window.addEventListener('mousemove', onGripMove)
  window.addEventListener('mouseup', onGripUp)
}

function onGripMove(e: MouseEvent) {
  // 往上拖是变高，所以是 startY - clientY
  applyHeight(resizeStartHeight + (resizeStartY - e.clientY))
}

function onGripUp() {
  window.removeEventListener('mousemove', onGripMove)
  window.removeEventListener('mouseup', onGripUp)
  try {
    localStorage.setItem(AI_TEXTAREA_HEIGHT_STORAGE_KEY, String(height.value))
  } catch {
    // 隐私模式下 localStorage 可能不可写，高度记不住不影响使用
  }
}

function onInput(e: Event) {
  emit('update:prompt', (e.target as HTMLTextAreaElement).value)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
    // 中文输入法候选框里的 Enter 是在选词，不能当发送
    if (e.isComposing) return
    e.preventDefault()
    submit()
    return
  }
  if (e.key === 'Escape' && props.generating) {
    e.preventDefault()
    emit('stop')
  }
}

function pickAnswerMode(next: AiAnswerMode) {
  selectedActions.value[next] = defaultChatAction(next)
  if (next === answerMode.value) return
  emit('update:answerMode', next)
  emit('update:mode', next)
}

function pickAction(action: AiChatAction) {
  selectedActions.value[answerMode.value] = normalizeChatAction(action, answerMode.value)
  modeMenuOpen.value = false
  textareaEl.value?.focus()
}

function submit() {
  // 生成中按钮已换成停止，但 Enter 仍会走到这里，必须挡住避免重复发起
  if (props.generating || !canSubmit.value) return
  emit('send', { answerMode: answerMode.value, action: activeAction.value })
}

function focus() {
  textareaEl.value?.focus()
}

onMounted(() => {
  let saved = 0
  try {
    saved = Number(localStorage.getItem(AI_TEXTAREA_HEIGHT_STORAGE_KEY) || 0)
  } catch {
    saved = 0
  }
  applyHeight(saved || AI_TEXTAREA_MIN_HEIGHT_PX)
})

onBeforeUnmount(() => {
  window.removeEventListener('mousemove', onGripMove)
  window.removeEventListener('mouseup', onGripUp)
})

defineExpose({ focus })
</script>

<style scoped>
.ai-composer {
  padding: 8px;
  flex-shrink: 0;
}

.ai-composer-card {
  position: relative;
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 8px;
  background: var(--bg-panel, #ffffff);
  overflow: hidden;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.ai-composer-card:focus-within {
  border-color: var(--accent, #3b82f6);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent, #3b82f6) 14%, transparent);
}

.ai-composer-grip {
  height: 4px;
  cursor: ns-resize;
  background: transparent;
  transition: background 0.15s ease;
}

.ai-composer-grip:hover {
  background: color-mix(in srgb, var(--text-primary, #111827) 18%, transparent);
}

.ai-composer-input {
  display: block;
  width: 100%;
  min-height: 64px;
  padding: 4px 10px 0;
  border: none;
  outline: none;
  resize: none;
  background: transparent;
  color: var(--text-primary, #111827);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.6;
}

.ai-composer-input::placeholder {
  color: var(--text-muted, #6b7280);
}

.ai-composer-footer {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px 8px;
}

.ai-composer-spacer {
  flex: 1;
  min-width: 0;
}

.ai-composer-tip {
  font-size: 10px;
  color: var(--text-muted, #6b7280);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ai-composer-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 7px;
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 6px;
  background: var(--bg-elevated, #f9fafb);
  color: var(--text-muted, #6b7280);
  font-size: 11px;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s ease;
}

.ai-composer-chip:hover {
  color: var(--text-primary, #111827);
  border-color: var(--accent, #3b82f6);
}

.ai-composer-chip-caret {
  opacity: 0.6;
}

.ai-composer-send {
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  border: none;
  border-radius: 50%;
  background: var(--accent, #3b82f6);
  color: #fff;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s ease;
}

.ai-composer-send:hover:not(:disabled) {
  background: var(--accent-strong, #2563eb);
}

.ai-composer-send:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.ai-composer-send.is-stop {
  background: var(--danger, #ef4444);
}

:global(.ai-mode-popover.el-popover) {
  padding: 6px;
  border-radius: 6px;
}

.ai-mode-panel {
  display: flex;
  flex-direction: column;
}

.ai-mode-options {
  display: flex;
  flex-direction: column;
}

.ai-mode-option {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 6px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-primary, #111827);
  font-size: 12px;
  cursor: pointer;
  text-align: left;
}

.ai-mode-option:hover,
.ai-mode-option.active {
  background: var(--bg-hover, #f3f4f6);
}

.ai-mode-option.active {
  font-weight: 600;
}

.ai-mode-option.is-advanced {
  color: var(--text-muted, #6b7280);
}

.ai-mode-option > span {
  flex: 1;
}

.ai-mode-badge {
  display: inline-flex;
  align-items: center;
  height: 16px;
  padding: 0 6px;
  border-radius: 3px;
  font-size: 10px;
  font-weight: 600;
  margin-left: auto;
  margin-right: 4px;
  white-space: nowrap;
}

.ai-mode-badge.success {
  background: #d1fae5;
  color: #065f46;
}

.ai-mode-badge.warning {
  background: #fed7aa;
  color: #92400e;
}

.ai-mode-badge.info {
  background: #dbeafe;
  color: #1e40af;
}

.ai-mode-badge.primary {
  background: #e0e7ff;
  color: #3730a3;
}

.ai-execution-hint {
  font-size: 11px;
  color: var(--text-muted, #6b7280);
  padding: 8px 8px 4px;
  display: flex;
  align-items: center;
  gap: 4px;
  border-top: 1px solid var(--border-color, #e5e7eb);
  margin-top: 4px;
}

.ai-mode-check {
  flex-shrink: 0;
  color: var(--text-primary, #111827);
}

.ai-mode-divider {
  height: 1px;
  margin: 4px 0;
  background: var(--border-color, #e5e7eb);
}

.ai-action-list {
  max-height: 224px;
  overflow-y: auto;
}

.ai-action-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 6px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-primary, #111827);
  font-size: 12px;
  cursor: pointer;
  text-align: left;
}

.ai-action-item:hover {
  background: var(--bg-hover, #f3f4f6);
}

.ai-action-item.active {
  background: var(--bg-elevated, #f3f4f6);
}

.ai-action-icon {
  flex-shrink: 0;
  color: var(--text-muted, #6b7280);
}

.ai-action-item > span {
  flex: 1;
}

.ai-action-check {
  flex-shrink: 0;
  color: var(--text-primary, #111827);
}
</style>
