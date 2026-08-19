<template>
  <div class="debug-panel">
    <div class="debug-cards">
      <!-- Producer card -->
      <div class="debug-card">
        <div class="debug-card-header">
          <span class="debug-card-title">{{ translateOr('kafka.debug.producer', '生产者模拟') }}</span>
        </div>
        <div class="debug-card-body">
          <div class="debug-field">
            <label>{{ translateOr('kafka.debug.topic', 'Topic') }}</label>
            <el-select v-model="prodTopic" size="small" :loading="topicsLoading" clearable>
              <el-option v-for="t in topics" :key="t.name" :label="t.name" :value="t.name" />
            </el-select>
          </div>
          <div class="debug-field">
            <label>{{ translateOr('kafka.debug.partition', '分区') }}</label>
            <el-input-number v-model="prodPartition" size="small" :min="0" controls-position="right" placeholder="auto" class="debug-number" />
          </div>
          <div class="debug-field">
            <label>{{ translateOr('kafka.debug.key', 'Key') }}</label>
            <el-input v-model="prodKey" size="small" clearable />
          </div>
          <div class="debug-field">
            <label>{{ translateOr('kafka.debug.value', '消息内容') }}</label>
            <el-input
              v-model="prodValue"
              type="textarea"
              :rows="6"
              :placeholder="translateOr('kafka.debug.valuePlaceholder', '输入消息内容')"
            />
          </div>
          <el-button
            type="primary"
            size="small"
            :loading="sending"
            :disabled="!prodTopic || !prodValue.trim()"
            class="debug-send-btn"
            @click="sendMessage"
          >
            {{ translateOr('kafka.debug.send', '立即发送') }}
          </el-button>
          <div v-if="sendResult" class="debug-send-result">
            {{ translateOr('kafka.debug.sent', '已发送') }} → partition {{ sendResult.partition }}, offset {{ sendResult.offset }}
          </div>
        </div>
      </div>

      <!-- Consumer card -->
      <div class="debug-card">
        <div class="debug-card-header">
          <span class="debug-card-title">{{ translateOr('kafka.debug.consumer', '消费者模拟') }}</span>
          <div class="debug-header-actions">
            <el-button v-if="!consuming" type="primary" size="small" :disabled="!consTopic" @click="startConsuming">
              {{ translateOr('kafka.debug.start', '开始消费') }}
            </el-button>
            <el-button v-else size="small" type="danger" @click="stopConsuming">
              {{ translateOr('kafka.debug.stop', '停止订阅') }}
            </el-button>
            <el-button size="small" :disabled="messages.length === 0" @click="messages = []">
              {{ translateOr('kafka.debug.clear', '清空') }}
            </el-button>
          </div>
        </div>
        <div class="debug-card-body">
          <div class="debug-field">
            <label>{{ translateOr('kafka.debug.topic', 'Topic') }}</label>
            <el-select v-model="consTopic" size="small" :loading="topicsLoading" clearable>
              <el-option v-for="t in topics" :key="t.name" :label="t.name" :value="t.name" />
            </el-select>
          </div>
          <div class="debug-field">
            <label>{{ translateOr('kafka.debug.partition', '分区') }}</label>
            <el-input-number v-model="consPartition" size="small" :min="0" controls-position="right" placeholder="all" class="debug-number" />
          </div>
          <div class="debug-field">
            <label>{{ translateOr('kafka.debug.from', '起始位置') }}</label>
            <el-radio-group v-model="consFrom" size="small">
              <el-radio-button value="latest">{{ translateOr('kafka.debug.latest', '最新') }}</el-radio-button>
              <el-radio-button value="earliest">{{ translateOr('kafka.debug.earliest', '最早') }}</el-radio-button>
              <el-radio-button value="timestamp">{{ translateOr('kafka.debug.timestamp', '指定时间') }}</el-radio-button>
            </el-radio-group>
          </div>
          <div v-if="consFrom === 'timestamp'" class="debug-field">
            <label>{{ translateOr('kafka.debug.atTime', '开始时间') }}</label>
            <el-date-picker
              v-model="consTimestamp"
              type="datetime"
              size="small"
              value-format="x"
              class="debug-time"
            />
          </div>
          <div class="debug-msg-status">
            <span class="debug-msg-count">{{ messages.length }} / 500 {{ translateOr('kafka.debug.msgs', '条消息') }}</span>
            <span v-if="consuming" class="debug-consuming-dot" />
          </div>
          <div class="debug-msg-list">
            <div
              v-for="(msg, idx) in messages"
              :key="`${msg.partition}-${msg.offset}`"
              class="debug-msg-row"
              @click="toggleExpand(idx)"
            >
              <span class="debug-msg-meta">P{{ msg.partition }} / {{ msg.offset }} / {{ formatTime(msg.timestamp) }}</span>
              <span class="debug-msg-key" v-if="msg.key">{{ msg.key }}</span>
              <span class="debug-msg-value">{{ expandedIdx === idx ? '' : truncate(msg.value) }}</span>
              <pre v-if="expandedIdx === idx" class="debug-msg-full">{{ formatValue(msg.value) }}</pre>
            </div>
            <div v-if="messages.length === 0 && !consuming" class="debug-msg-empty">
              {{ translateOr('kafka.debug.noMessages', '暂无消息') }}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { kafkaTopics, kafkaSendMessage, type KafkaTopic, type KafkaMessage } from './api'
