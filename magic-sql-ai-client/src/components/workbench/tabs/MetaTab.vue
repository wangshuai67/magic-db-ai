<template>
  <div class="meta-tab">
    <div v-if="status === 'loading'" class="meta-tab-status">
      <el-icon class="is-loading" :size="20"><Loading /></el-icon>
      <span>{{ translateOr('workbenchOutput.metaTabLoadingStructure', '正在加载结构信息…') }}</span>
    </div>
    <div v-else-if="status === 'error'" class="meta-tab-status meta-tab-status-error">
      <span>{{ errorMsg }}</span>
      <el-button size="small" @click="loadMeta">{{ translateOr('workbenchOutput.metaTabRetry', '重试') }}</el-button>
    </div>
    <div v-else-if="status === 'idle'" class="meta-tab-status">
      <span>{{ translateOr('workbenchOutput.metaTabMissingParams', '缺少结构信息参数') }}</span>
    </div>
    <template v-else>
      <div class="meta-toolbar">
        <span class="meta-toolbar-title">{{ metaInfo?.tableKey }} · {{ metaInfo?.metaKey }}</span>
        <div class="meta-toolbar-actions">
          <el-button size="small" type="primary" :disabled="loading || !resultState.rows?.length" @click="runAiHealthCheck">
            <DIcon name="ai_robot" :size="12" />
            <span style="margin-left:4px">{{ translateOr('workbenchOutput.metaTabAiHealthCheck', 'AI 体检') }}</span>
          </el-button>
          <el-button size="small" type="warning" :disabled="loading || !resultState.rows?.length || metaInfo?.metaKey !== 'columns'" @click="runAiCommentGen">
            <DIcon name="ai_assistant" :size="12" />
            <span style="margin-left:4px">{{ translateOr('workbenchOutput.metaTabAiCommentGen', 'AI 生成注释') }}</span>
          </el-button>
          <el-button size="small" :disabled="loading" @click="loadMeta">
            <el-icon :size="12"><Refresh /></el-icon>{{ translateOr('workbenchOutput.metaTabRefresh', '刷新') }}
          </el-button>
        </div>
      </div>

      <AiResultDialog
        :visible="aiDialogVisible"
        :title="aiDialogTitle"
        :content="aiDialogContent"
        :loading="aiDialogLoading"
        :error="aiDialogError"
        :show-execute="aiDialogShowExecute"
        :hint-text="aiDialogHint"
        :icon="aiDialogIcon"
        @close="aiDialogVisible = false"
        @execute="onAiDialogExecute"
      />
      <OutputPanel
        v-model="activeTab"
        :running="false"
        :execution-logs="[]"
        :result-state="resultState"
        :show-data-tab="true"
        :show-table-list-tab="false"
        :data-only="true"
        :read-only="true"
        :search="search"
        :displayed-row-total="totalRows"
        :raw-row-total="totalRows"
        :paged-rows="resultState.rows ?? []"
        :grid-columns="gridColumns"
        :persistence-key="`meta-tab:${tabId}`"
        :filtered-total="totalRows"
        :page="1"
        :page-size="totalRows"
        :table-rows="[]"
        :explain-text="''"
        :db-type="dbType"
        :data-view-mode="'grid'"
        @update:search="search = $event"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onActivated } from 'vue'
import { Loading, Refresh } from '@element-plus/icons-vue'
import { translateOr } from '../../../utils/i18nText'
import OutputPanel from '../OutputPanel.vue'
import AiResultDialog from '../../ai/AiResultDialog.vue'
import { useTabStore } from '../../../stores/tabs'
import { useDataSourceStore } from '../../../stores/datasource'
import { getTableDetail } from '../../../api/metadata'
import { getMySqlPartitions } from '../../../api/mysqlPartitions'
import { explainSql } from '../../../api/ai'
import { injectVirtualPk } from '../../../utils/dmlGenerator'
import DIcon from '../../DIcon.vue'
import type { WorkbenchBrowserResult } from '../../../types/workbench'
import type { MySqlPartition } from '../../../types/mysqlPartition'
import { flattenMySqlPartitionRows } from '../../../utils/mysqlPartitionRows'

