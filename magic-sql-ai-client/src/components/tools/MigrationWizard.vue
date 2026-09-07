<template>
  <div class="migration-wizard">
    <div class="wizard-header">
      <h3>迁移执行向导</h3>
      <p class="wizard-subtitle">分步执行结构与数据迁移，支持断点续传</p>
    </div>

    <el-steps :active="currentStep" finish-status="success" class="wizard-steps">
      <el-step title="选择数据源" />
      <el-step title="选择表" />
      <el-step title="配置选项" />
      <el-step title="执行迁移" />
    </el-steps>

    <div class="wizard-content">
      <!-- Step 1: 选择源和目标 -->
      <div v-show="currentStep === 0" class="step-content">
        <el-form :model="form" label-width="120px" size="default">
          <el-form-item label="源数据库">
            <div class="form-row">
              <el-select v-model="form.sourceConnectionId" placeholder="选择数据源" style="width: 200px" @change="onSourceConnectionChange">
                <el-option
                  v-for="ds in dataSources"
                  :key="ds.id"
                  :label="ds.name"
                  :value="ds.id"
                />
              </el-select>
              <el-select
                v-model="form.sourceDatabase"
                placeholder="选择数据库"
                style="width: 200px"
                :disabled="!sourceDatabases.length"
                @change="onSourceDatabaseChange"
              >
                <el-option
                  v-for="db in sourceDatabases"
                  :key="db"
                  :label="db"
                  :value="db"
                />
              </el-select>
              <el-select
                v-if="sourceSchemaVisible"
                v-model="form.sourceSchema"
                placeholder="选择源 Schema"
                filterable
                style="width: 180px"
                :loading="loadingSourceSchemas"
                data-testid="migration-source-schema"
              >
                <el-option
                  v-for="schema in sourceSchemas"
                  :key="schema"
                  :label="schema"
                  :value="schema"
                />
              </el-select>
            </div>
          </el-form-item>

          <el-form-item label="目标数据库">
            <div class="form-row">
              <el-select v-model="form.targetConnectionId" placeholder="选择数据源" style="width: 200px" @change="onTargetConnectionChange">
                <el-option
                  v-for="ds in dataSources"
                  :key="ds.id"
                  :label="ds.name"
                  :value="ds.id"
                />
              </el-select>
              <el-select
                v-model="form.targetDatabase"
                placeholder="选择数据库"
                style="width: 200px"
                :disabled="!targetDatabases.length"
                @change="onTargetDatabaseChange"
              >
                <el-option
                  v-for="db in targetDatabases"
                  :key="db"
                  :label="db"
                  :value="db"
                />
              </el-select>
              <el-select
                v-if="targetSchemaVisible"
                v-model="form.targetSchema"
                placeholder="选择目标 Schema"
                filterable
                style="width: 180px"
                :loading="loadingTargetSchemas"
                data-testid="migration-target-schema"
              >
                <el-option
                  v-for="schema in targetSchemas"
                  :key="schema"
                  :label="schema"
                  :value="schema"
                />
              </el-select>
              <el-select
                v-if="targetVersionOptions.length"
                v-model="form.targetVersion"
                placeholder="目标版本"
                clearable
                style="width: 180px"
              >
                <el-option
                  v-for="opt in targetVersionOptions"
                  :key="opt.value"
                  :label="opt.label"
                  :value="opt.value"
                />
              </el-select>
            </div>
          </el-form-item>
        </el-form>
      </div>

      <!-- Step 2: 选择表 -->
      <div v-show="currentStep === 1" class="step-content">
        <div class="table-selector">
          <div class="table-toolbar">
            <el-button size="small" :loading="loadingTables" @click="loadSourceTables">
              刷新表列表
            </el-button>
            <el-button size="small" @click="selectAllTables">全选</el-button>
            <el-button size="small" @click="unselectAllTables">取消全选</el-button>
            <span class="table-count">已选 {{ form.tables.length }} / {{ availableTables.length }} 个表</span>
          </div>
          <el-checkbox-group v-model="form.tables" class="table-list">
            <el-checkbox v-for="table in availableTables" :key="table" :label="table">
              {{ table }}
            </el-checkbox>
          </el-checkbox-group>
        </div>
      </div>

      <!-- Step 3: 配置选项 -->
      <div v-show="currentStep === 2" class="step-content">
        <el-form :model="form" label-width="140px" size="default">
          <el-form-item label="迁移内容">
            <el-checkbox v-model="form.migrateStructure">迁移表结构（DDL）</el-checkbox>
            <el-checkbox v-model="form.migrateData">迁移表数据</el-checkbox>
            <el-checkbox v-model="form.migrateIndexes" :disabled="!form.migrateStructure">迁移索引</el-checkbox>
            <el-checkbox v-model="form.migrateForeignKeys">迁移外键（最后执行）</el-checkbox>
          </el-form-item>

          <el-form-item label="数据批次大小" v-if="form.migrateData">
            <el-input-number v-model="form.batchSize" :min="100" :max="10000" :step="500" />
            <span class="form-hint">批量插入的行数，建议 1000-5000</span>
          </el-form-item>

          <el-form-item label="冲突处理策略" v-if="form.migrateData">
            <el-radio-group v-model="form.conflictStrategy">
              <el-radio label="FAIL">失败停止</el-radio>
              <el-radio label="SKIP">跳过冲突行</el-radio>
              <el-radio label="REPLACE">覆盖（需主键）</el-radio>
            </el-radio-group>
          </el-form-item>

          <el-form-item label="断点续传" v-if="form.migrateData">
            <el-input v-model="form.resumeFromTable" placeholder="从某张表继续（为空则从头开始）" style="width: 300px" />
          </el-form-item>
        </el-form>
      </div>

      <!-- Step 4: 执行迁移 -->
      <div v-show="currentStep === 3" class="step-content">
        <div v-if="!executing && !result" class="execute-summary">
          <h4>即将执行以下迁移任务：</h4>
          <ul>
            <li>源：{{ getConnectionName(form.sourceConnectionId) }} / {{ form.sourceDatabase }}<template v-if="form.sourceSchema"> / {{ form.sourceSchema }}</template></li>
            <li>目标：{{ getConnectionName(form.targetConnectionId) }} / {{ form.targetDatabase }}<template v-if="form.targetSchema"> / {{ form.targetSchema }}</template></li>
            <li>表数量：{{ form.tables.length }}</li>
            <li>迁移结构：{{ form.migrateStructure ? '是' : '否' }}</li>
            <li>迁移数据：{{ form.migrateData ? '是' : '否' }}</li>
            <li>迁移索引：{{ form.migrateIndexes ? '是' : '否' }}</li>
            <li>迁移外键：{{ form.migrateForeignKeys ? '是' : '否' }}</li>
          </ul>
        </div>

        <div v-if="executing" class="execute-progress">
          <el-progress :percentage="result?.overallProgress || 0" :status="result?.phase === 'FAILED' ? 'exception' : undefined" />
          <div class="progress-info">
            <span>当前阶段：{{ phaseLabel(result?.phase) }}</span>
            <span>已完成：{{ result?.completedTables }} / {{ result?.totalTables }} 个表</span>
            <span v-if="result?.currentTable">正在处理：{{ result.currentTable }}</span>
          </div>
        </div>

        <div v-if="result" class="execute-result">
          <el-alert
            :type="result.phase === 'COMPLETED' ? 'success' : result.phase === 'FAILED' ? 'error' : 'info'"
            :title="result.phase === 'COMPLETED' ? '迁移完成' : result.phase === 'FAILED' ? '迁移失败' : '迁移进行中'"
            :closable="false"
            show-icon
          >
            <div>
              <p>成功：{{ result.successTables.length }} 个表</p>
              <p v-if="result.failedTables.length">失败：{{ result.failedTables.length }} 个表</p>
            </div>
          </el-alert>

          <div v-if="result.failedTables.length" class="failed-tables">
            <h5>失败的表</h5>
            <el-table :data="result.failedTables" size="small" stripe>
              <el-table-column prop="tableName" label="表名" width="150" />
              <el-table-column prop="phase" label="失败阶段" width="120" />
              <el-table-column prop="reason" label="失败原因" show-overflow-tooltip />
            </el-table>
          </div>

          <div class="migration-logs">
            <h5>执行日志</h5>
            <div class="log-viewer">
              <div v-for="(log, idx) in result.logs" :key="idx" class="log-line">{{ log }}</div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="wizard-actions">
      <el-button v-if="currentStep > 0" @click="prevStep">上一步</el-button>
      <el-button v-if="currentStep < 3" type="primary" :disabled="!canProceed" @click="nextStep">
        下一步
      </el-button>
      <el-button v-if="currentStep === 3 && !result" type="primary" :loading="executing" @click="startMigration">
        开始迁移
      </el-button>
      <el-button v-if="result && result.phase === 'FAILED' && result.resumeTable" type="warning" @click="resumeMigration">
        从 {{ result.resumeTable }} 继续
      </el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { useDataSourceStore } from '@/stores/datasource'
