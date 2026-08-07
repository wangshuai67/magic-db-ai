<template>
  <div class="ddl-tab">
    <div v-if="status === 'loading'" class="ddl-tab-status">
      <el-icon class="is-loading" :size="20"><Loading /></el-icon>
      <span>正在加载 DDL…</span>
    </div>
    <div v-else-if="status === 'error'" class="ddl-tab-status ddl-tab-status-error">
      <span>{{ errorMsg }}</span>
      <el-button size="small" @click="loadDdl">重试</el-button>
    </div>
    <div v-else-if="status === 'idle'" class="ddl-tab-status">
      <span>缺少对象信息参数</span>
    </div>
    <template v-else>
      <div class="ddl-header">
        <div class="ddl-kind-icon" :class="kindClass">
          <el-icon :size="18"><component :is="kindIcon" /></el-icon>
        </div>
        <div class="ddl-meta">
          <div class="ddl-title-row">
            <span class="ddl-object-name">{{ objectInfo?.objectName }}</span>
            <el-tag :type="tagType" size="small" effect="plain">{{ kindLabel }}</el-tag>
            <el-tag v-if="editing" type="warning" size="small">编辑中</el-tag>
          </div>
          <div class="ddl-breadcrumb">
            <span v-if="objectInfo?.dbName" class="ddl-breadcrumb-item">
              <el-icon :size="12"><Collection /></el-icon>{{ objectInfo.dbName }}
            </span>
            <span v-if="objectInfo?.schemaName" class="ddl-breadcrumb-item">
              <el-icon :size="12"><Folder /></el-icon>{{ objectInfo.schemaName }}
            </span>
            <span class="ddl-breadcrumb-item">
              <el-icon :size="12"><Timer /></el-icon>{{ ddlLines }} 行
            </span>
          </div>
        </div>
        <div class="ddl-actions">
          <template v-if="editing">
            <el-button size="small" :disabled="saving" @click="formatSource">格式化</el-button>
            <el-button size="small" :disabled="saving" @click="cancelEdit">取消</el-button>
            <el-button type="primary" size="small" :loading="saving" :disabled="!draftText.trim()" @click="previewSave">
              预览并保存
            </el-button>
          </template>
          <template v-else>
            <el-tooltip v-if="routineSource?.editable" content="编辑源码" placement="top">
              <el-button size="small" circle @click="startEdit"><el-icon :size="13"><EditPen /></el-icon></el-button>
            </el-tooltip>
            <el-tooltip v-else-if="isRoutineObject" :content="routineSource?.readOnlyReason || '当前对象不可编辑'" placement="top">
              <el-button size="small" disabled circle><el-icon :size="13"><EditPen /></el-icon></el-button>
            </el-tooltip>
            <el-tooltip content="刷新" placement="top">
              <el-button size="small" :disabled="loading" circle @click="loadDdl"><el-icon :size="13"><Refresh /></el-icon></el-button>
            </el-tooltip>
            <el-tooltip content="复制到剪贴板" placement="top">
              <el-button size="small" circle @click="copyDdl"><el-icon :size="13"><CopyDocument /></el-icon></el-button>
            </el-tooltip>
          </template>
        </div>
      </div>

      <el-alert
        v-if="isRoutineObject && routineSource && !routineSource.editable"
        class="ddl-readonly-alert"
        type="warning"
        :closable="false"
        :title="routineSource.readOnlyReason || '当前程序对象只读'"
        show-icon
      />
      <el-alert
        v-if="saveError"
        class="ddl-readonly-alert"
        type="error"
        :closable="false"
        :title="saveError"
        show-icon
      />

      <div class="ddl-editor-wrap">
        <MonacoSqlEditor
          v-model="editorText"
          :read-only="!editing"
          :font-size="ui.fontSize"
          :tab-size="ui.editorTabSize"
        />
      </div>
    </template>

    <el-dialog v-model="previewOpen" title="预览最终执行 SQL" width="min(900px, 90vw)" append-to-body>
      <div class="ddl-preview-hint">以下 SQL 将按数据库方言处理后执行。请确认对象名、Schema 和正文无误。</div>
      <div class="ddl-preview-editor">
        <MonacoSqlEditor
          :model-value="previewSql"
          :read-only="true"
          :font-size="ui.fontSize"
          :tab-size="ui.editorTabSize"
        />
      </div>
      <template #footer>
        <el-button :disabled="saving" @click="previewOpen = false">返回编辑</el-button>
        <el-button type="primary" :loading="saving" @click="confirmSave">确认保存并重新读取</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onActivated } from 'vue'
