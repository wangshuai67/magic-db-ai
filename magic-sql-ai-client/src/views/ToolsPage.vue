<template>
  <div class="tools-page">
    <!-- Card grid mode -->
    <div class="page-header">
      <h2>{{ translateOr('toolMarket.pageTitle', '工具中心') }}</h2>
      <p>{{ translateOr('toolMarket.pageSubtitle', '数据管理、结构对比、运维监控、AI 增强工具集') }}</p>
      <div style="display:flex;gap:8px;align-items:center">
        <el-input
          v-model="searchText"
          :placeholder="translateOr('toolMarket.searchToolsPlaceholder', '搜索工具…')"
          prefix-icon="Search"
          clearable
          size="default"
          style="max-width: 320px"
        />
        <el-button size="default" @click="openToolHost('exportTasks')">{{ translateOr('toolMarket.exportTasks', '导出任务') }}</el-button>
        <el-button size="default" @click="openToolHost('toolRecords')">{{ translateOr('toolMarket.usageRecords', '使用记录') }}</el-button>
      </div>
    </div>

    <div v-for="cat in categories" :key="cat.key" class="tool-section">
      <div class="section-title">{{ getCategoryLabel(cat) }}</div>
      <div class="card-grid">
        <ToolCard
          v-for="tool in filteredTools(cat.key)"
          :key="tool.id"
          :tool="tool"
          density="comfortable"
          @select="onToolClick"
        />
      </div>
    </div>

    <!-- Connection selector for dialog-based tools -->
    <ConnectionSelectorDialog
      v-model:visible="connSelectorVisible"
      :title="translateOrWith('dataToolsShared.connectionSelectorTitle', `选择数据源 — ${pendingToolName}`, { name: pendingToolName })"
      @confirm="onConnSelected"
    />

    <!-- Existing dialog tools -->
    <DataSyncDialog
      v-model:visible="dialogs.dataSync"
      :connection-id="dialogCtx.connectionId"
      :database="dialogCtx.database"
      :schema-name="dialogCtx.schemaName"
      :db-type="dialogCtx.dbType"
    />
    <DataCompareDialog
      v-model:visible="dialogs.dataCompare"
      :connection-id="dialogCtx.connectionId"
      :database="dialogCtx.database"
      :schema-name="dialogCtx.schemaName"
      :db-type="dialogCtx.dbType"
    />
    <DataTransferDialog
      v-model:visible="dialogs.dataTransfer"
      :connection-id="dialogCtx.connectionId"
      :database="dialogCtx.database"
      :schema-name="dialogCtx.schemaName"
      :db-type="dialogCtx.dbType"
    />
    <DataTransferDialog
      v-model:visible="dialogs.dataMigration"
      :connection-id="dialogCtx.connectionId"
      :database="dialogCtx.database"
      :schema-name="dialogCtx.schemaName"
      :db-type="dialogCtx.dbType"
      mode="migration"
    />
    <ImportWizard
      v-model:visible="dialogs.importWizard"
      :connection-id="dialogCtx.connectionId"
      :database="dialogCtx.database"
      :schema-name="dialogCtx.schemaName"
      :table-name="dialogCtx.tableName"
      :table-columns="dialogCtx.tableColumns"
      :table-column-types="dialogCtx.tableColumnTypes"
      :db-type="dialogCtx.dbType"
    />
    <ErDiagram
      v-model:visible="dialogs.erDiagram"
      :connection-id="dialogCtx.connectionId"
      :database="dialogCtx.database"
      :schema-name="dialogCtx.schemaName"
      :db-type="dialogCtx.dbType"
      :tables="dialogCtx.tables"
    />
    <ErModeling
      v-model:visible="dialogs.erModeling"
      :connection-id="dialogCtx.connectionId"
      :database="dialogCtx.database"
      :schema-name="dialogCtx.schemaName"
      :db-type="dialogCtx.dbType"
      :tables="dialogCtx.tables"
      @send-sql="sendErForwardSqlToWorkbench"
    />

    <!-- DDL Export dialog (inline) -->
    <el-dialog v-model="dialogs.ddlExport" :title="translateOr('tools.ddlExport.title', 'DDL 导出')" width="440px" class="tool-form-dialog">
      <el-form label-width="100px" size="default">
        <el-form-item :label="translateOr('tools.ddlExport.dataSource', '数据源')">
          <span>{{ dialogCtx.connectionId ? getDsName(dialogCtx.connectionId) : '—' }}</span>
        </el-form-item>
        <el-form-item :label="translateOr('tools.ddlExport.database', '数据库')">
          <span>{{ dialogCtx.database }}</span>
        </el-form-item>
        <el-form-item :label="translateOr('tools.ddlExport.includeIndexes', '包含索引')">
          <el-switch v-model="ddlOpts.includeIndexes" />
        </el-form-item>
        <el-form-item :label="translateOr('tools.ddlExport.includeForeignKeys', '包含外键')">
          <el-switch v-model="ddlOpts.includeForeignKeys" />
        </el-form-item>
        <el-form-item :label="translateOr('tools.ddlExport.includeViews', '包含视图')">
          <el-switch v-model="ddlOpts.includeViews" />
        </el-form-item>
        <el-form-item :label="translateOr('tools.ddlExport.includeProcedures', '包含存储过程/触发器')">
          <el-switch v-model="ddlOpts.includeProcedures" />
        </el-form-item>
      </el-form>
      <template #footer>
        <div class="dlg-footer">
          <div></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" @click="dialogs.ddlExport = false">{{ translateOr('tools.ddlExport.cancel', '取消') }}</el-button>
            <el-button type="primary" class="dlg-btn" :loading="ddlLoading" @click="doDdlExport">{{ translateOr('tools.ddlExport.export', '导出 SQL 文件') }}</el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <!-- Batch SQL dialog (inline) -->
    <!-- SQL script runner -->
    <el-dialog v-model="dialogs.batchSql" :title="translateOr('tools.batchSql.title', 'SQL 脚本执行器')" width="820px" top="4vh" class="tool-form-dialog">
      <div class="script-runner">
        <div class="script-runner-toolbar">
          <input ref="batchFileInputRef" type="file" accept=".sql,.zip,text/sql,text/plain,application/zip" multiple hidden @change="onBatchFilesSelected" />
          <div class="script-runner-summary">
            <strong>{{ batchFiles.length ? `${batchFiles.length} ${translateOr('tools.batchSql.filesCount', '个文件')}` : translateOr('tools.batchSql.noFilesSelected', '未选择文件') }}</strong>
            <span>{{ translateOr('common.total', '共') }} {{ batchTotalStatements }} {{ translateOr('tools.batchSql.totalStatements', '条 SQL，支持 zip 内脚本解压后按下方顺序执行') }}</span>
          </div>
          <div class="script-runner-actions">
            <el-button size="small" @click="pickBatchFiles">{{ translateOr('tools.batchSql.selectFiles', '选择 .sql / .zip 文件') }}</el-button>
            <el-button size="small" :disabled="batchFiles.length < 2 || batchRunning" @click="sortBatchFilesByName">{{ translateOr('tools.batchSql.sortByName', '按文件名排序') }}</el-button>
            <el-button size="small" :disabled="!batchFiles.length || batchRunning" @click="clearBatchFiles">{{ translateOr('tools.batchSql.clear', '清空') }}</el-button>
          </div>
        </div>

        <el-empty v-if="!batchFiles.length" :description="translateOr('tools.batchSql.emptyHint', '请选择一个或多个 .sql / .zip 文件，可通过上移/下移调整执行顺序')" />
        <el-scrollbar v-else max-height="220px" class="script-file-list">
          <div v-for="(file, index) in batchFiles" :key="file.id" class="script-file-row">
            <span class="script-file-order">{{ index + 1 }}</span>
            <div class="script-file-main">
              <div class="script-file-name">{{ file.name }}</div>
              <div class="script-file-meta">{{ formatFileSize(file.size) }} · {{ file.statements.length }} {{ translateOr('tools.batchSql.statements', '条 SQL') }}</div>
            </div>
            <div class="script-file-controls">
              <el-button link size="small" :disabled="index === 0 || batchRunning" @click="moveBatchFile(index, -1)">{{ translateOr('tools.batchSql.moveUp', '上移') }}</el-button>
              <el-button link size="small" :disabled="index === batchFiles.length - 1 || batchRunning" @click="moveBatchFile(index, 1)">{{ translateOr('tools.batchSql.moveDown', '下移') }}</el-button>
              <el-button link size="small" type="danger" :disabled="batchRunning" @click="removeBatchFile(index)">{{ translateOr('tools.batchSql.delete', '删除') }}</el-button>
            </div>
          </div>
        </el-scrollbar>

        <el-form label-width="92px" class="script-strategy-form">
          <el-form-item :label="translateOr('tools.batchSql.executionStrategy', '执行策略')">
            <el-radio-group v-model="batchStrategy" :disabled="batchRunning">
              <el-radio-button label="file">{{ translateOr('tools.batchSql.strategyFile', '按文件事务') }}</el-radio-button>
              <el-radio-button label="all">{{ translateOr('tools.batchSql.strategyAll', '整体事务') }}</el-radio-button>
              <el-radio-button label="statement">{{ translateOr('tools.batchSql.strategyStatement', '按语句执行') }}</el-radio-button>
            </el-radio-group>
          </el-form-item>
          <el-form-item :label="translateOr('tools.batchSql.errorStrategy', '错误策略')">
            <el-switch v-model="batchStopOnError" :disabled="batchRunning" :active-text="translateOr('tools.batchSql.stopOnError', '遇错停止')" :inactive-text="translateOr('tools.batchSql.continueOnError', '遇错继续')" />
          </el-form-item>
        </el-form>

        <el-alert :title="batchStrategyTip" type="info" :closable="false" show-icon class="script-strategy-tip" />

        <div v-if="batchResults.length" class="script-results">
          <el-progress
            :percentage="batchProgress"
            :status="batchResults.some(r => !r.ok) ? 'exception' : batchRunning ? undefined : 'success'"
            style="margin-bottom:8px"
          />
          <el-scrollbar max-height="220px">
            <div v-for="(r, i) in batchResults" :key="i" class="batch-result-row">
              <el-tag :type="r.ok ? 'success' : 'danger'" size="small">{{ r.ok ? translateOr('tools.batchSql.success', '成功') : translateOr('tools.batchSql.failed', '失败') }}</el-tag>
              <span class="batch-file-name">{{ r.fileName }} #{{ r.statementIndex }}</span>
              <span class="batch-time">{{ r.time }}ms</span>
              <span v-if="!r.ok" class="batch-err">{{ r.msg }}</span>
            </div>
          </el-scrollbar>
        </div>
      </div>
      <template #footer>
        <div class="dlg-footer">
          <div></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" :disabled="batchRunning" @click="dialogs.batchSql = false">{{ translateOr('tools.batchSql.close', '关闭') }}</el-button>
            <el-button type="primary" class="dlg-btn" :loading="batchRunning" :disabled="!batchTotalStatements" @click="runBatchSql">{{ translateOr('tools.batchSql.execute', '执行脚本') }}</el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <!-- Embedded tool dialogs -->
    <ToolHostDialog v-model="toolDialogs.schemaCompare" :title="translateOr('tools.dialogTitles.schemaCompare', '结构对比')" padding="none" layout="workspace" scroll="content">
      <SchemaCompare />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.backupRestore" :title="translateOr('tools.dialogTitles.backupRestore', '数据备份与恢复')">
      <BackupRestore />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.serverMonitor" :title="translateOr('tools.dialogTitles.serverMonitor', '服务器监控')" layout="workspace" scroll="content">
      <ServerMonitor />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.dataDictionary" :title="translateOr('tools.dialogTitles.dataDictionary', '数据字典')" layout="workspace" scroll="content">
      <DataDictionary />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.sqlSnippets" :title="translateOr('tools.dialogTitles.sqlSnippets', 'SQL 代码片段')" layout="workspace" scroll="content">
      <SqlSnippets />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.execPlan" :title="translateOr('tools.dialogTitles.execPlan', '可视化执行计划')" layout="workspace" scroll="content">
      <ExecPlan />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.dataGenerator" :title="translateOr('dataToolsShared.hostTitles.dataGenerator', '数据生成器')">
      <DataGenerator />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.bigDataExport" :title="translateOr('dataToolsShared.hostTitles.bigDataExport', '大数据导出')" padding="compact">
      <BigDataExport @open-tasks="switchToolHost('bigDataExport', 'exportTasks')" />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.exportTasks" :title="translateOr('dataToolsShared.hostTitles.exportTasks', '导出任务')" layout="table" scroll="content">
      <DataExportTaskList @create-export="switchToolHost('exportTasks', 'bigDataExport')" />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.toolRecords" :title="translateOr('dataToolsShared.hostTitles.usageRecords', '工具使用记录')" layout="table" scroll="content">
      <ToolUsageRecordList />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.migrationAssessment" :title="translateOr('tools.dialogTitles.migrationAssessment', '迁移兼容性评估')" layout="workspace" scroll="content">
      <MigrationAssessment />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.sqlCompatRewrite" :title="translateOr('tools.dialogTitles.sqlCompatRewrite', 'SQL兼容性改写')" layout="workspace" scroll="content">
      <SqlCompatRewrite />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.migrationWizard" :title="translateOr('tools.dialogTitles.migrationWizard', '迁移执行向导')" layout="workspace" scroll="content">
      <MigrationWizard />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.migrationValidation" :title="translateOr('tools.dialogTitles.migrationValidation', '迁移一致性校验')" layout="workspace" scroll="content">
      <MigrationValidation />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.biDashboard" :title="translateOr('tools.dialogTitles.biDashboard', 'BI 仪表盘')" layout="workspace" scroll="content">
      <BiDashboard />
    </ToolHostDialog>
    <el-dialog v-model="aiToolVisible" :title="aiToolTitle" width="720px" top="8vh" destroy-on-close class="tool-form-dialog">
      <div class="ai-tool-dialog">
        <div class="ai-tool-desc">{{ aiToolDescription }}</div>
        <el-input
          v-model="aiToolScenario"
          type="textarea"
          :rows="5"
          :placeholder="aiToolPlaceholder"
        />
        <div class="ai-tool-actions">
          <el-button class="ai-btn-ghost" @click="aiToolVisible = false">{{ translateOr('tools.aiTool.close', '关闭') }}</el-button>
          <el-button class="ai-btn-primary" :loading="aiToolLoading" :disabled="!aiToolScenario.trim()" @click="runAiToolAnalysis">
            {{ translateOr('tools.aiTool.generate', '生成建议') }}
          </el-button>
        </div>
        <div v-if="aiToolResult || aiToolLoading" class="ai-tool-result">
          <div class="ai-tool-result-title">{{ translateOr('tools.aiTool.resultTitle', 'AI 建议') }}</div>
          <el-skeleton v-if="aiToolLoading && !aiToolResult" animated :rows="4" />
          <pre v-else>{{ aiToolResult }}</pre>
        </div>
      </div>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { translateOr, translateOrWith } from '../utils/i18nText'
