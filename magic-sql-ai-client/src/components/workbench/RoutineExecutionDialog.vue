<script setup lang="ts">
/**
 * 过程 / 函数参数化调用对话框（P0-C）。
 *
 * 设计要点：
 * - 参数加载非阻塞，失败降级为可编辑手工 SQL 模板，不阻断用户；
 * - 过期响应丢弃（requestSeq），避免快速切换对象时旧参数覆盖新对象；
 * - 用户手改 SQL 后不再被自动重算覆盖，需显式点「重新生成」；
 * - OUT / INOUT / REF CURSOR 等 P0 未支持能力在面板内明确标注，不静默丢弃。
 */
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { getRoutineParameters } from '../../api/metadata'
import {
  hasUnsupportedOutput,
  isComplexRoutineType,
  normalizeRoutineMode,
} from '../../types/routineParameter'
import type { RoutineParameter, RoutineParameterValue } from '../../types/routineParameter'
import {
  buildManualRoutineTemplate,
  buildRoutineExecutionSql,
} from '../../utils/routineExecutionSql'

interface Props {
  modelValue: boolean
  dataSourceId: number | null
  dbType: string
  databaseName?: string
  schemaName?: string
  routineName: string
  packageName?: string
  /** Oracle Package 成员重载身份；两者随成员节点透传到参数 API */
  subprogramId?: number
  overload?: string
  /** PostgreSQL identity argument signature，用于同名 overload 精确定位 */
  argSignature?: string
  objectKind?: 'procedure' | 'function'
}

const props = withDefaults(defineProps<Props>(), {
  databaseName: '',
  schemaName: '',
  packageName: '',
  objectKind: 'procedure',
})

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  /** 把最终 SQL 交给工作台执行 */
  execute: [sql: string]
  /** 把最终 SQL 插入编辑器，由用户自行执行 */
  'open-in-editor': [sql: string]
}>()

const loading = ref(false)
const loadError = ref('')
const parameters = ref<RoutineParameterValue[]>([])
const sqlText = ref('')
const sqlDirty = ref(false)
const metadataAvailable = ref(true)
let requestSeq = 0

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

const title = computed(() => {
  const parts = [props.packageName, props.routineName].filter(Boolean)
  return `调用 ${parts.join('.')}`
})

const outputWarning = computed(() => hasUnsupportedOutput(parameters.value))

function toValueRow(parameter: RoutineParameter): RoutineParameterValue {
  return {
    ...parameter,
    mode: normalizeRoutineMode(parameter.mode),
    value: '',
    useNull: false,
    // 只有确知有默认值时才默认勾选"用默认值"，UNKNOWN 不猜
    useDefault: parameter.defaultKnowledge === 'YES',
  }
}

function supportsRoutineParameterMetadata(dbType: string): boolean {
  const normalized = dbType.toUpperCase().replace(/[\s_-]/g, '')
  return [
    'ORACLE', 'OCEANBASEORACLE', 'DM', 'SQLSERVER',
    'POSTGRESQL', 'OPENGAUSS', 'GAUSSDB', 'KINGBASE', 'COCKROACHDB',
  ].includes(normalized)
}