import { format as formatSqlText, type FormatOptionsWithLanguage } from 'sql-formatter'
import {
  Loading, Refresh, CopyDocument, Document, EditPen,
  View, MagicStick, SetUp, Timer, Folder, Collection,
  Grid as TableGrid
} from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useTabStore } from '../../../stores/tabs'
import { useUiStore } from '../../../stores/ui'
import {
  exportObjectDdl,
  exportTableDdl,
  getRoutineSource,
  previewRoutineSource,
  saveRoutineSource,
  type RoutineSource,
  type RoutineSourceDbType,
  type RoutineSourceSavePayload,
} from '../../../api/metadata'
import { sqlLanguageForDbType } from '../../../utils/sqlLanguageHelper'
import MonacoSqlEditor from '../../editor/MonacoSqlEditor.vue'

/** 后端 dbType 到 sqlLanguageForDbType 入参的映射（格式化仅在可编辑态可达，其余仅兜底）。 */
const ROUTINE_FORMAT_DB_TYPE: Record<RoutineSourceDbType, string> = {
  ORACLE: 'Oracle',
  SQLSERVER: 'SQL Server',
  MYSQL: 'MySQL',
  MARIADB: 'Mariadb',
  TIDB: 'TiDB',
  POSTGRESQL: 'PostgreSQL',
  OPENGAUSS: 'openGauss',
}

const props = defineProps<{ tabId: string }>()

const tabStore = useTabStore()
const ui = useUiStore()

type Status = 'idle' | 'loading' | 'loaded' | 'error'
const status = ref<Status>('idle')
const errorMsg = ref('')
const loading = ref(false)
const saving = ref(false)
const ddlText = ref('')
const draftText = ref('')
const editing = ref(false)
const routineSource = ref<RoutineSource>()
const saveError = ref('')
const previewOpen = ref(false)
const previewSql = ref('')

const tab = computed(() => tabStore.tabs.find(t => t.id === props.tabId))
const objectInfo = computed(() => tab.value?.objectInfo)
const connectionId = computed(() => tab.value?.connectionId ?? null)
const editorText = computed({
  get: () => editing.value ? draftText.value : ddlText.value,
  set: value => { if (editing.value) draftText.value = value }
})

const KIND_LABEL: Record<string, string> = {
  view: '视图', function: '函数', procedure: '存储过程', trigger: '触发器', table: '表',
  package: '包规范', package_body: '包体'
}
const kindLabel = computed(() =>
  objectInfo.value ? (KIND_LABEL[objectInfo.value.objectKind] || objectInfo.value.objectKind) : ''
)
const isRoutineObject = computed(() =>
  ['function', 'procedure', 'package', 'package_body'].includes(objectInfo.value?.objectKind || '')
)

const kindIcon = computed(() => {
  const k = objectInfo.value?.objectKind
  switch (k) {
    case 'view': return View
    case 'function': return MagicStick
    case 'procedure': return SetUp
    case 'trigger': return Timer
    case 'table': return TableGrid
    case 'package':
    case 'package_body': return Document
    default: return Document
  }
})

const tagType = computed((): any => {
  const k = objectInfo.value?.objectKind
  switch (k) {
    case 'view': return 'primary'
    case 'function': return 'success'
    case 'procedure': return 'warning'
    case 'trigger': return 'danger'
    case 'table': return 'info'
    case 'package':
    case 'package_body': return 'warning'
    default: return ''
  }
})

const kindClass = computed(() => objectInfo.value?.objectKind ? `is-${objectInfo.value.objectKind}` : '')
const ddlLines = computed(() => editorText.value ? editorText.value.split('\n').length : 0)

function routinePayload(source = draftText.value): RoutineSourceSavePayload | undefined {
  const info = objectInfo.value
  const dsId = Number(connectionId.value || 0)
  if (!info || !dsId || !isRoutineObject.value) return
  return {
    dataSourceId: dsId,
    databaseName: info.dbName,
    schemaName: info.schemaName,
    objectKind: info.objectKind as RoutineSourceSavePayload['objectKind'],
    objectName: info.objectName,
    source,
  }
}

async function loadDdl() {
  const info = objectInfo.value
  const dsId = Number(connectionId.value || 0)
  if (!info || !dsId) { status.value = 'idle'; return }
  if (editing.value && draftText.value !== ddlText.value) {
    try {
      await ElMessageBox.confirm('当前有未保存的源码修改，刷新将丢失这些修改。是否继续？', '放弃修改', { type: 'warning' })
    } catch { return }
  }

  loading.value = true
  status.value = 'loading'
  saveError.value = ''
  try {
    if (isRoutineObject.value) {
      routineSource.value = await getRoutineSource(
        dsId,
        info.objectKind as RoutineSourceSavePayload['objectKind'],
        info.objectName,
        info.dbName,
        info.schemaName,
      )
      ddlText.value = routineSource.value.source || ''
    } else {
      const res = info.objectKind === 'table'
        ? await exportTableDdl(dsId, info.objectName, info.dbName, info.schemaName)
        : await exportObjectDdl(dsId, info.objectKind, info.objectName, info.dbName, info.schemaName)
      routineSource.value = undefined
      ddlText.value = String(res ?? '')
    }
    draftText.value = ddlText.value
    editing.value = false
    status.value = 'loaded'
  } catch (e: any) {
    status.value = 'error'
    errorMsg.value = e?.message || '获取 DDL 失败'
  } finally {
    loading.value = false
  }
}