import { getDatabases, getSchemas, getTables } from '@/api/metadata'
import { executeMigration, type MigrationExecuteRequest, type MigrationExecuteResult } from '@/api/migration'

const dsStore = useDataSourceStore()

const currentStep = ref(0)
const executing = ref(false)
const loadingTables = ref(false)
const loadingSourceSchemas = ref(false)
const loadingTargetSchemas = ref(false)

const form = ref<MigrationExecuteRequest>({
  sourceConnectionId: 0,
  sourceDatabase: '',
  sourceSchema: '',
  targetConnectionId: 0,
  targetDatabase: '',
  targetSchema: '',
  targetVersion: '',
  tables: [],
  migrateStructure: true,
  migrateData: true,
  migrateIndexes: true,
  migrateForeignKeys: false,
  batchSize: 1000,
  conflictStrategy: 'FAIL'
})

const dataSources = computed(() => dsStore.dataSources)
const sourceDatabases = ref<string[]>([])
const targetDatabases = ref<string[]>([])
const sourceSchemas = ref<string[]>([])
const targetSchemas = ref<string[]>([])
const availableTables = ref<string[]>([])
const result = ref<MigrationExecuteResult | null>(null)

const POSTGRES_SCHEMA_TYPES = new Set([
  'POSTGRESQL', 'GREENPLUM', 'OPENGAUSS', 'GAUSSDB', 'KINGBASE', 'KINGBASE_ES',
  'COCKROACHDB', 'REDSHIFT', 'CLOUDBERRY', 'KWDB', 'YUGABYTEDB', 'ALLOYDB',
  'HIGHGO', 'VASTBASE', 'TIMESCALEDB', 'EDB', 'NEON', 'SUPABASE', 'RISINGWAVE',
  'MATERIALIZE', 'CRATEDB', 'AURORA_POSTGRESQL'
])

