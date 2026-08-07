<template>
  <div class="kafka-tab">
    <header class="kafka-header">
      <div>
        <h2>{{ groupId }}</h2>
        <p>{{ connectionName }} · {{ loadedAt || 'not loaded' }}</p>
      </div>
      <el-button size="small" @click="load">
        <el-icon><Refresh /></el-icon>
        Refresh
      </el-button>
    </header>

    <div v-if="status === 'loading'" class="kafka-state">
      <el-icon class="is-loading"><Loading /></el-icon>
      <span>Loading consumer group...</span>
    </div>
    <div v-else-if="status === 'error'" class="kafka-state is-error">
      <el-icon><WarningFilled /></el-icon>
      <span>{{ errorMsg }}</span>
    </div>
    <template v-else>
      <section class="kafka-metrics">
        <div class="kafka-metric">
          <span>State</span>
          <strong>{{ groupDetail?.state || '-' }}</strong>
        </div>
        <div class="kafka-metric">
          <span>Members</span>
          <strong>{{ members.length }}</strong>
        </div>
        <div class="kafka-metric">
          <span>Partitions</span>
          <strong>{{ offsets.length }}</strong>
        </div>
        <div class="kafka-metric">
          <span>Topics</span>
          <strong>{{ topicCount }}</strong>
        </div>
        <div class="kafka-metric">
          <span>Total Lag</span>
          <strong>{{ totalLag }}</strong>
        </div>
        <div class="kafka-metric">
          <span>Max Lag</span>
          <strong>{{ maxLag }}</strong>
        </div>
        <div class="kafka-metric">
          <span>Assignor</span>
          <strong>{{ groupDetail?.partitionAssignor || '-' }}</strong>
        </div>
      </section>

      <section class="kafka-section">
        <div class="section-head">
          <h3>Clients</h3>
        </div>
        <el-table v-if="members.length" :data="members" size="small" border class="kafka-table">
          <el-table-column prop="memberId" label="Member ID" min-width="220" show-overflow-tooltip />
          <el-table-column prop="clientId" label="Client ID" min-width="180" show-overflow-tooltip />
          <el-table-column prop="host" label="Host" min-width="140" show-overflow-tooltip />
          <el-table-column prop="groupInstanceId" label="Instance ID" min-width="160" show-overflow-tooltip />
          <el-table-column label="Assignments" min-width="320">
            <template #default="{ row }">
              <div class="assignment-list">
                <el-tag v-for="item in visibleAssignments(row.assignments)" :key="assignmentKey(item)" size="small">
                  {{ assignmentLabel(item) }}
                </el-tag>
                <el-tag v-if="assignmentOverflow(row.assignments) > 0" size="small" type="info">
                  +{{ assignmentOverflow(row.assignments) }}
                </el-tag>
              </div>
            </template>
          </el-table-column>
        </el-table>
        <el-empty v-else :image-size="72" description="No active clients" />
      </section>

      <section class="kafka-section">
        <div class="section-head">
          <h3>Offsets</h3>
          <el-select v-model="topicFilter" size="small" clearable filterable placeholder="Topic" class="topic-filter">
            <el-option v-for="topic in topics" :key="topic" :label="topic" :value="topic" />
          </el-select>
        </div>
      </section>

      <el-table :data="filteredOffsets" size="small" border class="kafka-table">
        <el-table-column prop="topic" label="Topic" min-width="180" show-overflow-tooltip />
        <el-table-column prop="partition" label="Partition" width="100" />
        <el-table-column prop="committedOffset" label="Committed" width="130" />
        <el-table-column prop="logEndOffset" label="End" width="130" />
        <el-table-column prop="lag" label="Lag" width="120" sortable>
          <template #default="{ row }">
            <el-tag :type="row.lag > 0 ? 'warning' : 'success'" size="small">{{ row.lag }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="metadata" label="Metadata" min-width="180" show-overflow-tooltip />
        <el-table-column label="Action" width="130" fixed="right">
          <template #default="{ row }">
            <el-button size="small" @click="openOffsetDialog(row)">
              <el-icon><Edit /></el-icon>
              Edit
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <el-dialog v-model="offsetDialogVisible" title="Update Offset" width="420px">
        <el-form label-width="96px" label-position="left">
          <el-form-item label="Topic">
            <el-input :model-value="editingOffset?.topic || ''" disabled />
          </el-form-item>
          <el-form-item label="Partition">
            <el-input :model-value="String(editingOffset?.partition ?? '')" disabled />
          </el-form-item>
          <el-form-item label="End Offset">
            <el-input :model-value="String(editingOffset?.logEndOffset ?? '')" disabled />
          </el-form-item>
          <el-form-item label="New Offset">
            <el-input-number v-model="newOffset" :min="0" :max="editingOffset?.logEndOffset ?? undefined" controls-position="right" />
          </el-form-item>
        </el-form>
        <template #footer>
          <el-button @click="offsetDialogVisible = false">Cancel</el-button>
          <el-button type="primary" :loading="updatingOffset" @click="updateOffset">
            <el-icon><Check /></el-icon>
            Save
          </el-button>
        </template>
      </el-dialog>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Check, Edit, Loading, Refresh, WarningFilled } from '@element-plus/icons-vue'
