<template>
  <div class="mock-generator">
    <el-tabs v-model="activeTab">
      <el-tab-pane label="数据生成" name="list">
        <div class="gen-config">
          <el-form label-width="80px" size="small" inline class="tool-toolbar-form gen-toolbar">
            <el-form-item label="数据源">
              <el-select v-model="selectedDsId" placeholder="选择数据源" filterable :teleported="false" class="gen-control gen-control--source" @change="onDsChange">
                <el-option v-for="ds in dsStore.dataSourceList" :key="ds.id" :label="ds.name + ' (' + ds.dbType + ')'" :value="ds.id" />
              </el-select>
            </el-form-item>
            <el-form-item label="数据库">
              <el-select v-model="selectedDb" placeholder="选择数据库" filterable :teleported="false" class="gen-control gen-control--medium" :disabled="!selectedDsId" :loading="dbLoading" @change="onDbChange">
                <el-option v-for="db in dbOptions" :key="db" :label="db" :value="db" />
              </el-select>
            </el-form-item>
            <el-form-item label="目标表">
              <el-select v-model="selectedTable" placeholder="选择表" filterable :teleported="false" class="gen-control gen-control--medium" :disabled="!selectedDb" :loading="tableLoading" @change="onTableChange">
                <el-option v-for="t in tableOptions" :key="t" :label="t" :value="t" />
              </el-select>
            </el-form-item>
            <el-form-item label="生成行数">
              <el-input-number v-model="rowCount" :min="1" :max="10000000" :step="10000" class="gen-number gen-number--rows" />
            </el-form-item>
            <el-form-item label="单批条数">
              <el-input-number v-model="batchSize" :min="1" :max="10000" :step="100" class="gen-number gen-number--rows" />
            </el-form-item>
            <el-form-item label="空值比例">
              <el-input-number v-model="nullPct" :min="0" :max="50" class="gen-number gen-number--percentage" />
              <span class="gen-unit">%</span>
            </el-form-item>
            <el-form-item label="错误处理">
              <el-select v-model="errorStrategy" :teleported="false" class="gen-control gen-control--medium">
                <el-option label="遇错停止" value="STOP_ON_ERROR" />
                <el-option label="跳过错误行继续" value="CONTINUE_ON_ERROR" />
              </el-select>
            </el-form-item>
            <el-form-item v-if="errorStrategy === 'CONTINUE_ON_ERROR'" label="错误上限">
              <el-input-number v-model="maxErrorRows" :min="1" :max="10000" :step="10" class="gen-number gen-number--rows" />
            </el-form-item>
            <el-form-item>
              <el-button type="primary" size="small" :loading="previewLoading" :disabled="!selectedTable || !rules.length" @click="doPreview">预览数据</el-button>
              <el-button type="success" size="small" :loading="execLoading" :disabled="!selectedTable || !rules.length" @click="doExecute">生成并插入</el-button>
            </el-form-item>
          </el-form>
        </div>
        <div v-if="currentTask" class="gen-task">
          <div class="task-head">
            <div>
              <div class="task-title">{{ currentTask.tableName || selectedTable || '数据生成任务' }}</div>
              <div class="task-id">{{ currentTask.taskId }}</div>
            </div>
            <el-tag :type="taskStatusType(currentTask.status)" size="small">{{ taskStatusText(currentTask.status) }}</el-tag>
          </div>
          <el-progress :percentage="currentTask.progress || 0" />
          <div class="task-meta">
            <span>{{ formatNumber(currentTask.insertedRows) }} / {{ formatNumber(currentTask.totalRows) }} 行</span>
            <span v-if="currentTask.skippedRows" class="task-message">跳过 {{ formatNumber(currentTask.skippedRows) }} 行</span>
            <span class="task-message">{{ taskMessage(currentTask) }}</span>
          </div>
          <div v-if="currentTask.errorSamples?.length" class="task-errors">
            <div v-for="sample in currentTask.errorSamples" :key="sample">{{ sample }}</div>
          </div>
          <div class="task-actions">
            <el-button v-if="isTaskRunning" size="small" @click="cancelCurrentTask">取消任务</el-button>
          </div>
        </div>
        <div ref="taskListSection" class="gen-task-list">
          <div class="task-list-head">
            <span>当前任务</span>
            <el-button size="small" :loading="taskListLoading" @click="loadTaskList(true)">刷新</el-button>
          </div>
          <el-alert
            v-if="taskListUnsupported"
            type="warning"
            :closable="false"
            show-icon
            :title="'\u5f53\u524d\u540e\u7aef\u6682\u4e0d\u652f\u6301\u4efb\u52a1\u5217\u8868\uff0c\u8bf7\u91cd\u542f\u540e\u7aef\u670d\u52a1\u540e\u518d\u67e5\u770b\u540e\u53f0\u4efb\u52a1'"
          />
          <el-table v-else-if="taskList.length" :data="taskList" size="small" stripe>
            <el-table-column prop="tableName" label="目标表" min-width="160" />
            <el-table-column label="状态" width="100">
              <template #default="{ row }">
                <el-tag :type="taskStatusType(row.status)" size="small">{{ taskStatusText(row.status) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="进度" min-width="220">
              <template #default="{ row }">
                <el-progress :percentage="row.progress || 0" :show-text="false" />
                <div class="task-list-progress">
                  {{ formatNumber(row.insertedRows) }} / {{ formatNumber(row.totalRows) }} 行
                  <span v-if="row.skippedRows">，跳过 {{ formatNumber(row.skippedRows) }} 行</span>
                </div>
              </template>
            </el-table-column>
            <el-table-column prop="message" label="消息" min-width="180" show-overflow-tooltip />
            <el-table-column label="操作" width="170">
              <template #default="{ row }">
                <el-button size="small" text @click="focusTask(row)">查看</el-button>
                <el-button v-if="isRunningStatus(row.status)" size="small" text type="danger" @click="cancelTaskFromList(row)">取消</el-button>
                <el-button
                  size="small"
                  text
                  type="danger"
                  :aria-label="`删除任务 ${row.taskId}`"
                  :disabled="isRunningStatus(row.status)"
                  @click="deleteTaskFromList(row)"
                >删除</el-button>
              </template>
            </el-table-column>
          </el-table>
          <div v-else class="task-list-empty">暂无后台任务</div>
        </div>
        <div class="gen-body">
          <div class="gen-rules">
            <div class="panel-title" style="display:flex;justify-content:space-between;align-items:center">
              <span>列生成规则</span>
              <el-button
                v-if="selectedTable"
                type="warning"
                size="small"
                :loading="aiInferLoading"
                :disabled="rulesLoading"
                @click="onAiInferRules"
              >
                🤖 AI推断规则
              </el-button>
            </div>
            <el-table :data="rules" stripe size="small" v-loading="rulesLoading">
              <el-table-column prop="columnName" label="列名" width="130" />
              <el-table-column label="规则" width="160">
                <template #default="{ row }">
                  <el-select v-model="row.ruleType" size="small" style="width:150px">
                    <el-option v-for="r in RULE_TYPES" :key="r.value" :label="r.label" :value="r.value" />
                  </el-select>
                </template>
              </el-table-column>
              <el-table-column label="参数" min-width="200">
                <template #default="{ row }">
                  <template v-if="row.ruleType === 'RANDOM_INT' || row.ruleType === 'RANDOM_DECIMAL'">
                    <el-input v-model="row.params.min" size="small" placeholder="最小值" style="width:80px" />
                    <span style="margin:0 4px">~</span>
                    <el-input v-model="row.params.max" size="small" placeholder="最大值" style="width:80px" />
                  </template>
                  <template v-else-if="row.ruleType === 'RANDOM_DATE' || row.ruleType === 'RANDOM_DATETIME'">
                    <el-input v-model="row.params.min" size="small" placeholder="开始日期" style="width:100px" />
                    <span style="margin:0 4px">~</span>
                    <el-input v-model="row.params.max" size="small" placeholder="结束日期" style="width:100px" />
                  </template>
                  <template v-else-if="row.ruleType === 'DICTIONARY'">
                    <el-input v-model="row.params.values" size="small" placeholder="逗号分隔的值" style="width:200px" />
                  </template>
                  <template v-else-if="row.ruleType === 'FIXED'">
                    <el-input v-model="row.params.value" size="small" placeholder="固定值" style="width:160px" />
                  </template>
                  <template v-else-if="row.ruleType === 'SEQUENCE'">
                    <el-input v-model="row.params.start" size="small" placeholder="起始值" style="width:100px" />
                  </template>
                  <span v-else-if="row.ruleType === 'SKIP'" style="color:var(--text-muted);font-size:12px">跳过（自增/主键）</span>
                </template>
              </el-table-column>
            </el-table>
          </div>
          <div class="gen-preview">
            <div class="panel-title">预览（前 10 行）</div>
            <el-table v-if="previewRows.length" :data="previewRows" stripe size="small" border>
              <el-table-column v-for="col in previewCols" :key="col" :prop="col" :label="col" min-width="120" />
            </el-table>
            <el-empty v-else description="点击「预览数据」查看生成效果" />
          </div>
        </div>
      </el-tab-pane>
      <el-tab-pane label="使用记录" name="records">
        <ToolUsageRecordList fixed-tool-type="DATA_GENERATOR" />
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useDataSourceStore } from '../../stores/datasource'
import { getDatabases, getTables, getTableDetail } from '../../api/metadata'
import { isRelationalToolUnsupportedDbType, relationalToolUnsupportedMessage } from '../../utils/dbTypeGuards'
import {
  inferRules,
  previewData,
  createGenerateTask,
  listGenerateTasks,
  getGenerateTask,
  cancelGenerateTask,
  deleteGenerateTask,
  type ColumnRule,
  type DataGeneratorTask,
  type DataGeneratorTaskStatus
} from '../../api/data-generator'
import { inferGeneratorRules } from '../../api/ai'
import { publishAppNotification } from '../../notifications/events'
import ToolUsageRecordList from './ToolUsageRecordList.vue'

type DataGeneratorInitialAction = 'open' | 'quick-10' | 'quick-100' | 'last-rules' | 'tasks'

const props = withDefaults(defineProps<{
  initialDataSourceId?: number
  initialDatabase?: string
  initialSchemaName?: string
  initialTable?: string
  initialAction?: DataGeneratorInitialAction
}>(), {
  initialAction: 'open'
})

const activeTab = ref('list')

const RULE_TYPES = [
  { value: 'RANDOM_NAME', label: '随机姓名' },
  { value: 'RANDOM_EMAIL', label: '随机邮箱' },
  { value: 'RANDOM_PHONE', label: '随机手机号' },
  { value: 'RANDOM_INT', label: '随机整数' },
  { value: 'RANDOM_DECIMAL', label: '随机小数' },
  { value: 'RANDOM_DATE', label: '随机日期' },
  { value: 'RANDOM_DATETIME', label: '随机时间' },
  { value: 'DICTIONARY', label: '字典随机' },
  { value: 'UUID', label: 'UUID' },
  { value: 'SEQUENCE', label: '序列递增' },
  { value: 'FIXED', label: '固定值' },
  { value: 'BOOLEAN', label: '布尔值(0/1)' },
  { value: 'SKIP', label: '跳过' },
]

const dsStore = useDataSourceStore()
const selectedDsId = ref<number | null>(null)
const selectedDataSource = computed(() => dsStore.dataSourceList.find(ds => ds.id === selectedDsId.value))
const selectedDb = ref('')
const selectedSchema = ref('')
const selectedTable = ref('')
const dbOptions = ref<string[]>([])
const tableOptions = ref<string[]>([])
const dbLoading = ref(false)
const tableLoading = ref(false)
const rulesLoading = ref(false)
const previewLoading = ref(false)
const execLoading = ref(false)
const aiInferLoading = ref(false)
const rowCount = ref(1000)
const batchSize = ref(500)
const nullPct = ref(5)
const errorStrategy = ref<'STOP_ON_ERROR' | 'CONTINUE_ON_ERROR'>('STOP_ON_ERROR')
const maxErrorRows = ref(100)
const rules = ref<ColumnRule[]>([])
const previewRows = ref<Record<string, unknown>[]>([])
const previewCols = computed(() => previewRows.value.length ? Object.keys(previewRows.value[0]) : [])
const currentTask = ref<DataGeneratorTask | null>(null)
const taskList = ref<DataGeneratorTask[]>([])
const taskListLoading = ref(false)
const taskListUnsupported = ref(false)
const taskListSection = ref<HTMLElement | null>(null)
const initialActionHandled = ref(false)
const isTaskRunning = computed(() => currentTask.value ? isRunningStatus(currentTask.value.status) : false)
let taskPollTimer: ReturnType<typeof setInterval> | null = null
let taskListPollTimer: ReturnType<typeof setInterval> | null = null

async function onDsChange(id: number) {
  selectedDb.value = ''
  selectedTable.value = ''
  dbOptions.value = []
  tableOptions.value = []
  rules.value = []
  previewRows.value = []
  if (!id) return
  const ds = dsStore.dataSourceList.find(d => d.id === id)
  if (isRelationalToolUnsupportedDbType(ds?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(ds?.dbType))
    return
  }
  dbLoading.value = true
  try {
    const res = await getDatabases(id)
    dbOptions.value = (res as any)?.data ?? (res as any) ?? []
  } catch { dbOptions.value = [] }
  dbLoading.value = false
}

async function onDbChange() {
  selectedTable.value = ''
  tableOptions.value = []
  rules.value = []
  previewRows.value = []
  if (!selectedDsId.value || !selectedDb.value) return
  if (isRelationalToolUnsupportedDbType(selectedDataSource.value?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(selectedDataSource.value?.dbType))
    return
  }
  tableLoading.value = true
  try {
    const res = await getTables(selectedDsId.value, selectedDb.value, selectedSchema.value || undefined)
    tableOptions.value = (res as any)?.data ?? (res as any) ?? []
  } catch { tableOptions.value = [] }
  tableLoading.value = false
}

async function onTableChange() {
  rules.value = []
  previewRows.value = []
  if (!selectedDsId.value || !selectedTable.value) return
  if (isRelationalToolUnsupportedDbType(selectedDataSource.value?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(selectedDataSource.value?.dbType))
    return
  }
  rulesLoading.value = true
  try {
    const res = await inferRules(selectedDsId.value, selectedTable.value, selectedDb.value, selectedSchema.value || undefined)
    const data = (res as any)?.data ?? (res as any) ?? []
    rules.value = data.map((r: ColumnRule) => ({ ...r, params: r.params ?? {} }))
  } catch (e: any) {
    ElMessage.error(e?.message || '加载规则失败')
  }
  rulesLoading.value = false
}

interface SavedGeneratorPlan {
  rowCount: number
  batchSize: number
  nullPct: number
  errorStrategy: 'STOP_ON_ERROR' | 'CONTINUE_ON_ERROR'
  maxErrorRows: number
  rules: ColumnRule[]
}

function generatorPlanStorageKey() {
  if (!selectedDsId.value || !selectedDb.value || !selectedTable.value) return ''
  return [
    'magicdb:data-generator:last-plan:v1',
    selectedDsId.value,
    selectedDb.value,
    selectedSchema.value || '-',
    selectedTable.value,
  ].join(':')
}

function saveLastPlan() {
  const key = generatorPlanStorageKey()
  if (!key) return
  const plan: SavedGeneratorPlan = {
    rowCount: rowCount.value,
    batchSize: batchSize.value,
    nullPct: nullPct.value,
    errorStrategy: errorStrategy.value,
    maxErrorRows: maxErrorRows.value,
    rules: rules.value.map(rule => ({ ...rule, params: { ...(rule.params || {}) } })),
  }
  localStorage.setItem(key, JSON.stringify(plan))
}

function restoreLastPlan() {
  const key = generatorPlanStorageKey()
  if (!key) return false
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return false
    const plan = JSON.parse(raw) as Partial<SavedGeneratorPlan>
    if (!Array.isArray(plan.rules) || !plan.rules.length) return false
    const inferredColumns = new Set(rules.value.map(rule => rule.columnName))
    const restoredRules = plan.rules.filter(rule => inferredColumns.has(rule.columnName))
    if (!restoredRules.length) return false
    rules.value = rules.value.map(rule => {
      const saved = restoredRules.find(item => item.columnName === rule.columnName)
      return saved ? { ...rule, ...saved, params: { ...(saved.params || {}) } } : rule
    })
    rowCount.value = Math.max(1, Number(plan.rowCount) || rowCount.value)
    batchSize.value = Math.max(1, Number(plan.batchSize) || batchSize.value)
    nullPct.value = Math.max(0, Number(plan.nullPct) || 0)
    errorStrategy.value = plan.errorStrategy === 'CONTINUE_ON_ERROR' ? 'CONTINUE_ON_ERROR' : 'STOP_ON_ERROR'
    maxErrorRows.value = Math.max(1, Number(plan.maxErrorRows) || maxErrorRows.value)
    return true
  } catch {
    localStorage.removeItem(key)
    return false
  }
}