import { createSse } from '../../utils/sse'
import { translateOr } from '../../utils/i18nText'

interface KafkaSendResult { topic?: string; partition?: number; offset?: number; timestamp?: number }

const props = defineProps<{
  dataSourceId: number
  topicName?: string
}>()

const topics = ref<KafkaTopic[]>([])
const topicsLoading = ref(false)

// Producer state
const prodTopic = ref(props.topicName || '')
const prodPartition = ref<number | undefined>(undefined)
const prodKey = ref('')
const prodValue = ref('')
const sending = ref(false)
const sendResult = ref<KafkaSendResult | null>(null)

// Consumer state
const consTopic = ref(props.topicName || '')
const consPartition = ref<number | undefined>(undefined)
const consFrom = ref<'latest' | 'earliest' | 'timestamp'>('latest')
const consTimestamp = ref<string | undefined>(undefined)
const consuming = ref(false)
const messages = ref<KafkaMessage[]>([])
const expandedIdx = ref<number | null>(null)
let eventSource: EventSource | null = null

watch(() => props.topicName, (val) => {
  if (val) {
    if (!prodTopic.value) prodTopic.value = val
    if (!consTopic.value) consTopic.value = val
  }
})

async function loadTopics() {
  if (!props.dataSourceId) return
  topicsLoading.value = true
  try {
    topics.value = await kafkaTopics(props.dataSourceId, false)
  } catch {
    // silently fail — topics list is best-effort
  } finally {
    topicsLoading.value = false
  }
}

async function sendMessage() {
  if (!props.dataSourceId || !prodTopic.value || !prodValue.value.trim()) return
  sending.value = true
  sendResult.value = null
  try {
    const res = await kafkaSendMessage({
      dataSourceId: props.dataSourceId,
      topicName: prodTopic.value,
      partition: prodPartition.value,
      key: prodKey.value || undefined,
      value: prodValue.value
    }) as unknown as KafkaSendResult
    sendResult.value = res
    ElMessage.success(translateOr('kafka.debug.sentOk', '消息发送成功'))
  } catch {
    // error notification already shown by request.ts
  } finally {
    sending.value = false
  }
}