import { ElMessage } from 'element-plus'
import { unzipSync, strFromU8 } from 'fflate'
import ToolCard from '../components/tools/ToolCard.vue'
import { TOOL_CATEGORIES } from '../tool-center/catalog'
import { useToolLauncher, getToolCategoryLabel, getToolName } from '../composables/useToolLauncher'
import type { ToolItem, ToolCategory } from '../tool-center/types'
import { useDataSourceStore } from '../stores/datasource'
import { exportDatabaseDdl, getTableDetail, getTables } from '../api/metadata'
import { executeSql } from '../api/sql'
import { explainSql } from '../api/ai'
import { isRelationalToolUnsupportedDbType } from '../utils/dbTypeGuards'
import { saveText } from '../utils/fileDownload'
import ConnectionSelectorDialog from '../components/tools/ConnectionSelectorDialog.vue'
import DataSyncDialog from '../components/workbench/DataSyncDialog.vue'
import DataCompareDialog from '../components/workbench/DataCompareDialog.vue'
import DataTransferDialog from '../components/workbench/DataTransferDialog.vue'
import ImportWizard from '../components/workbench/ImportWizard.vue'
import ErDiagram from '../components/workbench/ErDiagram.vue'

// Embedded tool components
import BackupRestore from '../components/tools/BackupRestore.vue'
import ServerMonitor from '../components/tools/ServerMonitor.vue'
import ErModeling from '../components/tools/ErModeling.vue'
import DataGenerator from '../components/tools/DataGenerator.vue'
import BigDataExport from '../components/tools/BigDataExport.vue'
import DataExportTaskList from '../components/tools/DataExportTaskList.vue'
import DataDictionary from '../components/tools/DataDictionary.vue'
import SqlSnippets from '../components/tools/SqlSnippets.vue'
import ExecPlan from '../components/tools/ExecPlan.vue'
import ToolUsageRecordList from '../components/tools/ToolUsageRecordList.vue'
import MigrationValidation from '../components/tools/MigrationValidation.vue'
import MigrationAssessment from '../components/tools/MigrationAssessment.vue'
import SqlCompatRewrite from '../components/tools/SqlCompatRewrite.vue'
import MigrationWizard from '../components/tools/MigrationWizard.vue'
import BiDashboard from '../components/tools/BiDashboard.vue'
import ToolHostDialog from '../components/tools/ToolHostDialog.vue'
import SchemaCompare from './SchemaCompare.vue'