async function applyInitialAction() {
  if (initialActionHandled.value) return
  initialActionHandled.value = true
  if (props.initialAction === 'tasks') {
    activeTab.value = 'list'
    await nextTick()
    taskListSection.value?.scrollIntoView({ block: 'start' })
    return
  }
  // 不要求 rules 非空：规则推断走外部 AI（/api/ai/infer-generator-rules），
  // 间歇不可用或返回空时不能挡住快速生成 —— 后端 validateRules 会按表结构
  // 重新推断并修正规则（2026-09-08 实测空规则也能正确生成）。
  if (!selectedTable.value || props.initialAction === 'open') return
  if (props.initialAction === 'quick-10') rowCount.value = 10
  if (props.initialAction === 'quick-100') rowCount.value = 100
  if (props.initialAction === 'last-rules' && !restoreLastPlan()) {
    ElMessage.warning('当前表还没有可复用的上次生成规则')
    return
  }
  await doExecute()
}

async function connectInitialContext() {
  if (!props.initialDataSourceId) return
  if (!dsStore.dataSourceList.length) await dsStore.fetchDataSources()
  selectedDsId.value = props.initialDataSourceId
  if (isRelationalToolUnsupportedDbType(selectedDataSource.value?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(selectedDataSource.value?.dbType))
    return
  }
  if (!props.initialDatabase) {
    await onDsChange(props.initialDataSourceId)
    await applyInitialAction()
    return
  }
  selectedDb.value = props.initialDatabase
  selectedSchema.value = props.initialSchemaName || ''
  await onDbChange()
  if (props.initialTable && tableOptions.value.includes(props.initialTable)) {
    selectedTable.value = props.initialTable
    const quickAction = props.initialAction === 'quick-10' || props.initialAction === 'quick-100'
    if (quickAction) {
      // 快捷生成不等 AI 规则推断（外部模型间歇慢/不可用会让确认框迟迟不弹，
      // 2026-09-08 实测）；后端 validateRules 会按表结构自推。推断结果仅回显。
      await applyInitialAction()
      void onTableChange()
      return
    }
    await onTableChange()
  }
  await applyInitialAction()
}