const TARGET_VERSION_OPTIONS: Record<string, { label: string; value: string }[]> = {
  DM: [
    { label: 'DM8', value: '8.1' },
    { label: 'DM7', value: '7.6' }
  ],
  KINGBASE_ES: [
    { label: 'V8R6', value: 'V8R6' },
    { label: 'V8R3', value: 'V8R3' }
  ],
  OCEANBASE: [
    { label: '4.x', value: '4.2' },
    { label: '3.x', value: '3.2' }
  ],
  OPENGAUSS: [
    { label: '5.x', value: '5.0' },
    { label: '3.x', value: '3.0' }
  ]
}

const sourceSchemaRequired = computed(() => requiresSchema(form.value.sourceConnectionId))
const targetSchemaRequired = computed(() => requiresSchema(form.value.targetConnectionId))
const sourceSchemaVisible = computed(() => sourceSchemaRequired.value || sourceSchemas.value.length > 0)
const targetSchemaVisible = computed(() => targetSchemaRequired.value || targetSchemas.value.length > 0)

const targetVersionOptions = computed(() => {
  if (!form.value.targetConnectionId) return []
  const targetDs = dataSources.value.find(ds => ds.id === form.value.targetConnectionId)
  if (!targetDs) return []
  return TARGET_VERSION_OPTIONS[targetDs.dbType] || []
})