const router = useRouter()
const route = useRoute()
const dsStore = useDataSourceStore()

const categories = TOOL_CATEGORIES
const searchText = ref('')
const { filteredTools } = useToolLauncher('page', searchText)

function getCategoryLabel(category: ToolCategory) {
  return getToolCategoryLabel(category)
}

const toolDialogs = ref({
  schemaCompare: false,
  backupRestore: false,
  serverMonitor: false,
  dataDictionary: false,
  sqlSnippets: false,
  execPlan: false,
  dataGenerator: false,
  bigDataExport: false,
  exportTasks: false,
  toolRecords: false,
  migrationAssessment: false,
  sqlCompatRewrite: false,
  migrationWizard: false,
  migrationValidation: false,
  biDashboard: false,
})

type ToolDialogKey = keyof typeof toolDialogs.value

function openToolHost(key: ToolDialogKey) {
  toolDialogs.value[key] = true
}

function switchToolHost(from: ToolDialogKey, to: ToolDialogKey) {
  toolDialogs.value[from] = false
  toolDialogs.value[to] = true
}

watch(() => route.query.tool, (tool) => {
  if (tool === 'big-data-export') {
    openToolHost('bigDataExport')
  } else if (tool === 'export-tasks') {
    openToolHost('exportTasks')
  }
}, { immediate: true })

