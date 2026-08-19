<template>
  <div class="kafka-tab">
    <header class="kafka-header">
      <div>
        <h2>{{ groupId }}</h2>
        <p>{{ connectionName }} · {{ loadedAt || 'not loaded' }}</p>
      </div>
      <div class="header-actions">
        <el-button size="small" @click="openDetailDrawer">
          <el-icon><View /></el-icon>
          {{ translateOr('kafka.consumerDetail', '消费详情') }}
        </el-button>
        <el-button size="small" @click="load">
          <el-icon><Refresh /></el-icon>
          Refresh
        </el-button>
      </div>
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
        <el-table-column prop="lag" label="Lag" min-width="160" sortable>
          <template #default="{ row }">
            <div class="lag-cell">
              <span class="lag-value" :class="row.lag > 0 ? 'lag-value--warn' : 'lag-value--ok'">{{ row.lag }}</span>
              <div class="lag-bar-track">
                <div
                  class="lag-bar-fill"
                  :class="{ 'lag-bar-fill--danger': lagInfo(row).danger }"
                  :style="{ width: lagInfo(row).percent.toFixed(1) + '%' }"
                />
              </div>
            </div>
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

    <!-- Consumer Detail Drawer -->
    <el-drawer
      v-model="drawerVisible"
      :title="translateOr('kafka.consumerDetailTitle', '消费详情') + ' — ' + groupId"
      size="640px"
      direction="rtl"
    >
      <div class="drawer-toolbar">
        <el-button size="small" :loading="drawerLoading" @click="loadDrawerOffsets">
          <el-icon><Refresh /></el-icon>
          {{ translateOr('kafka.refresh', '刷新') }}
        </el-button>
        <el-button size="small" type="warning" @click="openResetOffsetDialog">
          <el-icon><Edit /></el-icon>
          {{ translateOr('kafka.resetOffset', '重置 Offset') }}
        </el-button>
      </div>

      <div v-if="drawerLoading" class="drawer-loading">
        <el-icon class="is-loading"><Loading /></el-icon>
      </div>
      <div v-else>
        <div v-for="topicGroup in drawerTopicGroups" :key="topicGroup.topic" class="topic-group">
          <div class="topic-group-header">
            <span class="topic-group-name">{{ topicGroup.topic }}</span>
            <el-tag size="small" type="info">{{ topicGroup.rows.length }} partitions</el-tag>
          </div>
          <el-table :data="topicGroup.rows" size="small" border class="kafka-table">
            <el-table-column prop="partition" label="Partition" width="90" />
            <el-table-column prop="committedOffset" label="Committed" width="120" />
            <el-table-column prop="logEndOffset" label="End" width="120" />
            <el-table-column label="Lag" min-width="160">
              <template #default="{ row }">
                <div class="lag-cell">
                  <span class="lag-value" :class="row.lag > 0 ? 'lag-value--warn' : 'lag-value--ok'">{{ row.lag }}</span>
                  <div class="lag-bar-track">
                    <div
                      class="lag-bar-fill"
                      :class="{ 'lag-bar-fill--danger': lagInfo(row).danger }"
                      :style="{ width: lagInfo(row).percent.toFixed(1) + '%' }"
                    />
                  </div>
                </div>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </div>
    </el-drawer>

    <!-- Reset Offset Dialog -->
    <el-dialog v-model="resetDialogVisible" :title="translateOr('kafka.resetOffset', '重置 Offset')" width="420px">
      <el-form label-width="100px" label-position="left">
        <el-form-item :label="translateOr('kafka.topic', 'Topic')">
          <el-select v-model="resetForm.topicName" filterable class="full-width">
            <el-option v-for="t in topics" :key="t" :label="t" :value="t" />
          </el-select>
        </el-form-item>
        <el-form-item :label="translateOr('kafka.partition', '分区')">
          <el-select v-model="resetForm.partition" class="full-width">
            <el-option
              v-for="p in partitionsForResetTopic"
              :key="p.partition"
              :label="`Partition ${p.partition} (end: ${p.logEndOffset})`"
              :value="p.partition"
            />
          </el-select>
        </el-form-item>
        <el-form-item :label="translateOr('kafka.newOffset', '新 Offset')">
          <el-input-number v-model="resetForm.offset" :min="0" controls-position="right" style="width: 160px" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="resetDialogVisible = false">{{ translateOr('kafka.cancel', '取消') }}</el-button>
        <el-button type="danger" :loading="resettingOffset" @click="confirmResetOffset">
          {{ translateOr('kafka.reset', '重置') }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Check, Edit, Loading, Refresh, View, WarningFilled } from '@element-plus/icons-vue'
import {
  kafkaConsumerGroupOffsets,
  kafkaConsumerGroups,
  kafkaUpdateOffset,
  type KafkaConsumerGroup,
  type KafkaConsumerGroupOffset,
  type KafkaConsumerMemberAssignment
} from './api'
import { lagBarInfo } from './brokerGraph'
import { useDataSourceStore } from '../../stores/datasource'
import { useTabStore } from '../../stores/tabs'
import { translateOr } from '../../utils/i18nText'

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

// Drawer state
const drawerVisible = ref(false)
const drawerLoading = ref(false)
const drawerOffsets = ref<KafkaConsumerGroupOffset[]>([])

// Reset offset state
const resetDialogVisible = ref(false)
const resettingOffset = ref(false)
const resetForm = reactive({ topicName: '', partition: 0, offset: 0 })

