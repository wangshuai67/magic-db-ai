<template>
  <div class="ai-chat-main">
    <!-- 上下文摘要 -->
    <div class="ai-context-summary">
      <div class="ai-context-summary-text">
        <span class="context-pill is-main">{{ contextSummary.primary }}</span>
        <span
          v-for="item in contextSummary.secondary.split(' · ').filter(Boolean)"
          :key="item"
          class="context-pill"
        >
          {{ item }}
        </span>
      </div>
    </div>

    <!-- 对话区（滚动容器 + 回到底部悬浮按钮） -->
    <div class="ai-chat-scroll-wrap">
      <div class="ai-chat-list" ref="chatListEl" @scroll="onScroll">
        <!-- 欢迎态 -->
        <div v-if="messages.length === 0" class="ai-welcome">
          <div class="ai-welcome-title">AI 协同助手</div>
          <div class="ai-welcome-sub">直接描述需求，或选择一个当前上下文动作。</div>
          <div class="ai-welcome-actions">
            <button type="button" class="ai-welcome-card" @click="$emit('quick-action', 'generate')">
              <DIcon name="ai_assistant" :size="16" />
              <span>生成 SQL</span>
            </button>
            <button type="button" class="ai-welcome-card" @click="$emit('quick-action', 'explain')">
              <DIcon name="sql" :size="16" />
              <span>解释 SQL</span>
            </button>
            <button type="button" class="ai-welcome-card" @click="$emit('quick-action', 'optimize')">
              <DIcon name="tools" :size="16" />
              <span>优化 SQL</span>
            </button>
            <button type="button" class="ai-welcome-card" @click="$emit('quick-action', 'data')">
              <DIcon name="grid" :size="16" />
              <span>问数据</span>
            </button>
          </div>
        </div>

        <!-- 对话消息 -->
        <div
          v-for="(m, idx) in messages"
          :key="`${currentSessionId}-${idx}`"
          class="ai-msg"
          :class="m.role"
        >
          <div class="ai-msg-body">
            <!-- Agent 工具步骤：排在正文之前，顺序即执行顺序 -->
            <div v-if="m.steps && m.steps.length" class="ai-msg-steps">
              <AiAgentStepCard v-for="step in m.steps" :key="step.key" :step="step" />
            </div>
            <AiResponseDocument
              v-if="m.response"
              :document="m.response"
              @action="action => emitResponseAction(action, idx, m)"
            />
            <template v-else>
              <!-- 旧会话继续沿用 text/sql 渲染，结构化响应不重复显示 legacy 内容。 -->
              <AiMessageContent
                v-if="m.text"
                :content="m.text"
                @insert-sql="$emit('insert-sql', $event)"
              />
              <span v-if="m.pending && m.text" class="ai-typing">▍</span>
              <!-- 首个 token 到达前的等待态：光标闪在空气里没意义，明确说在做什么 -->
              <div v-else-if="m.pending" class="ai-thinking">
                <span class="ai-thinking-dot" />
                <span class="ai-thinking-dot" />
                <span class="ai-thinking-dot" />
                <span class="ai-thinking-text">{{ m.steps && m.steps.length ? '正在整理结果…' : '思考中…' }}</span>
              </div>

              <!-- 用户消息附加 SQL 上下文 -->
              <details v-if="m.role === 'user' && m.sql" class="ai-context-fold">
                <summary>SQL 上下文 · {{ sqlLineCount(m.sql) }} 行</summary>
                <pre>{{ m.sql }}</pre>
              </details>

              <!-- AI 消息独立的 SQL 代码块（如果 text 中没有包含） -->
              <div v-else-if="m.sql && !m.text?.includes('```')" class="ai-msg-sql">
                <div class="ai-sql-head">
                  <span class="ai-sql-tag">建议 SQL</span>
                  <div class="ai-sql-actions">
                    <el-tooltip content="复制" placement="top">
                      <button type="button" class="sql-link-btn" @click="$emit('copy-sql', m.sql!)">
                        <DIcon name="row_copy" :size="14" />
                      </button>
                    </el-tooltip>
                    <el-tooltip content="插入到编辑器" placement="top">
                      <button type="button" class="sql-link-btn" @click="$emit('insert-sql', m.sql!)">
                        <DIcon name="row_add" :size="14" />
                      </button>
                    </el-tooltip>
                    <el-tooltip content="替换编辑器" placement="top">
                      <button type="button" class="sql-link-btn" @click="$emit('replace-sql', m.sql!)">
                        <DIcon name="refresh" :size="14" />
                      </button>
                    </el-tooltip>
                    <el-tooltip content="在新 Tab 打开" placement="top">
                      <button type="button" class="sql-link-btn" @click="$emit('open-in-new-tab', m.sql!)">
                        <DIcon name="add_file" :size="14" />
                      </button>
                    </el-tooltip>
                    <el-tooltip :content="m.sqlExpanded ? '折叠' : '展开'" placement="top">
                      <button type="button" class="sql-link-btn" @click="m.sqlExpanded = !m.sqlExpanded">
                        <el-icon><component :is="m.sqlExpanded ? Fold : Expand" /></el-icon>
                      </button>
                    </el-tooltip>
                  </div>
                </div>
                <pre class="ai-sql-code" :class="{ collapsed: !m.sqlExpanded }">{{ m.sql }}</pre>
              </div>
            </template>
            <div v-if="showUsage && m.role === 'ai' && m.usage" class="ai-usage">
              <span v-if="m.usage.totalTokens != null">Tokens {{ m.usage.totalTokens }}</span>
              <span v-if="m.usage.promptTokens != null">Prompt {{ m.usage.promptTokens }}</span>
              <span v-if="m.usage.completionTokens != null">Completion {{ m.usage.completionTokens }}</span>
            </div>
          </div>
        </div>
      </div>

      <button
        v-if="scrollButtonVisible"
        type="button"
        class="ai-scroll-bottom"
        title="回到最新消息"
        @click="jumpToBottom"
      >
        <el-icon :size="14"><ArrowDown /></el-icon>
      </button>
    </div>

    <!-- Agent run 状态条：紧贴输入区上方，宿主通过插槽注入 -->
    <slot name="run-status" />

    <slot name="input-context" />

    <!-- 输入区：单张卡片内含拖动条 / 文本域 / 底部工具条 -->
    <AiChatComposer
      ref="composerRef"
      :prompt="prompt"
      :answer-mode="answerMode"
      :generating="generating"
      @update:prompt="$emit('update:prompt', $event)"
      @update:answer-mode="setMode"
      @send="onSend"
      @stop="$emit('stop')"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted } from 'vue'