const aiToolVisible = ref(false)
const aiToolLoading = ref(false)
const aiToolAction = ref<ToolItem['aiAction']>('syncStrategy')
const aiToolScenario = ref('')
const aiToolResult = ref('')

const aiToolTitle = computed(() => {
  if (aiToolAction.value === 'compareDiff') return 'AI 解释差异原因'
  if (aiToolAction.value === 'generatorRules') return 'AI 推断生成规则'
  return 'AI 推荐同步策略'
})

const aiToolDescription = computed(() => {
  if (aiToolAction.value === 'compareDiff') return '粘贴数据对比结果、差异样例或字段变化，AI 会给出可能原因和下一步核查建议。'
  if (aiToolAction.value === 'generatorRules') return '数据生成器已接入后端 AI 推断规则。请选择数据源、数据库和目标表后点击「AI推断规则」。'
  return '描述源端、目标端、同步频率、数据量和约束，AI 会推荐同步范围、冲突策略、校验方式和回滚预案。'
})

const aiToolPlaceholder = computed(() => {
  if (aiToolAction.value === 'compareDiff') return '例如：orders 表目标库比源库少 128 行，主要集中在 status=PAID，updated_at 在昨天 20:00 后...'
  return '例如：MySQL orders 每 5 分钟同步到 PostgreSQL 数仓，日增 200 万行，需要保留软删除并支持失败回滚...'
})