const members = computed(() => groupDetail.value?.members || [])
const topics = computed(() => Array.from(new Set(offsets.value.map(item => item.topic))).sort())
const topicCount = computed(() => topics.value.length)
const totalLag = computed(() => offsets.value.reduce((sum, item) => sum + Number(item.lag || 0), 0))
const maxLag = computed(() => offsets.value.reduce((max, item) => Math.max(max, Number(item.lag || 0)), 0))
const filteredOffsets = computed(() => {
  if (!topicFilter.value) return offsets.value
  return offsets.value.filter(item => item.topic === topicFilter.value)
})

const drawerTopicGroups = computed(() => {
  const topicMap = new Map<string, KafkaConsumerGroupOffset[]>()
  for (const row of drawerOffsets.value) {
    if (!topicMap.has(row.topic)) topicMap.set(row.topic, [])
    topicMap.get(row.topic)!.push(row)
  }
  return Array.from(topicMap.entries()).map(([topic, rows]) => ({ topic, rows }))
})

const partitionsForResetTopic = computed(() => {
  if (!resetForm.topicName) return []
  return (drawerOffsets.value.length ? drawerOffsets.value : offsets.value)
    .filter(o => o.topic === resetForm.topicName)
    .sort((a, b) => a.partition - b.partition)
})

/** lag 比例（0~100）与危险标记，用于条形宽度计算 */
function lagInfo(row: KafkaConsumerGroupOffset) {
  return lagBarInfo(Number(row.lag || 0), Number(row.logEndOffset || 0))
}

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

async function loadDrawerOffsets() {
  if (!connectionId.value || !groupId.value) return
  drawerLoading.value = true
  try {
    drawerOffsets.value = await kafkaConsumerGroupOffsets(connectionId.value, groupId.value)
  } finally {
    drawerLoading.value = false
  }
}

function openDetailDrawer() {
  drawerVisible.value = true
  if (!drawerOffsets.value.length) void loadDrawerOffsets()
}

function openResetOffsetDialog() {
  resetForm.topicName = topics.value[0] || ''
  resetForm.partition = 0
  resetForm.offset = 0
  resetDialogVisible.value = true
}

async function confirmResetOffset() {
  if (!resetForm.topicName) return
  try {
    await ElMessageBox.confirm(
      translateOr('kafka.resetOffsetConfirm', `Reset partition ${resetForm.partition} of topic "${resetForm.topicName}" to offset ${resetForm.offset}? This cannot be undone.`),
      translateOr('kafka.resetOffsetTitle', '确认重置 Offset'),
      { confirmButtonText: translateOr('kafka.reset', '重置'), cancelButtonText: translateOr('kafka.cancel', '取消'), type: 'warning' }
    )
  } catch {
    return
  }
  resettingOffset.value = true
  try {
    await kafkaUpdateOffset({
      dataSourceId: connectionId.value,
      groupId: groupId.value,
      topicName: resetForm.topicName,
      partition: resetForm.partition,
      offset: resetForm.offset
    })
    ElMessage.success(translateOr('kafka.resetOffsetSuccess', 'Offset 重置成功'))
    resetDialogVisible.value = false
    await loadDrawerOffsets()
    await load()
  } catch (e: any) {
    ElMessage.error(e?.message || translateOr('kafka.resetOffsetFailed', 'Offset 重置失败'))
  } finally {
    resettingOffset.value = false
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
  try {
    await ElMessageBox.confirm(
      translateOr('kafka.updateOffsetConfirm', `Update partition ${editingOffset.value.partition} of topic "${editingOffset.value.topic}" to offset ${newOffset.value}?`),
      translateOr('kafka.updateOffsetTitle', '确认修改 Offset'),
      { confirmButtonText: translateOr('kafka.save', '保存'), cancelButtonText: translateOr('kafka.cancel', '取消'), type: 'warning' }
    )
  } catch {
    return
  }
  updatingOffset.value = true
  try {
    await kafkaUpdateOffset({
      dataSourceId: connectionId.value,
      groupId: groupId.value,
      topicName: editingOffset.value.topic,
      partition: editingOffset.value.partition,
      offset: newOffset.value
    })
    ElMessage.success(translateOr('kafka.updateOffsetSuccess', 'Offset 修改成功'))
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

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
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

/* Lag visualization */
.lag-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.lag-value {
  font-size: 12px;
  min-width: 36px;
  text-align: right;
}

.lag-value--warn {
  color: var(--warning);
}

.lag-value--ok {
  color: var(--success);
}

.lag-bar-track {
  flex: 1;
  height: 6px;
  border-radius: 3px;
  background: var(--bg-hover);
  overflow: hidden;
  min-width: 60px;
}

.lag-bar-fill {
  height: 100%;
  border-radius: 3px;
  background: var(--warning);
  transition: width 0.3s ease;
}

.lag-bar-fill--danger {
  background: var(--danger);
}

/* Drawer */
.drawer-toolbar {
  display: flex;
  gap: 8px;
  margin-bottom: 16px;
}

.drawer-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 120px;
  color: var(--text-muted);
}

.topic-group {
  margin-bottom: 20px;
}

.topic-group-header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}

.topic-group-name {
  font-weight: 650;
  font-size: 13px;
  color: var(--text-primary);
}

.full-width {
  width: 100%;
}
</style>