import { ArrowDown, Fold, Expand } from '@element-plus/icons-vue'
import DIcon from '../DIcon.vue'
import AiMessageContent from '../ai/AiMessageContent.vue'
import AiResponseDocument from '../ai/AiResponseDocument.vue'
import AiAgentStepCard from './AiAgentStepCard.vue'
import AiChatComposer from './AiChatComposer.vue'
import type { ChatMessage } from '@/composables/useAiSession'
import type { AiObjectListItem } from '@/lib/ai/aiResponse'
import {
  AI_CHAT_MODE_STORAGE_KEY,
  nextAutoScrollState,
  normalizeAnswerMode,
  routeChatSubmit,
  type AiAnswerMode,
  type AiChatSubmitIntent
} from '@/lib/ai/aiChatComposer'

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

interface AiResponseUiAction {
  id: AiResponseUiActionId
  blockId?: string
  targetBlockId?: string
  value?: string
  sql?: string
  item?: AiObjectListItem
  qualifiedName?: string
}

interface AiChatResponseAction extends AiResponseUiAction {
  messageIndex: number
  runId?: string
}

const props = defineProps<{
  messages: ChatMessage[]
  contextSummary: { primary: string; secondary: string }
  prompt: string
  generating: boolean
  showUsage?: boolean
  currentSessionId: string | null
}>()

const emit = defineEmits<{
  'update:prompt': [value: string]
  'send': [intent: AiChatSubmitIntent]
  'response-action': [action: AiChatResponseAction]
  'stop': []
  'close': []
  'copy-sql': [sql: string]
  'insert-sql': [sql: string]
  'replace-sql': [sql: string]
  'open-in-new-tab': [sql: string]
  'quick-action': [action: 'generate' | 'explain' | 'optimize' | 'data']
}>()

const chatListEl = ref<HTMLElement>()
const composerRef = ref<InstanceType<typeof AiChatComposer>>()
const answerMode = ref<AiAnswerMode>('auto')

// ---- 回答方式（自动 / 查询 / 草稿 / Agent），本地记住上次选择 ----
onMounted(() => {
  try {
    answerMode.value = normalizeAnswerMode(localStorage.getItem(AI_CHAT_MODE_STORAGE_KEY))
  } catch {
    answerMode.value = 'auto'
  }
  jumpToBottom()
})

function setMode(next: AiAnswerMode) {
  answerMode.value = next
  try {
    localStorage.setItem(AI_CHAT_MODE_STORAGE_KEY, next)
  } catch {
    // 记不住回答方式不影响本次会话
  }
}