const props = defineProps<{ tabId: string }>()

const emit = defineEmits<{
  executeDdl: [ddl: string]
}>()

const tabStore = useTabStore()
const dsStore = useDataSourceStore()

type Status = 'idle' | 'loading' | 'loaded' | 'error'
const status = ref<Status>('idle')
const errorMsg = ref('')
const loading = ref(false)
const activeTab = ref('data')
const search = ref('')

const emptyResult = (): WorkbenchBrowserResult => ({ breadcrumb: '', kind: 'grid', columns: [], rows: [] })
const resultState = ref<WorkbenchBrowserResult>(emptyResult())

// AI 弹窗状态
const aiDialogVisible = ref(false)
const aiDialogTitle = ref('')
const aiDialogContent = ref('')
const aiDialogLoading = ref(false)
const aiDialogError = ref('')
const aiDialogShowExecute = ref(false)
const aiDialogHint = ref('')
const aiDialogIcon = ref('')

function openAiDialog(opts: {
  title: string
  content?: string
  loading?: boolean
  error?: string
  showExecute?: boolean
  hint?: string
  icon?: string
}) {
  aiDialogTitle.value = opts.title
  aiDialogContent.value = opts.content || ''
  aiDialogLoading.value = opts.loading || false
  aiDialogError.value = opts.error || ''
  aiDialogShowExecute.value = opts.showExecute || false
  aiDialogHint.value = opts.hint || 'AI 建议仅供参考，执行前请确认'
  aiDialogIcon.value = opts.icon || '🤖'
  aiDialogVisible.value = true
}

function onAiDialogExecute(content: string) {
  emit('executeDdl', content)
}

const tab = computed(() => tabStore.tabs.find(t => t.id === props.tabId))
const metaInfo = computed(() => tab.value?.metaInfo)
const connectionId = computed(() => tab.value?.connectionId ?? null)

const connObj = computed(() =>
  connectionId.value ? dsStore.dataSources.find(c => c.id === connectionId.value) : null
)
const dbType = computed(() => connObj.value?.dbType || 'MYSQL')

const totalRows = computed(() => resultState.value.rows?.length ?? 0)
const gridColumns = computed(() => (resultState.value.columns ?? []).map(c => ({
  key: c.prop,
  title: c.label,
  width: c.width,
  minWidth: c.minWidth,
  sortable: true,
  dataType: c.dataType
})))

