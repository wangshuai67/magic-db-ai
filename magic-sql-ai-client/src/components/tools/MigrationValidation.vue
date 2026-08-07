<template>
  <div class="migration-validation">
    <div class="validation-header">
      <h3>迁移一致性校验</h3>
      <p class="validation-subtitle">批量校验源和目标表的行数与数据一致性</p>
    </div>

    <el-form :model="form" label-width="120px" size="default" class="validation-form">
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
          <el-select v-model="form.sourceDatabase" placeholder="选择数据库" style="width: 200px" :disabled="!sourceDatabases.length">
            <el-option
              v-for="db in sourceDatabases"
              :key="db"
              :label="db"
              :value="db"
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
          <el-select v-model="form.targetDatabase" placeholder="选择数据库" style="width: 200px" :disabled="!targetDatabases.length">
            <el-option
              v-for="db in targetDatabases"
              :key="db"
              :label="db"
              :value="db"
            />
          </el-select>
        </div>
      </el-form-item>

      <el-form-item label="选择表">
        <div class="table-selector">
          <div class="table-toolbar">
            <el-button size="small" :loading="loadingTables" @click="loadSourceTables">
              加载表列表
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
      </el-form-item>

      <el-form-item label="抽样比例">
        <el-slider v-model="samplingPercent" :min="1" :max="100" :step="10" show-stops />
        <span class="form-hint">大表可用抽样加速，{{ samplingPercent }}% 的行参与校验</span>
      </el-form-item>

      <el-form-item>
        <el-button type="primary" :loading="validating" :disabled="!canValidate" @click="runValidation">
          开始校验
        </el-button>
        <el-button @click="resetForm">重置</el-button>
      </el-form-item>
    </el-form>

    <div v-if="result" class="validation-result">
      <div class="result-summary">
        <div class="summary-card">
          <div class="summary-label">总表数</div>
          <div class="summary-value">{{ result.totalTables }}</div>
        </div>
        <div class="summary-card success">
          <div class="summary-label">一致</div>
          <div class="summary-value">{{ result.consistentTables }}</div>
        </div>
        <div class="summary-card danger" v-if="result.inconsistentTables > 0">
          <div class="summary-label">不一致</div>
          <div class="summary-value">{{ result.inconsistentTables }}</div>
        </div>
      </div>

      <el-table :data="result.tableResults" stripe class="result-table">
        <el-table-column prop="tableName" label="表名" width="200" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="row.consistent ? 'success' : 'danger'">
              {{ row.consistent ? '一致' : '不一致' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="sourceRowCount" label="源表行数" width="120" align="right" />
        <el-table-column prop="targetRowCount" label="目标表行数" width="120" align="right" />
        <el-table-column label="差异" width="100" align="right">
          <template #default="{ row }">
            <span :class="{ 'diff-positive': row.rowCountDiff > 0, 'diff-negative': row.rowCountDiff < 0 }">
              {{ row.rowCountDiff > 0 ? '+' : '' }}{{ row.rowCountDiff }}
            </span>
          </template>
        </el-table-column>
        <el-table-column prop="diffSummary" label="详情" show-overflow-tooltip />
      </el-table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { useDataSourceStore } from '@/stores/datasource'
import { getDatabases, getTables } from '@/api/metadata'
import { validateMigration, type MigrationValidationRequest, type MigrationValidationResult } from '@/api/migration'

const dsStore = useDataSourceStore()

const form = ref<MigrationValidationRequest>({
  sourceConnectionId: 0,
  sourceDatabase: '',
  targetConnectionId: 0,
  targetDatabase: '',
  tables: [],
  samplingRate: 1.0
})

const samplingPercent = ref(100)
const validating = ref(false)
const loadingTables = ref(false)
const sourceDatabases = ref<string[]>([])
const targetDatabases = ref<string[]>([])
const availableTables = ref<string[]>([])
const result = ref<MigrationValidationResult | null>(null)

const dataSources = computed(() => dsStore.dataSources)

const canValidate = computed(() => {
  return form.value.sourceConnectionId > 0 &&
         form.value.sourceDatabase &&
         form.value.targetConnectionId > 0 &&
         form.value.targetDatabase &&
         form.value.tables.length > 0
})

onMounted(() => {
  dsStore.fetchDataSources()
})

async function onSourceConnectionChange() {
  form.value.sourceDatabase = ''
  sourceDatabases.value = []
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
  targetDatabases.value = []
  if (form.value.targetConnectionId) {
    try {
      targetDatabases.value = await getDatabases(form.value.targetConnectionId)
    } catch (error: any) {
      ElMessage.error(error.message || '加载数据库列表失败')
    }
  }
}

async function loadSourceTables() {
  if (loadingTables.value) return
  if (!form.value.sourceConnectionId || !form.value.sourceDatabase) {
    ElMessage.warning('请先选择源数据库')
    return
  }

  loadingTables.value = true
  try {
    availableTables.value = await getTables(form.value.sourceConnectionId, form.value.sourceDatabase, '')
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

async function runValidation() {
  if (validating.value || !canValidate.value) return

  validating.value = true
  result.value = null

  try {
    // 更新抽样比例
    form.value.samplingRate = samplingPercent.value / 100

    result.value = await validateMigration(form.value)

    if (result.value.inconsistentTables === 0) {
      ElMessage.success('所有表校验一致')
    } else {
      ElMessage.warning(`${result.value.inconsistentTables} 个表不一致`)
    }
  } catch (error: any) {
    ElMessage.error(error.message || '校验失败')
  } finally {
    validating.value = false
  }
}

function resetForm() {
  form.value = {
    sourceConnectionId: 0,
    sourceDatabase: '',
    targetConnectionId: 0,
    targetDatabase: '',
    tables: [],
    samplingRate: 1.0
  }
  samplingPercent.value = 100
  result.value = null
  sourceDatabases.value = []
  targetDatabases.value = []
  availableTables.value = []
}
</script>

<style scoped>
.migration-validation {
  padding: 20px;
  max-width: 1200px;
  margin: 0 auto;
}

.validation-header {
  margin-bottom: 24px;
}

.validation-header h3 {
  font-size: 20px;
  font-weight: 600;
  margin: 0 0 8px;
}

.validation-header .validation-subtitle {
  color: var(--el-text-color-secondary);
  font-size: 14px;
  margin: 0;
}

.validation-form .form-row {
  display: flex;
  gap: 12px;
  align-items: center;
}

.validation-form .form-hint {
  margin-left: 12px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.validation-form .table-selector {
  width: 100%;
}

.validation-form .table-selector .table-toolbar {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 12px;
}

.validation-form .table-selector .table-toolbar .table-count {
  margin-left: auto;
  font-weight: 500;
}

.validation-form .table-selector .table-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 8px;
  max-height: 300px;
  overflow-y: auto;
  padding: 12px;
  border: 1px solid var(--el-border-color);
  border-radius: 4px;
}

.validation-result {
  margin-top: 32px;
  border-top: 1px solid var(--el-border-color);
  padding-top: 24px;
}

.validation-result .result-summary {
  display: flex;
  gap: 16px;
  margin-bottom: 24px;
}

.validation-result .result-summary .summary-card {
  flex: 1;
  padding: 20px;
  background: var(--el-fill-color-light);
  border-radius: 8px;
  text-align: center;
}

.validation-result .result-summary .summary-card.success {
  background: #f0f9ff;
  border: 1px solid #67c23a;
}

.validation-result .result-summary .summary-card.danger {
  background: #fef0f0;
  border: 1px solid #f56c6c;
}

.validation-result .result-summary .summary-card .summary-label {
  font-size: 14px;
  color: var(--el-text-color-secondary);
  margin-bottom: 8px;
}

.validation-result .result-summary .summary-card .summary-value {
  font-size: 32px;
  font-weight: 600;
}

.validation-result .result-table .diff-positive {
  color: #f56c6c;
  font-weight: 500;
}

.validation-result .result-table .diff-negative {
  color: #e6a23c;
  font-weight: 500;
}
</style>