async function doPreview() {
  if (!selectedDsId.value || !selectedTable.value) return
  if (isRelationalToolUnsupportedDbType(selectedDataSource.value?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(selectedDataSource.value?.dbType))
    return
  }
  previewLoading.value = true
  try {
    const res = await previewData({
      dataSourceId: selectedDsId.value!,
      databaseName: selectedDb.value,
      schemaName: selectedSchema.value || undefined,
      tableName: selectedTable.value,
      rowCount: rowCount.value,
      nullPct: nullPct.value,
      batchSize: batchSize.value,
      rules: rules.value,
      errorStrategy: errorStrategy.value,
      maxErrorRows: maxErrorRows.value
    })
    previewRows.value = (res as any)?.data ?? (res as any) ?? []
  } catch (e: any) {
    ElMessage.error(e?.message || '预览失败')
  }
  previewLoading.value = false
}

async function onAiInferRules() {
  if (!selectedDsId.value || !selectedTable.value) return
  if (isRelationalToolUnsupportedDbType(selectedDataSource.value?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(selectedDataSource.value?.dbType))
    return
  }
  aiInferLoading.value = true
  try {
    const detailRes = await getTableDetail(selectedDsId.value, selectedTable.value, selectedDb.value, selectedSchema.value || undefined)
    const detail = (detailRes as any)?.data ?? (detailRes as any)
    const columns = (detail?.columns ?? []).map((c: any) => ({
      name: c.columnName,
      dataType: c.dataType,
      comment: c.columnComment,
      nullable: c.nullable
    }))
    if (!columns.length) {
      ElMessage.warning('未获取到列信息')
      return
    }
    const ds = dsStore.dataSourceList.find(d => d.id === selectedDsId.value)
    const dbType = ds?.dbType
    const aiRes = await inferGeneratorRules({
      tableName: selectedTable.value,
      dbType,
      columns
    })
    const aiRules = (aiRes as any)?.data?.rules ?? (aiRes as any)?.rules ?? []
    if (!aiRules.length) {
      ElMessage.warning('AI 未返回生成规则')
      return
    }
    if (rules.value.length) {
      rules.value = rules.value.map((r: ColumnRule) => {
        const aiRule = aiRules.find((ar: any) => ar.columnName === r.columnName)
        if (!aiRule) return r
        return {
          ...r,
          ruleType: aiRule.ruleType,
          params: aiRule.params ? (typeof aiRule.params === 'string' ? JSON.parse(aiRule.params) : aiRule.params) : {}
        }
      })
    } else {
      rules.value = aiRules.map((ar: any) => ({
        columnName: ar.columnName,
        ruleType: ar.ruleType,
        params: ar.params ? (typeof ar.params === 'string' ? JSON.parse(ar.params) : ar.params) : {}
      }))
    }
    ElMessage.success('AI 已推断 ' + aiRules.length + ' 条规则')
  } catch (e: any) {
    ElMessage.error(e?.message || 'AI 推断失败')
  } finally {
    aiInferLoading.value = false
  }
}

