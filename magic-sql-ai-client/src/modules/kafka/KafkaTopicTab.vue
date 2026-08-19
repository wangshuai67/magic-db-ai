<template>
  <div class="kafka-tab">
    <header class="kafka-header">
      <div>
        <h2>{{ topicName }}</h2>
        <p>{{ connectionName }} · {{ loadedAt || 'not loaded' }}</p>
      </div>
      <el-button size="small" @click="loadAll">
        <el-icon><Refresh /></el-icon>
        Refresh
      </el-button>
    </header>

    <div v-if="status === 'loading'" class="kafka-state">
      <el-icon class="is-loading"><Loading /></el-icon>
      <span>Loading topic...</span>
    </div>
    <div v-else-if="status === 'error'" class="kafka-state is-error">
      <el-icon><WarningFilled /></el-icon>
      <span>{{ errorMsg }}</span>
    </div>

    <template v-else>
      <section class="kafka-metrics">
        <div class="kafka-metric">
          <span>Partitions</span>
          <strong>{{ topic?.partitionCount ?? 0 }}</strong>
        </div>
        <div class="kafka-metric">
          <span>Replication</span>
          <strong>{{ topic?.replicationFactor ?? 0 }}</strong>
        </div>
        <div class="kafka-metric">
          <span>Internal</span>
          <strong>{{ topic?.internal ? 'Yes' : 'No' }}</strong>
        </div>
        <div class="kafka-metric">
          <span>Messages</span>
          <strong>{{ estimatedMessages }}</strong>
        </div>
        <div class="kafka-metric">
          <span>Under Replicated</span>
          <strong>{{ underReplicatedPartitions }}</strong>
        </div>
      </section>

      <section class="kafka-section">
        <div class="section-head">
          <h3>Partitions</h3>
          <div class="partition-controls">
            <el-radio-group v-model="partitionView" size="small">
              <el-radio-button value="table">{{ translateOr('kafka.view.table', '表格') }}</el-radio-button>
              <el-radio-button value="graph">{{ translateOr('kafka.view.topology', '拓扑图') }}</el-radio-button>
            </el-radio-group>
            <template v-if="partitionView === 'table'">
              <el-input-number
                v-model="targetPartitions"
                size="small"
                :min="nextPartitionCount"
                :max="10000"
                controls-position="right"
              />
              <el-button size="small" type="primary" :disabled="!canIncreasePartitions" :loading="increasing" @click="increasePartitions">
                <el-icon><Plus /></el-icon>
                Increase
              </el-button>
            </template>
          </div>
        </div>
        <el-table v-if="partitionView === 'table'" :data="topic?.partitions || []" size="small" border class="kafka-table">
          <el-table-column prop="partition" label="Partition" width="100" />
          <el-table-column label="Leader" min-width="150" show-overflow-tooltip>
            <template #default="{ row }">{{ nodeLabel(row.leader) }}</template>
          </el-table-column>
          <el-table-column label="Offsets" min-width="170">
            <template #default="{ row }">{{ row.beginningOffset ?? '-' }} - {{ row.endOffset ?? '-' }}</template>
          </el-table-column>
          <el-table-column label="Replicas" min-width="180" show-overflow-tooltip>
            <template #default="{ row }">{{ (row.replicas || []).map(nodeLabel).join(', ') }}</template>
          </el-table-column>
          <el-table-column label="ISR" min-width="180" show-overflow-tooltip>
            <template #default="{ row }">{{ (row.isr || []).map(nodeLabel).join(', ') }}</template>
          </el-table-column>
          <el-table-column label="Status" width="130">
            <template #default="{ row }">
              <el-tag v-if="isUnderReplicated(row)" size="small" type="warning">Under Replicated</el-tag>
              <el-tag v-else size="small" type="success">Healthy</el-tag>
            </template>
          </el-table-column>
        </el-table>
        <KafkaPartitionGraph v-else-if="topic" :topic="topic" />
      </section>

      <section class="kafka-section">
        <div class="section-head">
          <h3>Messages</h3>
          <div class="message-controls">
            <el-select v-model="partition" size="small" clearable placeholder="Partition" class="control-select">
              <el-option
                v-for="item in topic?.partitions || []"
                :key="item.partition"
                :label="String(item.partition)"
                :value="item.partition"
              />
            </el-select>
            <el-date-picker
              v-model="timeRange"
              size="small"
              type="datetimerange"
              value-format="x"
              range-separator="→"
              :start-placeholder="translateOr('kafka.messages.fromTime', '开始时间')"
              :end-placeholder="translateOr('kafka.messages.toTime', '结束时间')"
              class="time-picker"
            />
            <el-input-number v-model="limit" size="small" :min="1" :max="1000" controls-position="right" />
            <el-input-number v-model="offset" size="small" :min="0" controls-position="right" placeholder="Offset" />
            <el-button size="small" @click="loadMessages">
              <el-icon><Search /></el-icon>
              Load
            </el-button>
          </div>
        </div>
        <el-table :data="messages" size="small" border class="kafka-table">
          <el-table-column prop="partition" label="P" width="70" />
          <el-table-column prop="offset" label="Offset" width="110" />
          <el-table-column label="Time" width="170">
            <template #default="{ row }">{{ formatTime(row.timestamp) }}</template>
          </el-table-column>
          <el-table-column :label="translateOr('kafka.messages.size', '大小')" width="100">
            <template #default="{ row }">{{ formatSizeKb(row.serializedValueSize) }}</template>
          </el-table-column>
          <el-table-column prop="key" label="Key" min-width="160" show-overflow-tooltip />
          <el-table-column label="Value" min-width="320" show-overflow-tooltip>
            <template #default="{ row }">
              <span class="message-value-link" @click="openMessageDetail(row)">{{ row.value }}</span>
            </template>
          </el-table-column>
        </el-table>
      </section>

      <section class="kafka-section">
        <div class="section-head">
          <h3>Send Message</h3>
          <el-button size="small" type="primary" :disabled="sending || !sendValue.trim()" @click="send">
            <el-icon><Promotion /></el-icon>
            Send
          </el-button>
        </div>
        <div class="send-form">
          <el-select v-model="sendPartition" clearable placeholder="Partition">
            <el-option
              v-for="item in topic?.partitions || []"
              :key="item.partition"
              :label="String(item.partition)"
              :value="item.partition"
            />
          </el-select>
          <el-input v-model="sendKey" placeholder="Key" clearable />
          <el-input v-model="sendValue" type="textarea" :rows="4" placeholder="Value" />
        </div>
      </section>

      <section class="kafka-section debug-section">
        <el-collapse v-model="debugActiveNames" @change="onDebugCollapseChange">
          <el-collapse-item :title="translateOr('kafka.debug.title', 'Debug 模拟')" name="debug">
            <KafkaDebugPanel
              v-if="debugLoaded"
              :data-source-id="connectionId"
              :topic-name="topicName"
            />
          </el-collapse-item>
        </el-collapse>
      </section>
    </template>

    <el-dialog
      v-model="detailVisible"
      :title="translateOr('kafka.messages.detailTitle', '消息详情')"
      width="640px"
      destroy-on-close
    >
      <template v-if="detailMessage">
        <div class="detail-grid">
          <span class="detail-label">Partition</span>
          <span>{{ detailMessage.partition }}</span>
          <span class="detail-label">Offset</span>
          <span>{{ detailMessage.offset }}</span>
          <span class="detail-label">Time</span>
          <span>{{ formatTime(detailMessage.timestamp) }}</span>
          <span class="detail-label">{{ translateOr('kafka.messages.size', '大小') }}</span>
          <span>{{ formatSizeKb(detailMessage.serializedValueSize) }}</span>
          <span class="detail-label">Key</span>
          <span class="detail-mono">{{ detailMessage.key || '-' }}</span>
          <span class="detail-label">Headers</span>
          <span v-if="detailMessage.headers && Object.keys(detailMessage.headers).length">
            <span v-for="(v, k) in detailMessage.headers" :key="k" class="detail-header-item">{{ k }}: {{ v }}</span>
          </span>
          <span v-else>-</span>
          <span class="detail-label">Value</span>
          <pre class="detail-value">{{ formatJson(detailMessage.value) }}</pre>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script lang="ts">