const canProceed = computed(() => {
  if (currentStep.value === 0) {
    return Boolean(
      form.value.sourceConnectionId > 0 && form.value.sourceDatabase &&
      (!sourceSchemaRequired.value || form.value.sourceSchema) &&
      form.value.targetConnectionId > 0 && form.value.targetDatabase &&
      (!targetSchemaRequired.value || form.value.targetSchema)
    )
  }
  if (currentStep.value === 1) {
    return form.value.tables.length > 0
  }
  if (currentStep.value === 2) {
    return form.value.migrateStructure || form.value.migrateData
  }
  return true
})

onMounted(() => {
  dsStore.fetchDataSources()
})

function normalizeDbType(dbType?: string) {
  return (dbType || '').trim().toUpperCase().replace(/[\s-]+/g, '_')
}

function requiresSchema(connectionId: number) {
  const dataSource = dataSources.value.find(ds => ds.id === connectionId)
  return POSTGRES_SCHEMA_TYPES.has(normalizeDbType(dataSource?.dbType))
}

function selectDefaultSchema(schemas: string[]) {
  if (schemas.includes('public')) return 'public'
  return schemas.length === 1 ? schemas[0] : ''
}

async function onSourceConnectionChange() {
  form.value.sourceDatabase = ''
  form.value.sourceSchema = ''
  form.value.tables = []
  sourceDatabases.value = []
  sourceSchemas.value = []
  availableTables.value = []
  if (form.value.sourceConnectionId) {
    try {
      sourceDatabases.value = await getDatabases(form.value.sourceConnectionId)
    } catch (error: any) {
      ElMessage.error(error.message || '加载数据库列表失败')
    }
  }
}

async function onTargetConnectionChange() {
  form.value.targetDatabase = ''
  form.value.targetSchema = ''
  form.value.targetVersion = ''
  targetDatabases.value = []
  targetSchemas.value = []
  if (form.value.targetConnectionId) {
    try {
      targetDatabases.value = await getDatabases(form.value.targetConnectionId)
    } catch (error: any) {
      ElMessage.error(error.message || '加载数据库列表失败')
    }
  }
}

async function onSourceDatabaseChange() {
  form.value.sourceSchema = ''
  form.value.tables = []
  sourceSchemas.value = []
  availableTables.value = []
  if (!sourceSchemaRequired.value || !form.value.sourceDatabase) return

  loadingSourceSchemas.value = true
  try {
    sourceSchemas.value = await getSchemas(form.value.sourceConnectionId, form.value.sourceDatabase)
    form.value.sourceSchema = selectDefaultSchema(sourceSchemas.value)
  } catch (error: any) {
    ElMessage.error(error.message || '加载源 Schema 列表失败')
  } finally {
    loadingSourceSchemas.value = false
  }
}

async function onTargetDatabaseChange() {
  form.value.targetSchema = ''
  targetSchemas.value = []
  if (!targetSchemaRequired.value || !form.value.targetDatabase) return

  loadingTargetSchemas.value = true
  try {
    targetSchemas.value = await getSchemas(form.value.targetConnectionId, form.value.targetDatabase)
    form.value.targetSchema = selectDefaultSchema(targetSchemas.value)
  } catch (error: any) {
    ElMessage.error(error.message || '加载目标 Schema 列表失败')
  } finally {
    loadingTargetSchemas.value = false
  }
}

async function loadSourceTables() {
  if (loadingTables.value) return
  if (!form.value.sourceConnectionId || !form.value.sourceDatabase) {
    ElMessage.warning('请先选择源数据库')
    return
  }
  if (sourceSchemaRequired.value && !form.value.sourceSchema) {
    ElMessage.warning('请先选择源 Schema')
    return
  }

  loadingTables.value = true
  try {
    availableTables.value = await getTables(
      form.value.sourceConnectionId,
      form.value.sourceDatabase,
      form.value.sourceSchema || ''
    )
    ElMessage.success(`加载到 ${availableTables.value.length} 个表`)
  } catch (error: any) {
    ElMessage.error(error.message || '加载表列表失败')
  } finally {
    loadingTables.value = false
  }
}