async function doExecute() {
  if (!selectedDsId.value || !selectedTable.value) return
  if (isTaskRunning.value) return
  if (isRelationalToolUnsupportedDbType(selectedDataSource.value?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(selectedDataSource.value?.dbType))
    return
  }
  try {
    await ElMessageBox.confirm('确认向 ' + selectedTable.value + ' 插入 ' + rowCount.value + ' 行数据？', '确认生成', { type: 'warning' })
  } catch { return }
  execLoading.value = true
  try {
    const created = await createGenerateTask({
      dataSourceId: selectedDsId.value!,
      databaseName: selectedDb.value,
      schemaName: selectedSchema.value || undefined,
      tableName: selectedTable.value,
      rowCount: rowCount.value,
      nullPct: nullPct.value,
      batchSize: batchSize.value,
      rules: rules.value,
      errorStrategy: errorStrategy.value,
      maxErrorRows: maxErrorRows.value
    })
    currentTask.value = created
    saveLastPlan()
    upsertTask(created)
    startTaskPolling(created.taskId)

    publishAppNotification({
      id: `data-generator-${created.taskId}`,
      dedupeKey: `data-generator-${created.taskId}`,
      kind: 'task',
      level: 'info',
      status: created.status === 'PENDING' ? 'pending' : 'running',
      title: '数据生成任务已创建',
      message: `正在向 ${selectedTable.value} 生成 ${rowCount.value.toLocaleString('zh-CN')} 行数据`,
      action: { type: 'open-tool', toolId: 'data-generator', label: '查看任务' },
      metadata: { taskId: created.taskId, tableName: selectedTable.value, rowCount: rowCount.value }
    })

    ElMessage.success('数据生成任务已创建')
  } catch (e: any) {
    ElMessage.error(e?.message || '创建数据生成任务失败')
  } finally {
    execLoading.value = false
  }
}