// --- Dialog tool state ---
const connSelectorVisible = ref(false)
const pendingDialogKey = ref('')
const pendingTool = ref<ToolItem>()
const pendingToolName = computed(() => pendingTool.value ? getToolName(pendingTool.value) : '')

const dialogCtx = ref<{ connectionId: number; database: string; dbType: string; schemaName?: string; tables: string[]; tableName: string; tableColumns: string[]; tableColumnTypes: Record<string, string> }>({
  connectionId: 0, database: '', dbType: '', schemaName: undefined, tables: [], tableName: '', tableColumns: [], tableColumnTypes: {}
})

function relationalToolUnsupportedText(dbType?: string): string {
  const label = dbType || translateOr('dataToolsShared.currentDataSource', '当前数据源')
  return translateOrWith(
    'dataToolsShared.relationalToolUnsupported',
    `${label} 不支持关系型数据库工具，请使用对应的 NoSQL/Kafka 专用能力。`,
    { label }
  )
}

type ErForwardSqlPayload = {
  sql: string
  connectionId: number
  database: string
  schemaName?: string
}

function sendErForwardSqlToWorkbench(payload: ErForwardSqlPayload) {
  sessionStorage.setItem('workbench.pendingSql', payload.sql)
  sessionStorage.setItem('workbench.pendingConnectionId', String(payload.connectionId))
  sessionStorage.setItem('workbench.pendingDatabase', payload.database)
  if (payload.schemaName) sessionStorage.setItem('workbench.pendingSchemaName', payload.schemaName)
  else sessionStorage.removeItem('workbench.pendingSchemaName')
  dialogs.value.erModeling = false
  router.push('/workspace')
}

const dialogs = ref<Record<string, boolean>>({
  dataSync: false, dataCompare: false, dataTransfer: false, dataMigration: false,
  importWizard: false, erDiagram: false, erModeling: false, ddlExport: false, batchSql: false
})

function onToolClick(tool: ToolItem) {
  if (tool.launchType === 'page') {
    router.push(tool.route!)
  } else if (tool.launchType === 'dialog') {
    pendingDialogKey.value = tool.dialogKey!
    pendingTool.value = tool
    connSelectorVisible.value = true
  } else if (tool.launchType === 'embedded') {
    if (tool.embeddedKey) {
      openToolHost(tool.embeddedKey as ToolDialogKey)
    }
  } else if (tool.launchType === 'ai') {
    openAiTool(tool)
  }
}

function openAiTool(tool: ToolItem) {
  if (tool.aiAction === 'generatorRules') {
    openToolHost('dataGenerator')
    ElMessage.info('请在数据生成器中选择目标表后点击「AI推断规则」')
    return
  }
  aiToolAction.value = tool.aiAction || 'syncStrategy'
  aiToolScenario.value = ''
  aiToolResult.value = ''
  aiToolVisible.value = true
}

function buildAiToolPrompt() {
  const scenario = aiToolScenario.value.trim()
  if (aiToolAction.value === 'compareDiff') {
    return [
      '你是数据库数据对比诊断助手。请根据以下差异信息分析可能原因，并给出可执行的排查步骤。',
      '输出要求：',
      '1. 可能原因按概率排序。',
      '2. 每个原因给出验证 SQL 或检查项。',
      '3. 标出是否可能由同步延迟、主键映射、时区、过滤条件、类型转换或软删除导致。',
      '4. 不要编造不存在的表结构。',
      '',
      '差异信息：',
      scenario
    ].join('\n')
  }
  return [
    '你是数据库同步方案顾问。请根据以下场景推荐数据同步策略。',
    '输出要求：',
    '1. 推荐同步模式：全量、增量、CDC 或混合。',
    '2. 说明主键/水位字段/删除处理/冲突处理。',
    '3. 给出校验、重试、回滚和限流建议。',
    '4. 标出高风险点和上线前检查清单。',
    '',
    '同步场景：',
    scenario
  ].join('\n')
}