function startEdit() {
  if (!routineSource.value?.editable) {
    ElMessage.warning(routineSource.value?.readOnlyReason || '当前对象不可编辑')
    return
  }
  draftText.value = ddlText.value
  saveError.value = ''
  editing.value = true
}

async function cancelEdit() {
  if (draftText.value !== ddlText.value) {
    try {
      await ElMessageBox.confirm('确定放弃未保存的源码修改？', '放弃修改', { type: 'warning' })
    } catch { return }
  }
  draftText.value = ddlText.value
  saveError.value = ''
  editing.value = false
}

function formatSource() {
  if (!draftText.value.trim() || !routineSource.value) return
  try {
    const dbType = ROUTINE_FORMAT_DB_TYPE[routineSource.value.dbType] ?? 'Oracle'
    const options: FormatOptionsWithLanguage = {
      language: sqlLanguageForDbType(dbType),
      tabWidth: ui.editorTabSize,
      keywordCase: ui.keywordCase === 'preserve' ? undefined : ui.keywordCase,
      linesBetweenQueries: 2,
    }
    draftText.value = formatSqlText(draftText.value, options)
    ElMessage.success('格式化完成')
  } catch (e: any) {
    ElMessage.error(`格式化失败：${e?.message || e}`)
  }
}

async function previewSave() {
  const payload = routinePayload()
  if (!payload || !payload.source.trim()) return
  saving.value = true
  saveError.value = ''
  try {
    previewSql.value = await previewRoutineSource(payload)
    previewOpen.value = true
  } catch (e: any) {
    saveError.value = e?.message || '生成执行 SQL 预览失败'
  } finally {
    saving.value = false
  }
}

async function confirmSave() {
  const payload = routinePayload()
  if (!payload) return
  saving.value = true
  saveError.value = ''
  try {
    const result = await saveRoutineSource(payload)
    if (!result.verified) throw new Error('服务端未确认重新读取结果')
    ddlText.value = result.source
    draftText.value = result.source
    routineSource.value = { ...(routineSource.value as RoutineSource), source: result.source, editable: true }
    editing.value = false
    previewOpen.value = false
    ElMessage.success('源码已保存，并已重新读取验证')
  } catch (e: any) {
    saveError.value = e?.message || '保存源码失败'
    previewOpen.value = false
  } finally {
    saving.value = false
  }
}

async function copyDdl() {
  if (!editorText.value) return
  try {
    await navigator.clipboard.writeText(editorText.value)
    ElMessage.success('已复制到剪贴板')
  } catch {
    ElMessage.error('复制失败')
  }
}

onMounted(() => { loadDdl() })
onActivated(() => { if (status.value === 'idle') loadDdl() })
</script>

<style scoped>
.ddl-tab { display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: hidden; background: var(--bg-primary); }
.ddl-tab-status { display: flex; align-items: center; justify-content: center; gap: 8px; flex: 1; color: var(--text-secondary); font-size: 13px; }
.ddl-tab-status-error { flex-direction: column; gap: 12px; }
.ddl-header { display: flex; align-items: center; gap: 12px; padding: 10px 14px; border-bottom: 1px solid var(--border-color); background: var(--bg-secondary); flex-shrink: 0; }
.ddl-kind-icon { display: flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 8px; flex-shrink: 0; background: var(--bg-elevated); color: var(--text-secondary); }
.ddl-kind-icon.is-view { color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, transparent); }
.ddl-kind-icon.is-function { color: var(--success); background: color-mix(in srgb, var(--success) 10%, transparent); }
.ddl-kind-icon.is-procedure { color: var(--warning); background: color-mix(in srgb, var(--warning) 10%, transparent); }
.ddl-kind-icon.is-trigger { color: var(--danger); background: color-mix(in srgb, var(--danger) 10%, transparent); }
.ddl-kind-icon.is-table { color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, transparent); }
.ddl-kind-icon.is-package,
.ddl-kind-icon.is-package_body { color: var(--warning); background: color-mix(in srgb, var(--warning) 10%, transparent); }
.ddl-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.ddl-title-row { display: flex; align-items: center; gap: 8px; }
.ddl-object-name { font-size: 15px; font-weight: 600; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ddl-breadcrumb { display: flex; align-items: center; gap: 12px; font-size: 12px; color: var(--text-secondary); }
.ddl-breadcrumb-item { display: inline-flex; align-items: center; gap: 3px; }
.ddl-actions { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
.ddl-readonly-alert { flex-shrink: 0; border-radius: 0; }
.ddl-editor-wrap { flex: 1; min-height: 0; overflow: hidden; }
.ddl-preview-hint { margin-bottom: 10px; color: var(--text-secondary); font-size: 12px; }
.ddl-preview-editor { height: min(56vh, 560px); overflow: hidden; border: 1px solid var(--border-color); border-radius: 6px; }
</style>