function isRunningStatus(status: DataGeneratorTaskStatus) {
  return ['PENDING', 'RUNNING'].includes(status)
}

async function loadTaskList(showError = false) {
  if (taskListUnsupported.value && !showError) return
  taskListLoading.value = true
  try {
    const res = await listGenerateTasks()
    taskListUnsupported.value = false
    taskList.value = (res as any)?.data ?? (res as any) ?? []
    if (currentTask.value) {
      const latest = taskList.value.find(task => task.taskId === currentTask.value?.taskId)
      if (latest) currentTask.value = latest
    }
  } catch (e: any) {
    if (isUnsupportedTaskListError(e)) {
      taskListUnsupported.value = true
      stopTaskListPolling()
      if (showError) ElMessage.warning('当前后端暂不支持任务列表，请重启后端服务')
      return
    }
    if (showError) ElMessage.error(e?.message || '加载任务列表失败')
  } finally {
    taskListLoading.value = false
  }
}

function isUnsupportedTaskListError(error: any) {
  const status = error?.response?.status
  const message = String(error?.response?.data?.message || error?.message || '')
  return status === 405 || message.includes('\u4e0d\u652f\u6301\u7684\u8bf7\u6c42\u65b9\u6cd5') || message.includes('Request method')
}

function startTaskListPolling() {
  stopTaskListPolling()
  taskListPollTimer = setInterval(() => {
    loadTaskList()
  }, 3000)
}