function selectAllTables() {
  form.value.tables = [...availableTables.value]
}

function unselectAllTables() {
  form.value.tables = []
}

function prevStep() {
  if (currentStep.value > 0) currentStep.value--
}

async function nextStep() {
  if (currentStep.value === 0) {
    // 进入第2步时自动加载表
    await loadSourceTables()
  }
  if (canProceed.value && currentStep.value < 3) {
    currentStep.value++
  }
}

async function startMigration() {
  if (executing.value) return

  executing.value = true
  result.value = null

  try {
    result.value = await executeMigration(form.value)
    if (result.value.phase === 'COMPLETED') {
      ElMessage.success('迁移完成')
    } else if (result.value.phase === 'FAILED') {
      ElMessage.error('迁移失败')
    }
  } catch (error: any) {
    ElMessage.error(error.message || '迁移执行失败')
  } finally {
    executing.value = false
  }
}

function resumeMigration() {
  if (result.value) {
    form.value.resumeFromTable = result.value.resumeTable
    form.value.resumeFromOffset = result.value.resumeOffset
    startMigration()
  }
}

function phaseLabel(phase?: string) {
  const labels: Record<string, string> = {
    STRUCTURE: '结构迁移',
    DATA: '数据迁移',
    INDEX: '索引迁移',
    FOREIGN_KEY: '外键迁移',
    COMPLETED: '已完成',
    FAILED: '已失败'
  }
  return labels[phase || ''] || '准备中'
}

function getConnectionName(id: number) {
  return dataSources.value.find(ds => ds.id === id)?.name || '未知'
}
</script>

<style scoped>
.migration-wizard {
  padding: 20px;
  max-width: 1200px;
  margin: 0 auto;
}

.wizard-header {
  margin-bottom: 24px;
}

.wizard-header h3 {
  font-size: 20px;
  font-weight: 600;
  margin: 0 0 8px;
}

.wizard-header .wizard-subtitle {
  color: var(--el-text-color-secondary);
  font-size: 14px;
  margin: 0;
}

.wizard-steps {
  margin-bottom: 32px;
}

.wizard-content {
  min-height: 400px;
  margin-bottom: 24px;
}

.step-content .form-row {
  display: flex;
  gap: 12px;
  align-items: center;
}

.step-content .form-hint {
  margin-left: 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.table-selector .table-toolbar {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 16px;
}

.table-selector .table-toolbar .table-count {
  margin-left: auto;
  font-weight: 500;
}

.table-selector .table-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 8px;
  max-height: 400px;
  overflow-y: auto;
  padding: 16px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
}

.execute-summary h4 {
  font-size: 16px;
  margin-bottom: 16px;
}

.execute-summary ul {
  list-style: none;
  padding: 0;
}

.execute-summary ul li {
  padding: 8px 0;
  border-bottom: 1px solid var(--el-border-color-lighter);
}

.execute-progress .progress-info {
  display: flex;
  gap: 24px;
  margin-top: 16px;
  font-size: 14px;
}

.execute-result {
  margin-top: 24px;
}

.execute-result .failed-tables {
  margin-top: 24px;
}

.execute-result .failed-tables h5 {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 12px;
}

.execute-result .migration-logs {
  margin-top: 24px;
}

.execute-result .migration-logs h5 {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 12px;
}

.execute-result .migration-logs .log-viewer {
  max-height: 300px;
  overflow-y: auto;
  padding: 12px;
  background: var(--el-fill-color-blank);
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
  font-family: 'Consolas', 'Monaco', monospace;
  font-size: 12px;
  line-height: 1.6;
}

.execute-result .migration-logs .log-viewer .log-line {
  padding: 2px 0;
}

.wizard-actions {
  display: flex;
  gap: 12px;
  justify-content: center;
  padding-top: 24px;
  border-top: 1px solid var(--el-border-color);
}
</style>