async function runAiToolAnalysis() {
  if (!aiToolScenario.value.trim() || aiToolLoading.value) return
  aiToolLoading.value = true
  aiToolResult.value = ''
  try {
    const res = await explainSql(buildAiToolPrompt())
    aiToolResult.value = String((res as any)?.data ?? res ?? '')
  } catch (e: any) {
    ElMessage.error(e?.message || 'AI 建议生成失败')
  } finally {
    aiToolLoading.value = false
  }
}

async function onConnSelected(payload: { connectionId: number; database: string; dbType: string; schemaName?: string }) {
  dialogCtx.value = { ...payload, tables: [], tableName: '', tableColumns: [], tableColumnTypes: {} }

  // Load table list for ER Diagram and ER Modeling
  if (pendingDialogKey.value === 'erDiagram' || pendingDialogKey.value === 'importWizard' || pendingDialogKey.value === 'erModeling') {
    try {
      const list = await getTables(payload.connectionId, payload.database, payload.schemaName)
      dialogCtx.value.tables = Array.isArray(list) ? list.filter(Boolean).map(String) : []
      if (dialogCtx.value.tables.length > 0) {
        dialogCtx.value.tableName = dialogCtx.value.tables[0]
      }
      if (pendingDialogKey.value === 'importWizard' && dialogCtx.value.tableName) {
        const detail = await getTableDetail(
          payload.connectionId,
          dialogCtx.value.tableName,
          payload.database,
          payload.schemaName,
        )
        dialogCtx.value.tableColumns = (detail.columns || []).map(column => column.columnName)
        dialogCtx.value.tableColumnTypes = Object.fromEntries(
          (detail.columns || []).map(column => [column.columnName, column.dataType]),
        )
      }
    } catch { /* ignore */ }
  }

  dialogs.value[pendingDialogKey.value] = true
}

function getDsName(id: number) {
  return dsStore.dataSourceList.find(d => d.id === id)?.name || String(id)
}

// --- DDL Export ---
const ddlOpts = ref({ includeIndexes: true, includeForeignKeys: true, includeViews: false, includeProcedures: false })
const ddlLoading = ref(false)

async function doDdlExport() {
  const ctx = dialogCtx.value
  if (!ctx.connectionId) return
  if (isRelationalToolUnsupportedDbType(ctx.dbType)) {
    ElMessage.warning(relationalToolUnsupportedText(ctx.dbType))
    return
  }
  ddlLoading.value = true
  try {
    const res = await exportDatabaseDdl(ctx.connectionId, ctx.database, ctx.schemaName, ddlOpts.value.includeIndexes, ddlOpts.value.includeForeignKeys, ddlOpts.value.includeViews, ddlOpts.value.includeProcedures)
    const ddl = (res as any)?.data ?? String(res)
    const saved = await saveText(`${ctx.database}_ddl.sql`, ddl, 'text/sql')
    if (saved) {
      ElMessage.success('DDL 导出成功')
      dialogs.value.ddlExport = false
    }
  } catch (e: any) {
    ElMessage.error(e?.message || '导出失败')
  } finally {
    ddlLoading.value = false
  }
}

// --- SQL script runner ---
type BatchStrategy = 'file' | 'all' | 'statement'
interface BatchSqlFile {
  id: string
  name: string
  size: number
  statements: string[]
}

const batchFileInputRef = ref<HTMLInputElement | null>(null)
const batchFiles = ref<BatchSqlFile[]>([])
const batchResults = ref<{ ok: boolean; time: number; msg?: string; sql: string; fileName: string; statementIndex: number }[]>([])
const batchRunning = ref(false)
const batchStrategy = ref<BatchStrategy>('file')
const batchStopOnError = ref(true)

const batchTotalStatements = computed(() => batchFiles.value.reduce((total, file) => total + file.statements.length, 0))
const batchProgress = computed(() => {
  if (!batchTotalStatements.value) return 0
  return Math.round((batchResults.value.length / batchTotalStatements.value) * 100)
})
const batchStrategyTip = computed(() => {
  if (batchStrategy.value === 'all') return '整体事务：所有文件合并在一个事务中执行，任一失败将由服务端回滚整个批次。'
  if (batchStrategy.value === 'statement') return '按语句执行：每条 SQL 独立提交，适合幂等修复脚本；失败后是否继续由错误处理决定。'
  return '按文件事务：每个文件独立事务，默认推荐，当前文件失败不会回滚已完成文件。'
})