function onSend(intent: AiChatSubmitIntent) {
  // `/xxx` 命令优先级高于菜单选择；非命令则带出 Composer 提交的 answerMode + action。
  const submittedAnswerMode = normalizeAnswerMode(intent.answerMode ?? intent.mode ?? answerMode.value)
  const routed = routeChatSubmit(props.prompt, submittedAnswerMode, intent.action)
  // 通用问答空输入和空 /agent 在本地拦截；专项动作可借用当前上下文空正文发送。
  if (routed.kind === 'noop') return
  emit('send', {
    answerMode: routed.kind === 'agent' ? 'agent' : submittedAnswerMode,
    action: intent.action
  })
}

function emitResponseAction(action: AiResponseUiAction, messageIndex: number, message: ChatMessage) {
  const runId = message.runId || message.response?.runId
  emit('response-action', {
    ...action,
    messageIndex,
    ...(runId ? { runId } : {})
  })
}

// ---- 自动滚动：滚动容器在本组件内，宿主拿不到，所以跟随逻辑也放这里 ----
const scrollPaused = ref(false)
const scrollButtonVisible = ref(false)
let lastScrollTop = 0

function onScroll() {
  const el = chatListEl.value
  if (!el) return
  const next = nextAutoScrollState(el, {
    paused: scrollPaused.value,
    buttonVisible: scrollButtonVisible.value,
    lastScrollTop
  })
  scrollPaused.value = next.paused
  scrollButtonVisible.value = next.buttonVisible
  lastScrollTop = next.lastScrollTop
}

function scrollToEnd() {
  const el = chatListEl.value
  if (!el) return
  el.scrollTop = el.scrollHeight
  lastScrollTop = el.scrollTop
}

function jumpToBottom() {
  scrollPaused.value = false
  scrollButtonVisible.value = false
  void nextTick(scrollToEnd)
}

// 用「条数 + 最后一条的长度」当变更信号，避免对整个消息数组做 deep watch
const streamSignature = computed(() => {
  const last = props.messages[props.messages.length - 1]
  if (!last) return '0'
  return `${props.messages.length}:${last.text?.length ?? 0}:${last.steps?.length ?? 0}:${last.response?.blocks.length ?? 0}:${last.response?.partial ? 1 : 0}:${last.pending ? 1 : 0}`
})

watch(streamSignature, () => {
  if (scrollPaused.value) return
  void nextTick(scrollToEnd)
})

// 切会话（含新建）总是回到底部，不继承上一个会话的暂停状态
watch(() => props.currentSessionId, () => jumpToBottom())

function sqlLineCount(sql: string): number {
  return sql.split('\n').length
}

defineExpose({ focusInput: () => composerRef.value?.focus(), scrollToEnd: jumpToBottom })
</script>