async function loadParameters() {
  if (!props.dataSourceId || !props.routineName) return
  const seq = ++requestSeq
  loading.value = true
  loadError.value = ''
  try {
    const res = await getRoutineParameters(
      props.dataSourceId,
      props.routineName,
      props.databaseName || undefined,
      props.schemaName || undefined,
      props.packageName || undefined,
      props.subprogramId,
      props.overload || undefined,
      props.objectKind,
      props.argSignature || undefined,
    )
    if (seq !== requestSeq) return
    // request 拦截器已剥掉 Result 外壳；非数组不能伪装成“确认无参数”。
    if (!Array.isArray(res)) throw new Error('参数元数据响应格式无效')
    const rows = res
    metadataAvailable.value = rows.length > 0 || supportsRoutineParameterMetadata(props.dbType)
    parameters.value = rows.map(toValueRow)
    regenerateSql(true)
  } catch (e: any) {
    if (seq !== requestSeq) return
    metadataAvailable.value = false
    parameters.value = []
    // Axios 的 message 往往只有 HTTP 状态；优先保留后端 Result.message / 数据库原始错误。
    const responseData = e?.response?.data
    const serverMessage = typeof responseData === 'string'
      ? responseData
      : responseData?.message || responseData?.error
    loadError.value = String(serverMessage || e?.message || '参数元数据加载失败')
    regenerateSql(true)
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

function regenerateSql(force = false) {
  if (sqlDirty.value && !force) return
  const base = {
    dbType: props.dbType,
    schemaName: props.schemaName || undefined,
    routineName: props.routineName,
    packageName: props.packageName || undefined,
    objectKind: props.objectKind,
  }
  sqlText.value = metadataAvailable.value
    ? buildRoutineExecutionSql({ ...base, parameters: parameters.value })
    : buildManualRoutineTemplate(base)
  if (force) sqlDirty.value = false
}

function onParameterChanged() {
  regenerateSql()
}

function onSqlInput() {
  sqlDirty.value = true
}

function handleExecute() {
  if (!sqlText.value.trim()) {
    ElMessage.warning('SQL 为空，无法执行')
    return
  }
  emit('execute', sqlText.value)
  visible.value = false
}

function handleOpenInEditor() {
  if (!sqlText.value.trim()) {
    ElMessage.warning('SQL 为空，无法插入编辑器')
    return
  }
  emit('open-in-editor', sqlText.value)
  visible.value = false
}

watch(
  () => [props.modelValue, props.dataSourceId, props.routineName, props.packageName,
    props.subprogramId, props.overload, props.schemaName, props.databaseName,
    props.objectKind, props.argSignature, props.dbType],
  ([opened]) => {
    if (!opened) return
    sqlDirty.value = false
    metadataAvailable.value = true
    void loadParameters()
  },
  { immediate: true },
)

defineExpose({ loadParameters, regenerateSql })
</script>

<template>
  <el-dialog v-model="visible" :title="title" width="760px" append-to-body destroy-on-close>
    <div v-loading="loading" class="routine-exec">
      <el-alert v-if="loadError" type="warning" :closable="false" show-icon class="routine-exec__alert">
        {{ loadError }}，已降级为手工 SQL 模板
      </el-alert>
      <el-alert
        v-else-if="!metadataAvailable"
        type="info"
        :closable="false"
        show-icon
        class="routine-exec__alert"
      >
        当前数据库未提供参数元数据，已生成可编辑的调用模板
      </el-alert>
      <el-alert
        v-else-if="!loading && parameters.length === 0"
        type="success"
        :closable="false"
        show-icon
        class="routine-exec__alert"
      >
        已确认该对象无参数，已生成空参数调用 SQL
      </el-alert>
      <el-alert v-if="outputWarning" type="warning" :closable="false" show-icon class="routine-exec__alert">
        存在 OUT / IN OUT / TABLE 参数：当前版本不自动回收输出值，请在下方 SQL 中手工补全
      </el-alert>

      <el-table v-if="parameters.length" :data="parameters" size="small" border max-height="260">
        <el-table-column prop="name" label="参数" min-width="130" />
        <el-table-column prop="dataType" label="类型" min-width="120">
          <template #default="{ row }">
            <span>{{ row.dataType || '-' }}</span>
            <el-tag v-if="isComplexRoutineType(row.dataType)" size="small" type="warning" class="routine-exec__tag">
              复杂类型
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="mode" label="方向" width="90">
          <template #default="{ row }">
            <el-tag size="small" :type="row.mode === 'IN' ? 'success' : 'warning'">{{ row.mode }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="值" min-width="180">
          <template #default="{ row }">
            <el-input
              v-model="row.value"
              size="small"
              :disabled="row.useNull || row.useDefault"
              placeholder="输入实参"
              :data-testid="`routine-param-${row.name}`"
              @input="onParameterChanged"
            />
          </template>
        </el-table-column>
        <el-table-column label="NULL" width="70" align="center">
          <template #default="{ row }">
            <el-checkbox v-model="row.useNull" @change="onParameterChanged" />
          </template>
        </el-table-column>
        <el-table-column label="用默认值" width="100" align="center">
          <template #default="{ row }">
            <el-tooltip
              v-if="row.defaultKnowledge !== 'YES'"
              content="该数据库未报告默认值信息，无法安全省略该参数"
              placement="top"
            >
              <el-checkbox :model-value="false" disabled />
            </el-tooltip>
            <el-checkbox v-else v-model="row.useDefault" @change="onParameterChanged" />
          </template>
        </el-table-column>
      </el-table>

      <div class="routine-exec__sql-head">
        <span>执行 SQL</span>
        <div class="routine-exec__actions">
          <el-button size="small" text data-testid="routine-reload" @click="loadParameters">重新加载参数</el-button>
          <el-button
            size="small"
            text
            data-testid="routine-regenerate"
            :disabled="!sqlDirty"
            @click="regenerateSql(true)"
          >重新生成</el-button>
        </div>
      </div>
      <el-input
        v-model="sqlText"
        type="textarea"
        :rows="8"
        spellcheck="false"
        class="routine-exec__sql"
        data-testid="routine-sql"
        @input="onSqlInput"
      />
      <div v-if="sqlDirty" class="routine-exec__hint">SQL 已手工修改，参数变更不会自动覆盖</div>
    </div>

    <template #footer>
      <el-button @click="visible = false">取消</el-button>
      <el-button data-testid="routine-open-editor" @click="handleOpenInEditor">插入编辑器</el-button>
      <el-button type="primary" data-testid="routine-execute" @click="handleExecute">执行</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.routine-exec { display: flex; flex-direction: column; gap: 10px; }
.routine-exec__alert { margin-bottom: 2px; }
.routine-exec__tag { margin-left: 6px; }
.routine-exec__sql-head {
  display: flex; align-items: center; justify-content: space-between;
  font-size: 13px; color: var(--el-text-color-regular);
}
.routine-exec__actions { display: flex; gap: 4px; }
.routine-exec__sql :deep(textarea) { font-family: 'Consolas', 'Monaco', monospace; font-size: 12px; }
.routine-exec__hint { font-size: 12px; color: var(--el-color-warning); }
</style>