function splitSqlScript(content: string) {
  return content
    .split(';')
    .map(sql => sql.trim())
    .filter(Boolean)
}

function formatFileSize(size: number) {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

function pickBatchFiles() {
  batchFileInputRef.value?.click()
}

function isZipFile(file: File) {
  return file.name.toLowerCase().endsWith('.zip') || file.type === 'application/zip'
}

function isSqlFileName(name: string) {
  return name.toLowerCase().endsWith('.sql')
}

function makeBatchSqlFile(name: string, size: number, content: string, sourceKey: string): BatchSqlFile {
  return {
    id: `${sourceKey}-${Math.random().toString(36).slice(2)}`,
    name,
    size,
    statements: splitSqlScript(content)
  }
}

async function loadBatchSqlFiles(file: File): Promise<BatchSqlFile[]> {
  if (!isZipFile(file)) {
    const text = await file.text()
    return [makeBatchSqlFile(file.name, file.size, text, `${file.name}-${file.size}-${file.lastModified}`)]
  }
  try {
    const entries = unzipSync(new Uint8Array(await file.arrayBuffer()))
    return Object.entries(entries)
      .filter(([entryName]) => isSqlFileName(entryName))
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
      .map(([entryName, bytes]) => makeBatchSqlFile(`${file.name} / ${entryName}`, bytes.byteLength, strFromU8(bytes), `${file.name}-${file.size}-${file.lastModified}-${entryName}`))
  } catch (e: any) {
    ElMessage.warning(`${file.name} 解压失败，已跳过：${e?.message || '不支持的 zip 文件'}`)
    return []
  }
}

async function onBatchFilesSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  if (!files.length) return
  const loadedGroups = await Promise.all(files.map(loadBatchSqlFiles))
  const loaded = loadedGroups.flat()
  batchFiles.value.push(...loaded.filter(file => file.statements.length > 0))
  if (loaded.some(file => file.statements.length === 0)) ElMessage.warning('已跳过未解析出 SQL 的文件')
  batchResults.value = []
  input.value = ''
}


function sortBatchFilesByName() {
  batchFiles.value = [...batchFiles.value].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
}

function clearBatchFiles() {
  batchFiles.value = []
  batchResults.value = []
}

function removeBatchFile(index: number) {
  batchFiles.value.splice(index, 1)
  batchResults.value = []
}

function moveBatchFile(index: number, offset: number) {
  const nextIndex = index + offset
  if (nextIndex < 0 || nextIndex >= batchFiles.value.length) return
  const next = [...batchFiles.value]
  const [item] = next.splice(index, 1)
  next.splice(nextIndex, 0, item)
  batchFiles.value = next
}

async function executeBatchStatement(sql: string, fileName: string, statementIndex: number, transactional: boolean) {
  const ctx = dialogCtx.value
  const t0 = Date.now()
  try {
    await executeSql({
      dataSourceId: ctx.connectionId!,
      databaseName: ctx.database,
      schemaName: ctx.schemaName,
      sql,
      stopOnError: true,
      transactional
    })
    batchResults.value.push({ ok: true, time: Date.now() - t0, sql, fileName, statementIndex })
    return true
  } catch (e: any) {
    batchResults.value.push({ ok: false, time: Date.now() - t0, msg: e?.message || '执行脚本', sql, fileName, statementIndex })
    return false
  }
}

async function runBatchSql() {
  const ctx = dialogCtx.value
  if (!ctx.connectionId || !batchTotalStatements.value) return
  if (isRelationalToolUnsupportedDbType(ctx.dbType)) {
    ElMessage.warning(relationalToolUnsupportedText(ctx.dbType))
    return
  }
  batchResults.value = []
  batchRunning.value = true
  try {
    if (batchStrategy.value === 'all') {
      const sql = batchFiles.value.flatMap(file => file.statements).join(';\n')
      await executeBatchStatement(sql, '执行脚本', 1, true)
    } else {
      for (const file of batchFiles.value) {
        if (batchStrategy.value === 'file') {
          const ok = await executeBatchStatement(file.statements.join(';\n'), file.name, 1, true)
          if (!ok && batchStopOnError.value) break
        } else {
          for (let index = 0; index < file.statements.length; index += 1) {
            const ok = await executeBatchStatement(file.statements[index], file.name, index + 1, false)
            if (!ok && batchStopOnError.value) return
          }
        }
      }
    }
    const successCount = batchResults.value.filter(r => r.ok).length
    const failCount = batchResults.value.length - successCount
    if (failCount) ElMessage.warning(`执行完成：${successCount} 成功，${failCount} 失败`)
    else ElMessage.success(`执行完成：${successCount} 成功`)
  } finally {
    batchRunning.value = false
  }
}

