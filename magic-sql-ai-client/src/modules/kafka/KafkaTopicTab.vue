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
          </div>
        </div>
        <el-table :data="topic?.partitions || []" size="small" border class="kafka-table">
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
              v-model="timestamp"
              size="small"
              type="datetime"
              value-format="x"
              placeholder="From time"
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
          <el-table-column prop="key" label="Key" min-width="160" show-overflow-tooltip />
          <el-table-column prop="value" label="Value" min-width="320" show-overflow-tooltip />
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
    </template>
  </div>
</template>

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
const timestamp = ref<string | undefined>()
const limit = ref(100)
const targetPartitions = ref(1)
const increasing = ref(false)
const sendPartition = ref<number | undefined>()
const sendKey = ref('')
const sendValue = ref('')
const sending = ref(false)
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
  messages.value = await kafkaMessages({
    dataSourceId: connectionId.value,
    topicName: topicName.value,
    partition: partition.value,
    offset: offset.value,
    timestamp: timestamp.value ? Number(timestamp.value) : undefined,
    limit: limit.value
  })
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
  width: 190px;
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
</style>