/**
 * Pure helper: assemble kafkaMessages request params from UI state.
 * Exported separately (non-setup script block) so unit tests can import it
 * without mounting the component.
 */
export function buildKafkaMessagesParams(opts: {
  dataSourceId: number
  topicName: string
  partition?: number
  offset?: number
  /** el-date-picker datetimerange value with value-format="x": [startMs, endMs] as strings */
  timeRange?: [string, string] | null
  limit?: number
}) {
  return {
    dataSourceId: opts.dataSourceId,
    topicName: opts.topicName,
    partition: opts.partition,
    offset: opts.offset,
    timestamp: opts.timeRange?.[0] ? Number(opts.timeRange[0]) : undefined,
    endTimestamp: opts.timeRange?.[1] ? Number(opts.timeRange[1]) : undefined,
    limit: opts.limit
  }
}
</script>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Loading, Plus, Promotion, Refresh, Search, WarningFilled } from '@element-plus/icons-vue'
import {
  kafkaIncreasePartitions,
  kafkaMessages,
  kafkaSendMessage,
  kafkaTopicDetail,
  type KafkaClusterNode,
  type KafkaMessage,
  type KafkaPartition,
  type KafkaTopic
} from './api'
import { useDataSourceStore } from '../../stores/datasource'
import { useTabStore } from '../../stores/tabs'
import { translateOr } from '../../utils/i18nText'
import KafkaPartitionGraph from './KafkaPartitionGraph.vue'
import KafkaDebugPanel from './KafkaDebugPanel.vue'