function stopTaskListPolling() {
  if (taskListPollTimer) clearInterval(taskListPollTimer)
  taskListPollTimer = null
}

function upsertTask(task: DataGeneratorTask) {
  const index = taskList.value.findIndex(item => item.taskId === task.taskId)
  if (index >= 0) {
    taskList.value[index] = task
  } else {
    taskList.value = [task, ...taskList.value]
  }
}

function focusTask(task: DataGeneratorTask) {
  currentTask.value = task
  if (isRunningStatus(task.status)) startTaskPolling(task.taskId)
}

async function cancelTaskFromList(task: DataGeneratorTask) {
  try {
    const cancelled = await cancelGenerateTask(task.taskId)
    upsertTask(cancelled)
    if (currentTask.value?.taskId === task.taskId) currentTask.value = cancelled
    if (cancelled.status === 'CANCELLED') {
      ElMessage.info('数据生成任务已取消')
    } else {
      ElMessage.info('已提交取消请求')
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '取消任务失败')
  }
}

async function deleteTaskFromList(task: DataGeneratorTask) {
  if (isRunningStatus(task.status)) return
  try {
    await ElMessageBox.confirm(
      `确认删除数据生成任务「${task.tableName || task.taskId}」？`,
      '删除数据生成任务',
      {
        type: 'warning',
        confirmButtonText: '删除',
        cancelButtonText: '取消'
      }
    )
    await deleteGenerateTask(task.taskId)
    taskList.value = taskList.value.filter(item => item.taskId !== task.taskId)
    if (currentTask.value?.taskId === task.taskId) {
      stopTaskPolling()
      currentTask.value = null
    }
    ElMessage.success('数据生成任务已删除')
  } catch (e: any) {
    if (e !== 'cancel' && e !== 'close') {
      ElMessage.error(e?.message || '删除数据生成任务失败')
    }
  }
}