import {
  kafkaConsumerGroupOffsets,
  kafkaConsumerGroups,
  kafkaUpdateOffset,
  type KafkaConsumerGroup,
  type KafkaConsumerGroupOffset,
  type KafkaConsumerMemberAssignment
} from './api'
import { useDataSourceStore } from '../../stores/datasource'
import { useTabStore } from '../../stores/tabs'

const props = defineProps<{ tabId: string }>()

const tabStore = useTabStore()
const dsStore = useDataSourceStore()
const tab = computed(() => tabStore.tabs.find(t => t.id === props.tabId))
const info = computed(() => tab.value?.kafkaInfo)
const connectionId = computed(() => Number(tab.value?.connectionId || 0))
const groupId = computed(() => info.value?.groupId || tab.value?.title || '')
const connectionName = computed(() => dsStore.dataSourceList.find(ds => Number(ds.id) === connectionId.value)?.name || 'Kafka')

const status = ref<'loading' | 'loaded' | 'error'>('loading')
const errorMsg = ref('')
const loadedAt = ref('')
const offsets = ref<KafkaConsumerGroupOffset[]>([])
const groupDetail = ref<KafkaConsumerGroup | null>(null)
const topicFilter = ref('')
const offsetDialogVisible = ref(false)
const updatingOffset = ref(false)
const editingOffset = ref<KafkaConsumerGroupOffset | null>(null)
const newOffset = ref(0)
const members = computed(() => groupDetail.value?.members || [])
const topics = computed(() => Array.from(new Set(offsets.value.map(item => item.topic))).sort())
const topicCount = computed(() => topics.value.length)
const totalLag = computed(() => offsets.value.reduce((sum, item) => sum + Number(item.lag || 0), 0))
const maxLag = computed(() => offsets.value.reduce((max, item) => Math.max(max, Number(item.lag || 0)), 0))
const filteredOffsets = computed(() => {
  if (!topicFilter.value) return offsets.value
  return offsets.value.filter(item => item.topic === topicFilter.value)
})

async function load() {
  if (!connectionId.value || !groupId.value) return
  status.value = 'loading'
  errorMsg.value = ''
  try {
    const [offsetRows, groups] = await Promise.all([
      kafkaConsumerGroupOffsets(connectionId.value, groupId.value),
      kafkaConsumerGroups(connectionId.value)
    ])
    offsets.value = offsetRows
    groupDetail.value = groups.find(item => item.groupId === groupId.value) || null
    loadedAt.value = new Date().toLocaleTimeString()
    status.value = 'loaded'
  } catch (e: any) {
    status.value = 'error'
    errorMsg.value = e?.message || 'Load Kafka consumer group failed'
  }
}

function visibleAssignments(assignments?: KafkaConsumerMemberAssignment[]) {
  return (assignments || []).slice(0, 8)
}

function assignmentOverflow(assignments?: KafkaConsumerMemberAssignment[]) {
  return Math.max(0, (assignments?.length || 0) - 8)
}

function assignmentKey(item: KafkaConsumerMemberAssignment) {
  return `${item.topic}-${item.partition}`
}

function assignmentLabel(item: KafkaConsumerMemberAssignment) {
  return `${item.topic}:${item.partition}`
}

function openOffsetDialog(row: KafkaConsumerGroupOffset) {
  editingOffset.value = row
  newOffset.value = Number(row.committedOffset || 0)
  offsetDialogVisible.value = true
}

async function updateOffset() {
  if (!connectionId.value || !groupId.value || !editingOffset.value) return
  updatingOffset.value = true
  try {
    await kafkaUpdateOffset({
      dataSourceId: connectionId.value,
      groupId: groupId.value,
      topicName: editingOffset.value.topic,
      partition: editingOffset.value.partition,
      offset: newOffset.value
    })
    ElMessage.success('Offset updated')
    offsetDialogVisible.value = false
    await load()
  } finally {
    updatingOffset.value = false
  }
}

onMounted(load)
watch([connectionId, groupId], load)
</script>

<style scoped>
.kafka-tab {
  height: 100%;
  padding: 16px;
  overflow: auto;
  background: var(--bg-app);
  color: var(--text-primary);
}

.kafka-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px;
}

.kafka-header h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
}

.kafka-header p {
  margin: 4px 0 0;
  color: var(--text-muted);
  font-size: 12px;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.section-head h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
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
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}

.kafka-metric {
  padding: 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-panel);
}

.kafka-section {
  padding: 12px;
  margin-bottom: 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-panel);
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

.kafka-table {
  width: 100%;
}

.assignment-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.topic-filter {
  width: 220px;
}
</style>