<style scoped>
.ai-chat-main {
  display: flex;
  flex-direction: column;
  background: var(--bg-panel, #ffffff);
  height: 100%;
  overflow: hidden;
  min-height: 0;
}

.ai-context-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 7px 10px;
  border-bottom: 1px solid var(--border-color, #e5e7eb);
  flex-shrink: 0;
}

.ai-context-summary-text {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  white-space: nowrap;
}

.context-pill {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  min-width: 0;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 999px;
  background: var(--bg-panel, #ffffff);
  color: var(--text-muted, #6b7280);
  font-size: 11px;
  line-height: 1;
  overflow: hidden;
  text-overflow: ellipsis;
}

.context-pill.is-main {
  max-width: 52%;
  color: var(--text-primary, #111827);
  font-weight: 600;
  background: color-mix(in srgb, var(--accent, #3b82f6) 8%, var(--bg-panel, #ffffff));
  border-color: color-mix(in srgb, var(--accent, #3b82f6) 18%, var(--border-color, #e5e7eb));
}

/* 滚动容器外面再包一层，回到底部按钮才能相对它定位 */
.ai-chat-scroll-wrap {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
}

.ai-chat-list {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 10px;
  min-height: 0;
}

.ai-scroll-bottom {
  position: absolute;
  right: 12px;
  bottom: 10px;
  width: 26px;
  height: 26px;
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 50%;
  background: var(--bg-panel, #ffffff);
  color: var(--text-muted, #6b7280);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--shadow-md, 0 2px 8px rgba(0, 0, 0, 0.12));
  transition: all 0.15s ease;
}

.ai-scroll-bottom:hover {
  color: var(--accent, #3b82f6);
  border-color: var(--accent, #3b82f6);
}

.ai-welcome {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  padding: 18px 10px 10px;
  text-align: center;
}

.ai-welcome-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary, #111827);
  margin-bottom: 8px;
}

.ai-welcome-sub {
  font-size: 12px;
  color: var(--text-muted, #6b7280);
  margin-bottom: 14px;
}

.ai-welcome-actions {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px;
  width: 100%;
  max-width: 280px;
}

.ai-welcome-card {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 9px 10px;
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 8px;
  background: var(--bg-elevated, #f9fafb);
  cursor: pointer;
  transition: all 0.2s ease;
  min-width: 0;
}

.ai-welcome-card:hover {
  border-color: var(--accent, #3b82f6);
  background: color-mix(in srgb, var(--accent, #3b82f6) 8%, var(--bg-elevated, #f9fafb));
  transform: translateY(-2px);
  box-shadow: var(--shadow-md);
}

.ai-welcome-card span {
  font-size: 11px;
  font-weight: 500;
  color: var(--text-primary, #111827);
}

/* ---- 消息气泡：无头像，用户右对齐实心，AI 左对齐弱底色 ---- */
.ai-msg {
  display: flex;
  margin-bottom: 10px;
}

.ai-msg.user {
  justify-content: flex-end;
}

.ai-msg-body {
  min-width: 0;
  max-width: 95%;
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--bg-elevated, #f9fafb);
  color: var(--text-primary, #111827);
  font-size: 12px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.ai-msg.user .ai-msg-body {
  max-width: 85%;
  background: var(--accent, #3b82f6);
  color: #fff;
}

.ai-msg.user .ai-msg-body :deep(a) {
  color: #fff;
  text-decoration: underline;
}

/* 步骤卡自带边框和底色，塞在气泡里要去掉气泡内边距的挤压感 */
.ai-msg-steps {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 6px;
}

.ai-typing {
  display: inline-block;
  color: var(--accent, #3b82f6);
  animation: blink 1s infinite;
}

.ai-thinking {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.ai-thinking-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--accent, #3b82f6);
  animation: thinking-bounce 1.2s infinite ease-in-out;
}

.ai-thinking-dot:nth-child(2) {
  animation-delay: 0.15s;
}

.ai-thinking-dot:nth-child(3) {
  animation-delay: 0.3s;
}

.ai-thinking-text {
  margin-left: 4px;
  font-size: 11px;
  color: var(--text-muted, #6b7280);
}

@keyframes thinking-bounce {
  0%, 80%, 100% { opacity: 0.3; transform: translateY(0); }
  40% { opacity: 1; transform: translateY(-2px); }
}

.ai-usage {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
  font-size: 11px;
  color: var(--text-muted, #6b7280);
}

.ai-usage span {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 999px;
  background: var(--bg-panel, #ffffff);
}

@keyframes blink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}

.ai-context-fold {
  margin-top: 8px;
  font-size: 11px;
  color: var(--text-muted, #6b7280);
}

.ai-msg.user .ai-context-fold {
  color: color-mix(in srgb, #fff 78%, var(--accent, #3b82f6));
}

.ai-context-fold summary {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 999px;
  background: var(--bg-panel, #ffffff);
  color: var(--text-muted, #6b7280);
  cursor: pointer;
  list-style: none;
}

.ai-context-fold summary::-webkit-details-marker {
  display: none;
}

.ai-context-fold pre {
  margin-top: 8px;
  padding: 8px;
  background: var(--bg-panel, #ffffff);
  color: var(--text-primary, #111827);
  border-radius: 4px;
  overflow-x: auto;
  font-size: 11px;
}

.ai-msg-sql {
  margin-top: 8px;
  border: 1px solid var(--border-color, #e5e7eb);
  border-radius: 6px;
  overflow: hidden;
}

.ai-sql-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  background: var(--bg-elevated, #f9fafb);
  border-bottom: 1px solid var(--border-color, #e5e7eb);
}

.ai-sql-tag {
  font-size: 11px;
  font-weight: 700;
  color: var(--accent, #3b82f6);
  letter-spacing: 0;
}

.ai-sql-actions {
  display: flex;
  gap: 4px;
}

.sql-link-btn {
  border: none;
  background: transparent;
  color: var(--text-muted, #6b7280);
  cursor: pointer;
  padding: 4px;
  border-radius: 4px;
  transition: all 0.15s ease;
}

.sql-link-btn:hover {
  background: var(--bg-hover, #f3f4f6);
  color: var(--text-primary, #111827);
}

.ai-sql-code {
  padding: 10px;
  background: var(--bg-panel, #ffffff);
  color: var(--text-primary, #111827);
  font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  overflow-x: auto;
  margin: 0;
  transition: max-height 0.3s ease;
}

.ai-sql-code.collapsed {
  max-height: 120px;
  overflow: hidden;
  position: relative;
}

.ai-sql-code.collapsed::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 40px;
  background: linear-gradient(transparent, var(--bg-panel, #ffffff));
  pointer-events: none;
}
</style>