function startTaskPolling(taskId: string) {
  stopTaskPolling()
  taskPollTimer = setInterval(async () => {
    try {
      const latest = await getGenerateTask(taskId)
      currentTask.value = latest
      upsertTask(latest)
      if (['SUCCESS', 'PARTIAL_SUCCESS', 'FAILED', 'CANCELLED'].includes(latest.status)) {
        stopTaskPolling()

        const notificationId = `data-generator-${taskId}`
        if (latest.status === 'SUCCESS') {
          publishAppNotification({
            id: notificationId,
            dedupeKey: notificationId,
            kind: 'task',
            level: 'success',
            status: 'completed',
            title: '数据生成已完成',
            message: `成功插入 ${formatNumber(latest.insertedRows)} 行数据`,
            action: { type: 'open-tool', toolId: 'data-generator', label: '查看任务' },
            metadata: { taskId, insertedRows: latest.insertedRows }
          })
          ElMessage.success('成功插入 ' + formatNumber(latest.insertedRows) + ' 行数据')
        } else if (latest.status === 'PARTIAL_SUCCESS') {
          publishAppNotification({
            id: notificationId,
            dedupeKey: notificationId,
            kind: 'task',
            level: 'warning',
            status: 'completed',
            title: '数据生成部分成功',
            message: `已插入 ${formatNumber(latest.insertedRows)} 行，跳过 ${formatNumber(latest.skippedRows)} 行`,
            action: { type: 'open-tool', toolId: 'data-generator', label: '查看任务' },
            metadata: { taskId, insertedRows: latest.insertedRows, skippedRows: latest.skippedRows }
          })
          ElMessage.warning('已插入 ' + formatNumber(latest.insertedRows) + ' 行，跳过 ' + formatNumber(latest.skippedRows) + ' 行')
        } else if (latest.status === 'FAILED') {
          publishAppNotification({
            id: notificationId,
            dedupeKey: notificationId,
            kind: 'task',
            level: 'error',
            status: 'failed',
            title: '数据生成失败',
            message: taskMessage(latest) || '数据生成失败',
            action: { type: 'open-tool', toolId: 'data-generator', label: '查看任务' },
            metadata: { taskId }
          })
          ElMessage.error(taskMessage(latest) || '数据生成失败')
        } else {
          publishAppNotification({
            id: notificationId,
            dedupeKey: notificationId,
            kind: 'task',
            level: 'warning',
            status: 'canceled',
            title: '数据生成已取消',
            message: `任务 ${taskId} 已取消`,
            action: { type: 'open-tool', toolId: 'data-generator', label: '查看任务' },
            metadata: { taskId }
          })
          ElMessage.info('数据生成任务已取消')
        }
      }
    } catch {
      stopTaskPolling()
    }
  }, 1200)
}

function stopTaskPolling() {
  if (taskPollTimer) clearInterval(taskPollTimer)
  taskPollTimer = null
}

async function cancelCurrentTask() {
  if (!currentTask.value || !isTaskRunning.value) return
  try {
    currentTask.value = await cancelGenerateTask(currentTask.value.taskId)
    upsertTask(currentTask.value)
    if (currentTask.value.status === 'CANCELLED') {
      stopTaskPolling()
      ElMessage.info('数据生成任务已取消')
    } else {
      ElMessage.info('已提交取消请求')
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '取消任务失败')
  }
}