async function loadMeta() {
  const info = metaInfo.value
  const dsId = Number(connectionId.value || 0)
  if (!info || !dsId) { status.value = 'idle'; return }

  loading.value = true
  status.value = 'loading'
  try {
    const t = info.tableKey
    const d = info.dbName
    if (info.metaKey === 'partitions') {
      const response = await getMySqlPartitions(dsId, d, t)
      const partitions = (Array.isArray(response) ? response : (response as any)?.data || []) as MySqlPartition[]
      const rows = flattenMySqlPartitionRows(partitions)
      resultState.value = {
        breadcrumb: `${d} · ${t} · 分区`,
        subtitle: '来自 information_schema.PARTITIONS',
        kind: 'grid',
        viewType: 'meta',
        dbName: d,
        tableKey: t,
        metaKey: 'partitions',
        readOnly: true,
        columns: [
          { prop: 'partition_name', label: '分区名', minWidth: 140 },
          { prop: 'subpartition_name', label: '子分区名', minWidth: 140 },
          { prop: 'ordinal', label: '顺序', width: 60 },
          { prop: 'method', label: '方法', width: 130 },
          { prop: 'expression', label: '表达式', minWidth: 180 },
          { prop: 'description', label: '边界', minWidth: 160 },
          { prop: 'table_rows', label: '行数', width: 100, dataType: 'number' },
          { prop: 'avg_row_length', label: '平均行长', width: 100, dataType: 'number' },
          { prop: 'data_length', label: '数据长度', width: 110, dataType: 'number' },
          { prop: 'index_length', label: '索引长度', width: 110, dataType: 'number' },
          { prop: 'data_free', label: '空闲空间', width: 110, dataType: 'number' },
          { prop: 'comment', label: '注释', minWidth: 140 },
          { prop: 'tablespace', label: '表空间', minWidth: 120 }
        ],
        rows: injectVirtualPk(rows as any)
      }
      status.value = 'loaded'
      return
    }

    const detail = await getTableDetail(dsId, t, d, info.schemaName)
    if (info.metaKey === 'columns') {
      const rows = (detail.columns || []).map((c: any, i: number) => {
        let dt = c.dataType
        if (c.columnSize) {
          dt = c.decimalDigits != null ? `${c.dataType}(${c.columnSize},${c.decimalDigits})` : `${c.dataType}(${c.columnSize})`
        }
        return {
          column_name: c.columnName,
          ordinal: i + 1,
          data_type: dt,
          nullable: c.nullable ? 'YES' : 'NO',
          column_key: c.primaryKey ? 'PRI' : '',
          extra: c.autoIncrement ? 'auto_increment' : '',
          def: c.defaultValue ?? '',
          comment: c.columnComment || ''
        }
      })
      resultState.value = {
        breadcrumb: `${d} · ${t} · 列`,
        subtitle: '来自数据库元数据',
        kind: 'grid',
        viewType: 'meta',
        dbName: d,
        tableKey: t,
        metaKey: 'columns',
        columns: [
          { prop: 'column_name', label: '列名', minWidth: 140 },
          { prop: 'ordinal', label: '#', width: 50 },
          { prop: 'data_type', label: '类型', width: 160 },
          { prop: 'nullable', label: '可空', width: 60 },
          { prop: 'column_key', label: '键', width: 60 },
          { prop: 'extra', label: '额外', width: 120 },
          { prop: 'def', label: '默认值', minWidth: 100 },
          { prop: 'comment', label: '注释', minWidth: 140 }
        ],
        rows: injectVirtualPk(rows as any)
      }
    } else if (info.metaKey === 'indexes') {
      const rows = (detail.indices || []).map((idx: any) => ({
        index_name: idx.indexName,
        index_type: 'BTREE',
        columns: (idx.columnNames || []).join(','),
        non_unique: idx.unique ? 0 : 1,
      }))
      resultState.value = {
        breadcrumb: `${d} · ${t} · 索引`,
        subtitle: '来自数据库元数据',
        kind: 'grid',
        viewType: 'meta',
        dbName: d,
        tableKey: t,
        metaKey: 'indexes',
        columns: [
          { prop: 'index_name', label: '索引名', minWidth: 160 },
          { prop: 'columns', label: '列', minWidth: 200 },
          { prop: 'non_unique', label: '非唯一', width: 80 },
          { prop: 'index_type', label: '类型', width: 100 }
        ],
        rows: injectVirtualPk(rows as any)
      }
    } else if (info.metaKey === 'foreign keys') {
      const fkRows = (detail.foreignKeys || []).map((fk: any) => ({
        fk_name: fk.fkName || '',
        column_name: fk.columnName || '',
        ref_table: fk.referencedTableName || '',
        ref_column: fk.referencedColumnName || '',
        on_update: fk.updateRule || '',
        on_delete: fk.deleteRule || ''
      }))
      resultState.value = {
        breadcrumb: `${d} · ${t} · 外键`,
        subtitle: '来自数据库元数据',
        kind: 'grid',
        viewType: 'meta',
        dbName: d,
        tableKey: t,
        metaKey: 'foreign keys',
        columns: [
          { prop: 'fk_name', label: '约束名', minWidth: 140 },
          { prop: 'column_name', label: '本表列', width: 120 },
          { prop: 'ref_table', label: '引用表', minWidth: 140 },
          { prop: 'ref_column', label: '引用列', width: 120 },
          { prop: 'on_update', label: 'ON UPDATE', width: 100 },
          { prop: 'on_delete', label: 'ON DELETE', width: 100 }
        ],
        rows: injectVirtualPk(fkRows as any)
      }
    }
    status.value = 'loaded'
  } catch (e: any) {
    status.value = 'error'
    errorMsg.value = e?.message || '加载失败'
  } finally {
    loading.value = false
  }
}