</script>

<style scoped>
.tools-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  color: var(--text-primary);
  overflow: auto;
}
.page-header {
  padding: 20px 24px 12px;
}
.page-header h2 {
  font-size: 20px;
  margin: 0 0 4px;
}
.page-header p {
  color: var(--text-secondary);
  font-size: 13px;
  margin: 0 0 14px;
}
.page-header > div {
  flex-wrap: wrap;
}
.tool-section {
  padding: 0 24px 16px;
}
.section-title {
  font-size: 13px;
  color: var(--text-secondary);
  margin-bottom: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
}
.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 10px;
}
.tool-card {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  background: var(--bg-panel);
  border: 1px solid var(--border-color);
  border-radius: 10px;
  color: inherit;
  cursor: pointer;
  font: inherit;
  text-align: left;
  transition: all 0.15s ease;
}
.tool-card:hover,
.tool-card:focus-visible {
  border-color: color-mix(in srgb, var(--accent) 50%, var(--border-color));
  background: color-mix(in srgb, var(--accent) 8%, var(--bg-elevated));
  transform: translateY(-1px);
  box-shadow: 0 2px 8px color-mix(in srgb, var(--accent) 12%, transparent);
  outline: none;
}
.card-icon {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.card-icon.icon-data {
  background: color-mix(in srgb, #6366f1 10%, var(--bg-elevated));
  border: 1px solid color-mix(in srgb, #6366f1 20%, var(--border-color));
}
.card-icon.icon-structure {
  background: color-mix(in srgb, #0ea5e9 10%, var(--bg-elevated));
  border: 1px solid color-mix(in srgb, #0ea5e9 20%, var(--border-color));
}
.card-icon.icon-ops {
  background: color-mix(in srgb, #f59e0b 10%, var(--bg-elevated));
  border: 1px solid color-mix(in srgb, #f59e0b 20%, var(--border-color));
}
.card-icon.icon-aibi {
  background: color-mix(in srgb, #10b981 10%, var(--bg-elevated));
  border: 1px solid color-mix(in srgb, #10b981 20%, var(--border-color));
}
.card-body {
  flex: 1;
  min-width: 0;
}
.card-name {
  font-size: 14px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 2px;
}
.status-tag {
  transform: scale(0.85);
  transform-origin: left;
}
.card-desc {
  font-size: 12px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.card-arrow {
  color: var(--text-muted);
  font-size: 14px;
  flex-shrink: 0;
}
/* Batch SQL */
.batch-result-row {
  padding: 4px 0;
  border-bottom: 1px solid var(--border-color);
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.batch-time { color: var(--text-muted); }
.batch-err { color: var(--danger); }
.ai-tool-dialog {
  display: grid;
  gap: 12px;
}
.ai-tool-desc {
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--ai-primary) 26%, var(--border-color));
  border-radius: 8px;
  background: var(--ai-surface);
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.6;
}
.ai-tool-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.ai-tool-result {
  border: 1px solid var(--ai-border);
  border-radius: 8px;
  background: var(--bg-elevated);
  padding: 12px;
}
.ai-tool-result-title {
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 8px;
}
.ai-tool-result pre {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--text-primary);
  font-size: 13px;
  line-height: 1.7;
  font-family: inherit;
}

@media (max-width: 720px) {
  .page-header {
    padding: 16px 16px 10px;
  }
  .page-header > div,
  .page-header :deep(.el-input),
  .page-header :deep(.el-button) {
    width: 100%;
    max-width: none !important;
  }
  .tool-section {
    padding: 0 16px 14px;
  }
  .card-grid {
    grid-template-columns: 1fr;
  }
}

.script-runner {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.script-runner-toolbar {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: center;
}
.script-runner-summary {
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--text-secondary);
  font-size: 12px;
}
.script-runner-summary strong {
  color: var(--text-primary);
  font-size: 14px;
}
.script-runner-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.script-file-list {
  border: 1px solid var(--border-color);
  border-radius: 8px;
}
.script-file-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-color);
}
.script-file-row:last-child {
  border-bottom: none;
}
.script-file-order {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-tertiary);
  color: var(--text-secondary);
  font-size: 12px;
}
.script-file-main {
  flex: 1;
  min-width: 0;
}
.script-file-name {
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.script-file-meta {
  margin-top: 2px;
  color: var(--text-secondary);
  font-size: 12px;
}
.script-file-controls {
  display: flex;
  gap: 6px;
}
.script-strategy-form {
  padding-top: 4px;
}
.script-strategy-form :deep(.el-form-item) {
  margin-bottom: 10px;
}
.script-strategy-tip,
.script-results {
  margin-top: 2px;
}
.batch-file-name {
  min-width: 150px;
  color: var(--text-secondary);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

</style>