function startConsuming() {
  if (!props.dataSourceId || !consTopic.value) return
  stopConsuming()

  if (consFrom.value === 'timestamp' && !consTimestamp.value) {
    ElMessage.warning(translateOr('kafka.debug.timestampRequired', '请选择开始时间'))
    return
  }

  const from = consFrom.value === 'timestamp'
    ? `timestamp:${consTimestamp.value}`
    : consFrom.value

  const params: Record<string, string | number | undefined> = {
    dataSourceId: props.dataSourceId,
    topicName: consTopic.value,
    from,
    partition: consPartition.value,
    limit: 500
  }

  consuming.value = true
  eventSource = createSse('/kafka/consume', params)

  eventSource.addEventListener('message', (e: MessageEvent) => {
    try {
      const msg = JSON.parse(e.data) as KafkaMessage
      expandedIdx.value = null
      messages.value.unshift(msg)
      if (messages.value.length > 500) messages.value.length = 500
    } catch {
      // skip malformed event
    }
  })

  // When the server closes the connection (limit reached) or a network error
  // occurs, stop consuming to prevent an endless EventSource reconnect loop
  // (which would restart the 'earliest' subscription from the beginning).
  eventSource.onerror = () => {
    stopConsuming()
  }
}

function stopConsuming() {
  if (eventSource) {
    eventSource.close()
    eventSource = null
  }
  consuming.value = false
}

function toggleExpand(idx: number) {
  expandedIdx.value = expandedIdx.value === idx ? null : idx
}

function formatValue(value?: string): string {
  if (!value) return ''
  try {
    const parsed = JSON.parse(value)
    if (typeof parsed === 'object' && parsed !== null) {
      return JSON.stringify(parsed, null, 2)
    }
  } catch {
    // not JSON
  }
  return value
}

function truncate(value?: string, max = 120): string {
  if (!value) return ''
  return value.length > max ? `${value.slice(0, max)}…` : value
}

function formatTime(ts?: number): string {
  return ts ? new Date(ts).toLocaleTimeString() : '-'
}

onMounted(loadTopics)

onBeforeUnmount(() => {
  stopConsuming()
})
</script>

<style scoped>
.debug-panel {
  width: 100%;
}

.debug-cards {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

@media (max-width: 900px) {
  .debug-cards {
    grid-template-columns: 1fr;
  }
}

.debug-card {
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-panel);
  overflow: hidden;
}

.debug-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-color);
  background: var(--bg-elevated);
}

.debug-card-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

.debug-header-actions {
  display: flex;
  gap: 6px;
}

.debug-card-body {
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.debug-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.debug-field label {
  font-size: 12px;
  color: var(--text-muted);
}

.debug-number {
  width: 120px;
}

.debug-time {
  width: 200px;
}

.debug-send-btn {
  align-self: flex-end;
}

.debug-send-result {
  font-size: 12px;
  color: var(--success);
  font-family: var(--font-mono);
}

.debug-msg-status {
  display: flex;
  align-items: center;
  gap: 8px;
}

.debug-msg-count {
  font-size: 12px;
  color: var(--text-muted);
}

.debug-consuming-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--success);
  animation: blink 1.2s infinite;
}

@keyframes blink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}

.debug-msg-list {
  max-height: 320px;
  overflow-y: auto;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-app);
}

.debug-msg-row {
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-color);
  cursor: pointer;
  font-size: 12px;
  color: var(--text-primary);
  transition: background 0.15s;
}

.debug-msg-row:last-child {
  border-bottom: none;
}

.debug-msg-row:hover {
  background: var(--bg-hover);
}

.debug-msg-meta {
  font-family: var(--font-mono);
  color: var(--text-muted);
  margin-right: 8px;
}

.debug-msg-key {
  color: var(--accent);
  margin-right: 6px;
  font-family: var(--font-mono);
}

.debug-msg-value {
  color: var(--text-secondary);
  word-break: break-all;
}

.debug-msg-full {
  margin: 6px 0 0;
  padding: 8px;
  background: var(--bg-elevated);
  border-radius: 4px;
  font-size: 11px;
  font-family: var(--font-mono);
  white-space: pre-wrap;
  word-break: break-all;
  color: var(--text-primary);
}

.debug-msg-empty {
  padding: 24px;
  text-align: center;
  color: var(--text-muted);
  font-size: 12px;
}
</style>