const props = defineProps<{ tabId: string }>()

const tabStore = useTabStore()
const dsStore = useDataSourceStore()
const tab = computed(() => tabStore.tabs.find(t => t.id === props.tabId))
const info = computed(() => tab.value?.kafkaInfo)
const connectionId = computed(() => Number(tab.value?.connectionId || 0))
const topicName = computed(() => info.value?.topicName || tab.value?.title || '')
const connectionName = computed(() => dsStore.dataSourceList.find(ds => Number(ds.id) === connectionId.value)?.name || 'Kafka')

const status = ref<'loading' | 'loaded' | 'error'>('loading')
const errorMsg = ref('')
const loadedAt = ref('')
const topic = ref<KafkaTopic | null>(null)
const messages = ref<KafkaMessage[]>([])
const partition = ref<number | undefined>()
const offset = ref<number | undefined>()
const timeRange = ref<[string, string] | null>(null)
const limit = ref(100)
const targetPartitions = ref(1)
const increasing = ref(false)
const sendPartition = ref<number | undefined>()
const sendKey = ref('')
const sendValue = ref('')
const sending = ref(false)
// Partitions section view: table or topology graph
const partitionView = ref<'table' | 'graph'>('table')
// Message detail dialog
const detailVisible = ref(false)
const detailMessage = ref<KafkaMessage | null>(null)
// Debug simulator collapse (lazy mount)
const debugActiveNames = ref<string[]>([])
const debugLoaded = ref(false)
const nextPartitionCount = computed(() => (topic.value?.partitionCount || 0) + 1)
const canIncreasePartitions = computed(() => Boolean(topic.value && targetPartitions.value >= nextPartitionCount.value))
const estimatedMessages = computed(() => {
  return (topic.value?.partitions || []).reduce((sum, item) => {
    const beginning = Number(item.beginningOffset ?? 0)
    const end = Number(item.endOffset ?? 0)
    return sum + Math.max(0, end - beginning)
  }, 0)
})
const underReplicatedPartitions = computed(() => (topic.value?.partitions || []).filter(isUnderReplicated).length)

async function loadAll() {
  if (!connectionId.value || !topicName.value) return
  status.value = 'loading'
  errorMsg.value = ''
  try {
    topic.value = await kafkaTopicDetail(connectionId.value, topicName.value)
    targetPartitions.value = Math.max(targetPartitions.value || 0, nextPartitionCount.value)
    await loadMessages()
    loadedAt.value = new Date().toLocaleTimeString()
    status.value = 'loaded'
  } catch (e: any) {
    status.value = 'error'
    errorMsg.value = e?.message || 'Load Kafka topic failed'
  }
}

async function loadMessages() {
  if (!connectionId.value || !topicName.value) return
  messages.value = await kafkaMessages(
    buildKafkaMessagesParams({
      dataSourceId: connectionId.value,
      topicName: topicName.value,
      partition: partition.value,
      offset: offset.value,
      timeRange: timeRange.value,
      limit: limit.value
    })
  )
}

async function increasePartitions() {
  if (!connectionId.value || !topicName.value || !canIncreasePartitions.value) return
  increasing.value = true
  try {
    await kafkaIncreasePartitions({
      dataSourceId: connectionId.value,
      topicName: topicName.value,
      partitions: targetPartitions.value
    })
    ElMessage.success('Partitions increased')
    await loadAll()
  } finally {
    increasing.value = false
  }
}