function taskStatusText(status: DataGeneratorTaskStatus) {
  return ({
    PENDING: '等待中',
    RUNNING: '运行中',
    SUCCESS: '已完成',
    PARTIAL_SUCCESS: '部分完成',
    FAILED: '失败',
    CANCELLED: '已取消'
  } as Record<DataGeneratorTaskStatus, string>)[status] || status
}

function taskStatusType(status: DataGeneratorTaskStatus) {
  if (status === 'SUCCESS') return 'success'
  if (status === 'PARTIAL_SUCCESS') return 'warning'
  if (status === 'FAILED') return 'danger'
  if (status === 'CANCELLED') return 'info'
  return 'warning'
}

function formatNumber(value?: number) {
  return Number(value || 0).toLocaleString('zh-CN')
}

function taskMessage(task: DataGeneratorTask) {
  return task.errorMessage || task.message || ''
}

onMounted(async () => {
  await dsStore.fetchDataSources()
  await connectInitialContext()
  await loadTaskList()
  startTaskListPolling()
})

onUnmounted(() => {
  stopTaskPolling()
  stopTaskListPolling()
})
</script>

<style scoped>
.mock-generator {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow: hidden;
}
.mock-generator :deep(.el-tabs) {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.mock-generator :deep(.el-tabs__content) {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.mock-generator :deep(.el-tab-pane) {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.gen-config {
  flex-shrink: 0;
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 30%, transparent);
  padding: 10px;
}
.gen-toolbar {
  width: 100%;
}
.gen-toolbar :deep(.el-form-item) {
  margin: 0;
}
.gen-control,
.gen-number {
  flex-shrink: 0;
}
.gen-control--source {
  width: 200px;
}
.gen-control--medium {
  width: 160px;
}
.gen-number--rows {
  width: 130px;
}
.gen-number--percentage {
  width: 100px;
}
.gen-unit {
  margin-left: 4px;
  color: var(--text-secondary);
  font-size: 12px;
}
.gen-body {
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(300px, 0.92fr);
  gap: 10px;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.gen-rules,
.gen-preview {
  min-width: 0;
  min-height: 0;
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 30%, transparent);
  padding: 12px;
  overflow: auto;
}
.gen-rules :deep(.el-input),
.gen-rules :deep(.el-select) {
  max-width: 100%;
}
.gen-task-list {
  flex-shrink: 0;
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 30%, transparent);
  padding: 10px 12px;
}
.task-list-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; font-size: 13px; font-weight: 600; color: var(--text-secondary); }
.task-list-progress { margin-top: 4px; font-size: 12px; color: var(--text-secondary); }
.task-list-empty { padding: 4px 0 2px; color: var(--text-muted); font-size: 12px; }
.gen-task {
  flex-shrink: 0;
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 38%, transparent);
  padding: 10px 12px;
  display: grid;
  gap: 8px;
}
.task-head,
.task-meta,
.task-actions { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; }
.task-title { font-size: 13px; font-weight: 600; color: var(--text-primary); }
.task-id { margin-top: 2px; font-size: 11px; color: var(--text-muted); font-family: var(--font-mono); overflow-wrap: anywhere; }
.task-meta { font-size: 12px; color: var(--text-secondary); }
.task-message { flex: 1; min-width: 0; text-align: right; white-space: normal; overflow-wrap: anywhere; line-height: 1.5; }
.task-errors { max-height: 96px; overflow: auto; padding: 6px 8px; border-radius: 6px; background: color-mix(in srgb, var(--color-warning) 10%, transparent); color: var(--text-secondary); font-size: 12px; line-height: 1.5; }
.panel-title { font-size: 13px; font-weight: 600; color: var(--text-secondary); margin-bottom: 10px; }

@media (max-width: 960px) {
  .gen-toolbar :deep(.el-form-item),
  .gen-control,
  .gen-number {
    width: 100%;
  }
  .mock-generator {
    overflow: auto;
  }
  .mock-generator :deep(.el-tabs__content),
  .mock-generator :deep(.el-tab-pane) {
    overflow: visible;
  }
  .gen-body {
    grid-template-columns: 1fr;
    overflow: visible;
  }
  .gen-rules,
  .gen-preview {
    min-height: 260px;
  }
  .task-head,
  .task-meta,
  .task-actions {
    align-items: flex-start;
    flex-direction: column;
  }
  .task-message {
    text-align: left;
  }
}
</style>