async function runAiHealthCheck() {
  const rows = resultState.value.rows ?? []
  if (!rows.length) return
  openAiDialog({ title: 'AI 结构体检', loading: true, icon: '🔍' })
  try {
    const tableName = metaInfo.value?.tableKey || ''
    const columnsInfo = rows.map((r: any) => {
      const parts: string[] = []
      if (r.column_name) parts.push(`列: ${r.column_name}`)
      if (r.data_type) parts.push(`类型: ${r.data_type}`)
      if (r.nullable) parts.push(`可空: ${r.nullable}`)
      if (r.column_key) parts.push(`键: ${r.column_key}`)
      if (r.comment) parts.push(`注释: ${r.comment}`)
      return parts.join(' | ')
    }).join('\n')

    const prompt = `请对以下数据库表进行结构体检，分析命名规范、字段冗余、索引缺失、约束问题等，并给出风险等级和建议：\n\n表名: ${tableName}\n数据库类型: ${dbType.value}\n\n字段信息:\n${columnsInfo}\n\n请输出结构化的体检报告，包含：\n1. 风险等级（严重/警告/建议）\n2. 问题分类（命名/类型/索引/约束/注释）\n3. 问题描述\n4. 建议修复方案（含DDL）`

    const res = await explainSql(prompt, undefined)
    openAiDialog({ title: 'AI 结构体检', content: res, icon: '🔍', hint: 'AI 建议仅供参考，执行 DDL 前请确认' })
  } catch (e: any) {
    openAiDialog({ title: 'AI 结构体检', error: e?.message || 'AI 体检失败', icon: '🔍' })
  }
}

async function runAiCommentGen() {
  const rows = resultState.value.rows ?? []
  if (!rows.length || metaInfo.value?.metaKey !== 'columns') return
  openAiDialog({ title: 'AI 生成注释', loading: true, icon: '📝' })
  try {
    const tableName = metaInfo.value?.tableKey || ''
    const columnsInfo = rows.map((r: any) => {
      const parts: string[] = []
      if (r.column_name) parts.push(`列名: ${r.column_name}`)
      if (r.data_type) parts.push(`类型: ${r.data_type}`)
      if (r.comment) parts.push(`现有注释: ${r.comment}`)
      return parts.join(' | ')
    }).join('\n')

    const prompt = `请根据字段名和数据类型，为以下数据库表生成中文注释。已有注释的字段请给出优化建议，无注释的字段请生成合适的业务注释：\n\n表名: ${tableName}\n数据库类型: ${dbType.value}\n\n字段信息:\n${columnsInfo}\n\n请严格按以下格式输出：\n1. 表注释建议\n2. 字段注释建议（列名 → 建议注释，已有注释的标注「原注释」并给出优化建议）\n3. 生成的 COMMENT DDL（${dbType.value} 方言），必须用 \`\`\`sql 代码块包裹，确保可以直接执行`

    const res = await explainSql(prompt, undefined)
    openAiDialog({ title: 'AI 生成注释', content: res, icon: '📝', showExecute: true, hint: '已有注释不会被覆盖，请先确认建议后再执行 DDL' })
  } catch (e: any) {
    openAiDialog({ title: 'AI 生成注释', error: e?.message || 'AI 注释生成失败', icon: '📝' })
  }
}

onMounted(() => { loadMeta() })
onActivated(() => {
  if (status.value === 'idle') loadMeta()
})
</script>

<style scoped>
.meta-tab {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
.meta-tab-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex: 1;
  color: var(--text-secondary);
  font-size: 13px;
}
.meta-tab-status-error {
  flex-direction: column;
  gap: 12px;
}
.meta-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  border-bottom: 1px solid var(--border-color);
}
.meta-toolbar-title {
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
}
</style>