async function send() {
  if (!connectionId.value || !topicName.value || !sendValue.value.trim()) return
  sending.value = true
  try {
    await kafkaSendMessage({
      dataSourceId: connectionId.value,
      topicName: topicName.value,
      partition: sendPartition.value,
      key: sendKey.value || undefined,
      value: sendValue.value
    })
    ElMessage.success('Message sent')
    sendValue.value = ''
    await loadMessages()
  } finally {
    sending.value = false
  }
}

function nodeLabel(node?: KafkaClusterNode | null) {
  if (!node) return '-'
  return `${node.host}:${node.port}`
}

function isUnderReplicated(row: KafkaPartition) {
  return (row.isr?.length || 0) < (row.replicas?.length || 0)
}

function formatTime(value?: number) {
  return value ? new Date(value).toLocaleString() : '-'
}

function formatSizeKb(bytes?: number): string {
  if (bytes == null) return '-'
  return `${(bytes / 1024).toFixed(1)} KB`
}

function openMessageDetail(row: KafkaMessage) {
  detailMessage.value = row
  detailVisible.value = true
}

function formatJson(value?: string): string {
  if (!value) return ''
  try {
    const parsed = JSON.parse(value)
    if (typeof parsed === 'object' && parsed !== null) {
      return JSON.stringify(parsed, null, 2)
    }
  } catch { /* not JSON */ }
  return value
}

function onDebugCollapseChange(names: string[]) {
  if (names.includes('debug')) debugLoaded.value = true
}

onMounted(loadAll)
watch([connectionId, topicName], loadAll)
</script>

<style scoped>
.kafka-tab {
  height: 100%;
  padding: 16px;
  overflow: auto;
  background: var(--bg-app);
  color: var(--text-primary);
}

.kafka-header,
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.kafka-header {
  margin-bottom: 12px;
}

.kafka-header h2,
.section-head h3 {
  margin: 0;
  font-weight: 650;
}

.kafka-header h2 {
  font-size: 18px;
}

.section-head h3 {
  font-size: 14px;
}

.kafka-header p {
  margin: 4px 0 0;
  color: var(--text-muted);
  font-size: 12px;
}

.kafka-state {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 120px;
  color: var(--text-secondary);
}

.kafka-state.is-error {
  color: var(--danger);
}

.kafka-metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}

.kafka-metric,
.kafka-section {
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-panel);
}

.kafka-metric {
  padding: 12px;
}

.kafka-metric span {
  display: block;
  color: var(--text-muted);
  font-size: 12px;
}

.kafka-metric strong {
  display: block;
  margin-top: 6px;
  font-size: 18px;
}

.kafka-section {
  padding: 12px;
  margin-bottom: 12px;
}

.kafka-table {
  width: 100%;
  margin-top: 10px;
}

.message-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.partition-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.control-select {
  width: 140px;
}

.time-picker {
  width: 340px;
}

.send-form {
  display: grid;
  grid-template-columns: 180px minmax(180px, 1fr);
  gap: 10px;
  margin-top: 10px;
}

.send-form :deep(.el-textarea) {
  grid-column: 1 / -1;
}

.debug-section {
  padding: 0;
  overflow: hidden;
}

.debug-section :deep(.el-collapse) {
  border: none;
}

.debug-section :deep(.el-collapse-item__header) {
  padding: 0 12px;
  background: var(--bg-panel);
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 650;
}

.debug-section :deep(.el-collapse-item__content) {
  padding: 12px;
  background: var(--bg-panel);
}

.message-value-link {
  cursor: pointer;
  color: var(--text-primary);
  text-decoration: underline;
  text-decoration-color: var(--border-color);
}

.message-value-link:hover {
  color: var(--accent);
}

.detail-grid {
  display: grid;
  grid-template-columns: 90px 1fr;
  gap: 8px 12px;
  align-items: start;
}

.detail-label {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  padding-top: 2px;
}

.detail-mono {
  font-family: var(--font-mono);
  font-size: 12px;
}

.detail-header-item {
  display: block;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-secondary);
}

.detail-value {
  margin: 0;
  padding: 8px;
  background: var(--bg-elevated);
  border-radius: 4px;
  font-size: 12px;
  font-family: var(--font-mono);
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 320px;
  overflow-y: auto;
  color: var(--text-primary);
}
</style>
