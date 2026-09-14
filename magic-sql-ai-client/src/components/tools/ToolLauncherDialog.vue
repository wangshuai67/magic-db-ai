<template>
  <el-dialog
    :model-value="visible"
    :title="translateOr('toolMarket.launcherTitle', '插件市场')"
    width="900px"
    top="6vh"
    class="tool-launcher-dialog tool-form-dialog"
    @update:model-value="$emit('update:visible', $event)"
  >
    <!-- Header: search + usage records -->
    <div class="launcher-header">
      <el-input
        v-if="activePanel === 'installed'"
        v-model="searchText"
        :placeholder="translateOr('toolMarket.searchLocalPlaceholder', '搜索本地工具…')"
        prefix-icon="Search"
        clearable
        size="default"
        style="max-width: 280px"
      />
      <el-input
        v-else
        v-model="marketSearch"
        :placeholder="translateOr('toolMarket.searchMarketPlaceholder', '搜索在线插件…')"
        prefix-icon="Search"
        clearable
        size="default"
        style="max-width: 280px"
      />
      <div class="header-actions">
        <el-radio-group v-model="activePanel" size="default" @change="onPanelChange">
          <el-radio-button label="installed">{{ translateOr('toolMarket.tabLocal', '本地工具') }}</el-radio-button>
          <el-radio-button label="market">{{ translateOr('toolMarket.tabMarket', '在线市场') }}</el-radio-button>
        </el-radio-group>
        <el-button v-if="activePanel === 'installed'" size="default" @click="openToolHost('exportTasks')">{{ translateOr('toolMarket.exportTasks', '导出任务') }}</el-button>
        <el-button v-if="activePanel === 'installed'" size="default" @click="openToolHost('toolRecords')">{{ translateOr('toolMarket.usageRecords', '使用记录') }}</el-button>
        <el-button v-else size="default" :loading="marketLoading" @click="loadMarketplace">
          <el-icon><Refresh /></el-icon>
          {{ translateOr('toolMarket.refresh', '刷新') }}
        </el-button>
      </div>
    </div>

    <!-- Tool card grid -->
    <template v-if="activePanel === 'installed'">
      <div v-for="cat in categories" :key="cat.key" class="tool-section">
        <div class="section-title">{{ getCategoryLabel(cat) }}</div>
        <div class="card-grid">
          <ToolCard
            v-for="tool in filteredTools(cat.key)"
            :key="tool.id"
            :tool="tool"
            density="compact"
            @select="onToolClick"
          />
        </div>
      </div>
    </template>
    <template v-else>
      <el-empty v-if="!marketLoading && !filteredMarketItems.length" description="暂无可安装插件" />
      <div v-else class="market-grid">
        <div v-for="item in filteredMarketItems" :key="item.pluginKey" class="market-card">
          <div class="market-card-main">
            <div class="card-icon icon-aibi">
              <DIcon :name="item.iconName || 'tools'" :size="22" />
            </div>
            <div class="market-card-body">
              <div class="market-title-row">
                <span class="market-name">{{ item.name }}</span>
                <el-tag size="small" :type="item.installed ? 'success' : 'info'">
                  {{ item.installed ? item.installedStatus || 'INSTALLED' : 'AVAILABLE' }}
                </el-tag>
              </div>
              <div class="market-desc">{{ item.description }}</div>
              <div class="market-meta">
                <span>{{ item.version }}</span>
                <span>{{ item.author || 'MagicDB' }}</span>
                <span>{{ item.category }}</span>
              </div>
            </div>
          </div>
          <div class="market-actions">
            <el-button
              v-if="!item.installed"
              type="primary"
              size="small"
              :loading="pluginBusy[item.pluginKey]"
              @click="installPlugin(item)"
            >
              安装
            </el-button>
            <template v-else>
              <el-button
                size="small"
                :loading="pluginBusy[item.pluginKey]"
                @click="setPluginEnabled(item, item.installedStatus !== 'ENABLED')"
              >
                {{ item.installedStatus === 'ENABLED' ? '停用' : '启用' }}
              </el-button>
              <el-button
                size="small"
                type="danger"
                plain
                :loading="pluginBusy[item.pluginKey]"
                @click="removePlugin(item)"
              >
                卸载
              </el-button>
            </template>
          </div>
        </div>
      </div>
    </template>

  </el-dialog>

    <!-- Connection selector (for dialog tools when no active connection) -->
    <ConnectionSelectorDialog
      v-model:visible="connSelectorVisible"
      :title="translateOrWith('dataToolsShared.connectionSelectorTitle', `选择数据源 — ${pendingToolName}`, { name: pendingToolName })"
      :show-table="TABLE_CONTEXT_TOOLS.has(pendingDialogKey)"
      :require-table="pendingDialogKey === 'importWizard'"
      @confirm="onConnSelected"
    />

    <!-- Dialog tools -->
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

    <!-- DDL Export inline dialog -->
    <el-dialog v-model="dialogs.ddlExport" title="DDL 导出" width="440px" append-to-body class="tool-form-dialog">
      <el-form label-width="100px" size="default">
        <el-form-item label="数据源">
          <span>{{ dialogCtx.connectionId ? getDsName(dialogCtx.connectionId) : '—' }}</span>
        </el-form-item>
        <el-form-item label="数据库">
          <span>{{ dialogCtx.database }}</span>
        </el-form-item>
        <el-form-item label="包含索引"><el-switch v-model="ddlOpts.includeIndexes" /></el-form-item>
        <el-form-item label="包含外键"><el-switch v-model="ddlOpts.includeForeignKeys" /></el-form-item>
        <el-form-item label="包含视图"><el-switch v-model="ddlOpts.includeViews" /></el-form-item>
        <el-form-item label="包含存储过程/触发器"><el-switch v-model="ddlOpts.includeProcedures" /></el-form-item>
      </el-form>
      <template #footer>
        <div class="dlg-footer">
          <div></div>
          <div class="dlg-footer-right">
            <el-button class="dlg-btn" @click="dialogs.ddlExport = false">取消</el-button>
            <el-button type="primary" class="dlg-btn" :loading="ddlLoading" @click="doDdlExport">导出 SQL 文件</el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <!-- Batch SQL inline dialog -->
    <!-- SQL script runner -->
    <el-dialog v-model="dialogs.batchSql" title="SQL 脚本执行器" width="820px" top="4vh" class="tool-form-dialog">
      <div class="script-runner">
        <div class="script-runner-toolbar">
          <input ref="batchFileInputRef" type="file" accept=".sql,.zip,text/sql,text/plain,application/zip" multiple hidden @change="onBatchFilesSelected" />
          <div class="script-runner-summary">
            <strong>{{ batchFiles.length ? `${batchFiles.length} 个文件` : '未选择文件' }}</strong>
            <span>共 {{ batchTotalStatements }} 条 SQL，支持 zip 内脚本解压后按下方顺序执行</span>
          </div>
          <div class="script-runner-actions">
            <el-button size="small" @click="pickBatchFiles">选择 .sql / .zip 文件</el-button>
            <el-button size="small" :disabled="batchFiles.length < 2 || batchRunning" @click="sortBatchFilesByName">按文件名排序</el-button>
            <el-button size="small" :disabled="!batchFiles.length || batchRunning" @click="clearBatchFiles">清空</el-button>
          </div>
        </div>

        <el-empty v-if="!batchFiles.length" description="请选择一个或多个 .sql / .zip 文件，可通过上移/下移调整执行顺序" />
        <el-scrollbar v-else max-height="220px" class="script-file-list">
          <div v-for="(file, index) in batchFiles" :key="file.id" class="script-file-row">
            <span class="script-file-order">{{ index + 1 }}</span>
            <div class="script-file-main">
              <div class="script-file-name">{{ file.name }}</div>
              <div class="script-file-meta">{{ formatFileSize(file.size) }} · {{ file.statements.length }} 条 SQL</div>
            </div>
            <div class="script-file-controls">
              <el-button link size="small" :disabled="index === 0 || batchRunning" @click="moveBatchFile(index, -1)">上移</el-button>
              <el-button link size="small" :disabled="index === batchFiles.length - 1 || batchRunning" @click="moveBatchFile(index, 1)">下移</el-button>
              <el-button link size="small" type="danger" :disabled="batchRunning" @click="removeBatchFile(index)">删除</el-button>
            </div>
          </div>
        </el-scrollbar>

        <el-form label-width="92px" class="script-strategy-form">
          <el-form-item label="执行策略">
            <el-radio-group v-model="batchStrategy" :disabled="batchRunning">
              <el-radio-button label="file">按文件事务</el-radio-button>
              <el-radio-button label="all">整体事务</el-radio-button>
              <el-radio-button label="statement">按语句执行</el-radio-button>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="错误策略">
            <el-switch v-model="batchStopOnError" :disabled="batchRunning" active-text="遇错停止" inactive-text="遇错继续" />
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
              <el-tag :type="r.ok ? 'success' : 'danger'" size="small">{{ r.ok ? '成功' : '失败' }}</el-tag>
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
            <el-button class="dlg-btn" :disabled="batchRunning" @click="dialogs.batchSql = false">关闭</el-button>
            <el-button type="primary" class="dlg-btn" :loading="batchRunning" :disabled="!batchTotalStatements" @click="runBatchSql">执行脚本</el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <!-- Embedded tool dialogs -->
    <ToolHostDialog v-model="toolDialogs.schemaCompare" title="结构对比" padding="none" layout="workspace" scroll="content">
      <SchemaCompare />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.backupRestore" title="数据备份与恢复">
      <BackupRestore
        :initial-data-source-id="activeCtx?.connectionId"
        :initial-database="activeCtx?.database"
      />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.serverMonitor" title="服务器监控" layout="workspace" scroll="content">
      <ServerMonitor
        :initial-data-source-id="activeCtx?.connectionId"
      />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.dataDictionary" title="数据字典" layout="workspace" scroll="content">
      <DataDictionary
        :initial-data-source-id="activeCtx?.connectionId"
        :initial-database="activeCtx?.database"
        :initial-schema-name="activeCtx?.schemaName"
      />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.sqlSnippets" title="SQL 代码片段" layout="workspace" scroll="content">
      <SqlSnippets />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.execPlan" title="可视化执行计划" layout="workspace" scroll="content">
      <ExecPlan />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.biDashboard" title="BI 仪表盘" layout="workspace" scroll="content">
      <BiDashboard />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.dataGenerator" :title="translateOr('dataToolsShared.hostTitles.dataGenerator', '数据生成器')">
      <DataGenerator
        :initial-data-source-id="activeCtx?.connectionId"
        :initial-database="activeCtx?.database"
        :initial-schema-name="activeCtx?.schemaName"
      />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.bigDataExport" :title="translateOr('dataToolsShared.hostTitles.bigDataExport', '大数据导出')" padding="compact">
      <BigDataExport
        :initial-data-source-id="activeCtx?.connectionId"
        :initial-database="activeCtx?.database"
        :initial-schema-name="activeCtx?.schemaName"
        :initial-table-name="activeCtx?.tableName"
        @open-tasks="switchToolHost('bigDataExport', 'exportTasks')"
      />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.exportTasks" :title="translateOr('dataToolsShared.hostTitles.exportTasks', '导出任务')" layout="table" scroll="content">
      <DataExportTaskList @create-export="switchToolHost('exportTasks', 'bigDataExport')" />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.toolRecords" :title="translateOr('dataToolsShared.hostTitles.usageRecords', '工具使用记录')" layout="table" scroll="content">
      <ToolUsageRecordList />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.migrationAssessment" title="迁移兼容性评估" layout="workspace" scroll="content">
      <MigrationAssessment />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.sqlCompatRewrite" title="SQL兼容性改写" layout="workspace" scroll="content">
      <SqlCompatRewrite />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.migrationWizard" title="迁移执行向导" layout="workspace" scroll="content">
      <MigrationWizard />
    </ToolHostDialog>
    <ToolHostDialog v-model="toolDialogs.migrationValidation" title="迁移一致性校验" layout="workspace" scroll="content">
      <MigrationValidation />
    </ToolHostDialog>

</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { translateOr, translateOrWith } from '../../utils/i18nText'
import { ElMessage } from 'element-plus'
import { unzipSync, strFromU8 } from 'fflate'
import { Refresh } from '@element-plus/icons-vue'
import DIcon from '../DIcon.vue'
import ToolCard from './ToolCard.vue'
import { TOOL_CATEGORIES } from '../../tool-center/catalog'
import { normalizePluginTool, useToolLauncher, getToolCategoryLabel, getToolName } from '../../composables/useToolLauncher'
import type { ToolItem, ToolCategory } from '../../tool-center/types'
import { useTabStore } from '../../stores/tabs'
import { useDataSourceStore } from '../../stores/datasource'
import { useWorkbenchStore } from '../../stores/workbench'
import { exportDatabaseDdl, getTableDetail, getTables } from '../../api/metadata'
import { executeSql } from '../../api/sql'
import { isRelationalToolUnsupportedDbType } from '../../utils/dbTypeGuards'
import { saveText } from '../../utils/fileDownload'
import { openExternal } from '../../utils/openExternal'
import {
  installMarketPlugin,
  listInstalledPluginTools,
  listPluginMarket,
  togglePluginStatus,
  uninstallPlugin,
  type PluginMarketItem,
} from '../../api/plugins'
import ConnectionSelectorDialog from './ConnectionSelectorDialog.vue'
import DataSyncDialog from '../workbench/DataSyncDialog.vue'
import DataCompareDialog from '../workbench/DataCompareDialog.vue'
import DataTransferDialog from '../workbench/DataTransferDialog.vue'
import ImportWizard from '../workbench/ImportWizard.vue'
import ErDiagram from '../workbench/ErDiagram.vue'
import ErModeling from './ErModeling.vue'
import BackupRestore from './BackupRestore.vue'
import ServerMonitor from './ServerMonitor.vue'
import DataDictionary from './DataDictionary.vue'
import SqlSnippets from './SqlSnippets.vue'
import DataGenerator from './DataGenerator.vue'
import BigDataExport from './BigDataExport.vue'
import DataExportTaskList from './DataExportTaskList.vue'
import ExecPlan from './ExecPlan.vue'
import BiDashboard from './BiDashboard.vue'
import ToolUsageRecordList from './ToolUsageRecordList.vue'
import ToolHostDialog from './ToolHostDialog.vue'
import SchemaCompare from '../../views/SchemaCompare.vue'
import MigrationAssessment from './MigrationAssessment.vue'
import SqlCompatRewrite from './SqlCompatRewrite.vue'
import MigrationWizard from './MigrationWizard.vue'
import MigrationValidation from './MigrationValidation.vue'

const props = defineProps<{
  visible: boolean
  requestedToolId?: string
  requestedToolRequestId?: number
}>()
const emit = defineEmits<{ 'update:visible': [val: boolean] }>()

const router = useRouter()
const tabStore = useTabStore()
const dsStore = useDataSourceStore()
const wb = useWorkbenchStore()
const categories = TOOL_CATEGORIES

const searchText = ref('')
const activePanel = ref<'installed' | 'market'>('installed')
const marketLoading = ref(false)
const marketSearch = ref('')
const marketItems = ref<PluginMarketItem[]>([])
const marketToolCatalog = ref<ToolItem[]>([])
const pluginBusy = ref<Record<string, boolean>>({})

const { allTools, filteredTools } = useToolLauncher('launcher', searchText, marketToolCatalog)

function getCategoryLabel(category: ToolCategory) {
  return getToolCategoryLabel(category)
}

const filteredMarketItems = computed(() => {
  const q = marketSearch.value.trim().toLowerCase()
  if (!q) return marketItems.value
  return marketItems.value.filter(item => {
    const text = `${item.name} ${item.description || ''} ${item.category} ${item.author || ''}`.toLowerCase()
    return text.includes(q)
  })
})



async function loadInstalledTools() {
  try {
    const tools = await listInstalledPluginTools()
    marketToolCatalog.value = tools.map(normalizePluginTool)
  } catch {
    marketToolCatalog.value = []
  }
}

async function loadMarketplace() {
  marketLoading.value = true
  try {
    marketItems.value = await listPluginMarket()
  } catch (e: any) {
    ElMessage.error(e?.message || '插件市场加载失败')
  } finally {
    marketLoading.value = false
  }
}

function onPanelChange(panel: string | number | boolean | undefined) {
  if (panel === 'market' && !marketItems.value.length) {
    loadMarketplace()
  }
}

async function refreshMarketState() {
  await Promise.all([loadMarketplace(), loadInstalledTools()])
}

async function installPlugin(item: PluginMarketItem) {
  pluginBusy.value[item.pluginKey] = true
  try {
    await installMarketPlugin(item.pluginKey)
    ElMessage.success('安装成功')
    await refreshMarketState()
    activePanel.value = 'installed'
  } catch (e: any) {
    ElMessage.error(e?.message || '安装失败')
  } finally {
    pluginBusy.value[item.pluginKey] = false
  }
}

async function setPluginEnabled(item: PluginMarketItem, enabled: boolean) {
  if (!item.installedPluginId) return
  pluginBusy.value[item.pluginKey] = true
  try {
    await togglePluginStatus(item.installedPluginId, enabled ? 'ENABLED' : 'DISABLED')
    ElMessage.success(enabled ? '已启用' : '已停用')
    await refreshMarketState()
  } catch (e: any) {
    ElMessage.error(e?.message || '状态更新失败')
  } finally {
    pluginBusy.value[item.pluginKey] = false
  }
}

async function removePlugin(item: PluginMarketItem) {
  if (!item.installedPluginId) return
  pluginBusy.value[item.pluginKey] = true
  try {
    await uninstallPlugin(item.installedPluginId)
    ElMessage.success('已卸载')
    await refreshMarketState()
  } catch (e: any) {
    ElMessage.error(e?.message || '卸载失败')
  } finally {
    pluginBusy.value[item.pluginKey] = false
  }
}

onMounted(loadInstalledTools)

watch(() => props.visible, (visible) => {
  if (!visible) return
  loadInstalledTools()
  if (activePanel.value === 'market') loadMarketplace()
})

// Tool context priority: left tree browser context > active SQL tab context.
const activeCtx = computed(() => {
  const browser = wb.browserContext
  if (browser?.connectionId) {
    return {
      connectionId: browser.connectionId,
      database: browser.database,
      dbType: browser.dbType,
      schemaName: browser.schemaName,
      tableName: browser.objectKind === 'table' || browser.objectKind === 'view' ? browser.objectName || '' : ''
    }
  }
  const tab = tabStore.activeTab
  if (!tab?.connectionId) return null
  const ds = dsStore.dataSourceList.find(d => d.id === tab.connectionId)
  return {
    connectionId: tab.connectionId,
    database: tab.database,
    dbType: ds?.dbType ?? '',
    schemaName: tab.schemaName,
    tableName: ''
  }
})

function inheritContextForEmbeddedTools() {
  const ctx = activeCtx.value
  const tab = tabStore.activeTab
  if (!ctx || !tab || (tab.mode !== 'query' && tab.mode !== 'script')) return
  tabStore.updateTabConnection(tab.id, ctx.connectionId, ctx.database)
  tab.schemaName = ctx.schemaName
}

// Dialog tool state
const connSelectorVisible = ref(false)
const pendingDialogKey = ref('')
const pendingTool = ref<ToolItem>()
const pendingToolName = computed(() => pendingTool.value ? getToolName(pendingTool.value) : '')

const dialogCtx = ref<{
  connectionId: number; database: string; dbType: string
  schemaName?: string; tables: string[]; tableName: string; tableColumns: string[]; tableColumnTypes: Record<string, string>
}>({ connectionId: 0, database: '', dbType: '', tables: [], tableName: '', tableColumns: [], tableColumnTypes: {} })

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
  emit('update:visible', false)
  router.push('/workspace')
}

const dialogs = ref<Record<string, boolean>>({
  dataSync: false, dataCompare: false, dataTransfer: false, dataMigration: false,
  importWizard: false, erDiagram: false, erModeling: false, ddlExport: false, batchSql: false
})
const RELATIONAL_DIALOG_KEYS = new Set(['dataSync', 'dataCompare', 'dataTransfer', 'dataMigration', 'importWizard', 'erDiagram', 'erModeling', 'ddlExport', 'batchSql'])
/** 目标表可由用户在上下文对话框选择的工具（其余工具保持无表下拉的简洁表单） */
const TABLE_CONTEXT_TOOLS = new Set(['importWizard', 'erDiagram', 'erModeling'])

const toolDialogs = ref({
  schemaCompare: false, backupRestore: false, serverMonitor: false, dataDictionary: false,
  sqlSnippets: false, execPlan: false, biDashboard: false, dataGenerator: false, bigDataExport: false, exportTasks: false, toolRecords: false,
  migrationAssessment: false, sqlCompatRewrite: false, migrationWizard: false, migrationValidation: false
})

const LIVE_TOOL_KEYS = ['schemaCompare', 'backupRestore', 'serverMonitor', 'dataDictionary', 'sqlSnippets', 'execPlan', 'dataGenerator', 'bigDataExport', 'exportTasks',
  'migrationAssessment', 'sqlCompatRewrite', 'migrationWizard', 'migrationValidation', 'biDashboard']

type ToolDialogKey = keyof typeof toolDialogs.value

function openToolHost(key: ToolDialogKey) {
  toolDialogs.value[key] = true
  emit('update:visible', false)
}

function switchToolHost(from: ToolDialogKey, to: ToolDialogKey) {
  toolDialogs.value[from] = false
  toolDialogs.value[to] = true
}

async function openDialogWithCtx(key: string, ctx: typeof dialogCtx.value) {
  if (RELATIONAL_DIALOG_KEYS.has(key) && isRelationalToolUnsupportedDbType(ctx.dbType)) {
    ElMessage.warning(relationalToolUnsupportedText(ctx.dbType))
    return
  }
  dialogCtx.value = ctx
  if (key === 'erDiagram' || key === 'importWizard' || key === 'erModeling') {
    try {
      const list = await getTables(ctx.connectionId, ctx.database, ctx.schemaName)
      dialogCtx.value.tables = Array.isArray(list) ? list.filter(Boolean).map(String) : []
      if (!dialogCtx.value.tableName && dialogCtx.value.tables.length) dialogCtx.value.tableName = dialogCtx.value.tables[0]
      if (key === 'importWizard' && dialogCtx.value.tableName) {
        const detail = await getTableDetail(ctx.connectionId, dialogCtx.value.tableName, ctx.database, ctx.schemaName)
        dialogCtx.value.tableColumns = (detail.columns || []).map(column => column.columnName)
        dialogCtx.value.tableColumnTypes = Object.fromEntries(
          (detail.columns || []).map(column => [column.columnName, column.dataType]),
        )
      }
    } catch {
      dialogCtx.value.tableColumns = []
      dialogCtx.value.tableColumnTypes = {}
    }
  }
  emit('update:visible', false)
  dialogs.value[key] = true
}

async function onToolClick(tool: ToolItem) {
  if (tool.launchType === 'page') {
    router.push(tool.route!)
    emit('update:visible', false)
    return
  }
  if (tool.launchType === 'dialog') {
    const ctx = activeCtx.value
    const requiresExplicitTable = tool.dialogKey === 'importWizard' && !ctx?.tableName
    if (ctx && !requiresExplicitTable) {
      openDialogWithCtx(tool.dialogKey!, { ...ctx, tables: [], tableName: ctx.tableName || '', tableColumns: [], tableColumnTypes: {} })
    } else {
      pendingDialogKey.value = tool.dialogKey!
      pendingTool.value = tool
      connSelectorVisible.value = true
      emit('update:visible', false)
    }
    return
  }
  if (tool.launchType === 'external') {
    if (tool.remoteUrl) {
      await openExternal(tool.remoteUrl)
    } else {
      ElMessage.info(`${tool.name} 已安装，暂无可打开入口`)
    }
    return
  }
  if (tool.embeddedKey && LIVE_TOOL_KEYS.includes(tool.embeddedKey)) {
    inheritContextForEmbeddedTools()
    openToolHost(tool.embeddedKey as ToolDialogKey)
  } else {
    ElMessage.info(`${tool.name} 未发布`)
  }
}

const handledToolRequestId = ref(0)

watch(
  () => [props.visible, props.requestedToolId, props.requestedToolRequestId, allTools.value.length] as const,
  async ([visible, toolId, requestId]) => {
    if (!visible || !toolId || !requestId || handledToolRequestId.value === requestId) return
    let tool = allTools.value.find(item => item.id === toolId)
    if (!tool && toolId.startsWith('plugin-')) {
      await loadInstalledTools()
      tool = allTools.value.find(item => item.id === toolId)
    }
    if (!tool) {
      ElMessage.warning('工具未安装、已停用或当前不可用')
      handledToolRequestId.value = requestId
      return
    }
    handledToolRequestId.value = requestId
    onToolClick(tool)
  },
  { immediate: true },
)

async function onConnSelected(payload: { connectionId: number; database: string; dbType: string; schemaName?: string; tableName?: string }) {
  await openDialogWithCtx(pendingDialogKey.value, { ...payload, tables: [], tableName: payload.tableName || '', tableColumns: [], tableColumnTypes: {} })
}

function getDsName(id: number) {
  return dsStore.dataSourceList.find(d => d.id === id)?.name || String(id)
}

// DDL Export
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
.launcher-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
  gap: 12px;
}
.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.tool-section {
  margin-bottom: 16px;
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
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 10px;
}
.tool-card {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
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
  width: 38px; height: 38px;
  border-radius: 10px;
  display: flex; align-items: center; justify-content: center;
  flex-shrink: 0;
}
.card-icon.icon-data      { background: color-mix(in srgb, #6366f1 10%, var(--bg-elevated)); border: 1px solid color-mix(in srgb, #6366f1 20%, var(--border-color)); }
.card-icon.icon-structure { background: color-mix(in srgb, #0ea5e9 10%, var(--bg-elevated)); border: 1px solid color-mix(in srgb, #0ea5e9 20%, var(--border-color)); }
.card-icon.icon-ops       { background: color-mix(in srgb, #f59e0b 10%, var(--bg-elevated)); border: 1px solid color-mix(in srgb, #f59e0b 20%, var(--border-color)); }
.card-icon.icon-aibi      { background: color-mix(in srgb, #10b981 10%, var(--bg-elevated)); border: 1px solid color-mix(in srgb, #10b981 20%, var(--border-color)); }
.card-body { flex: 1; min-width: 0; }
.card-name {
  font-size: 13px; font-weight: 600;
  display: flex; align-items: center; gap: 6px;
  margin-bottom: 2px;
}
.status-tag { transform: scale(0.85); transform-origin: left; }
.card-desc { font-size: 12px; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.card-arrow { color: var(--text-muted); font-size: 14px; flex-shrink: 0; }
.batch-result-row { padding: 4px 0; border-bottom: 1px solid var(--border-color); display: flex; align-items: center; gap: 8px; }
.batch-time { font-size: 12px; color: var(--text-secondary); }
.batch-err { font-size: 12px; color: var(--el-color-danger); flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.market-grid {
  display: grid;
  gap: 10px;
}
.market-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 12px;
  align-items: center;
  padding: 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-panel);
}
.market-card-main {
  display: flex;
  min-width: 0;
  gap: 12px;
  align-items: center;
}
.market-card-body {
  min-width: 0;
}
.market-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin-bottom: 4px;
}
.market-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
}
.market-desc {
  color: var(--text-secondary);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.market-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 6px;
  color: var(--text-muted);
  font-size: 11px;
}
.market-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
@media (max-width: 720px) {
  .launcher-header {
    align-items: stretch;
    flex-direction: column;
  }
  .launcher-header :deep(.el-input) {
    max-width: none !important;
  }
  .header-actions {
    align-items: stretch;
    flex-direction: column;
  }
  .header-actions :deep(.el-radio-group) {
    width: 100%;
  }
  .header-actions :deep(.el-radio-button) {
    flex: 1;
  }
  .header-actions :deep(.el-radio-button__inner) {
    width: 100%;
  }
  .market-card {
    grid-template-columns: 1fr;
    align-items: stretch;
  }
  .launcher-header,
  .market-actions {
    align-items: stretch;
    flex-direction: column;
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

<style>
.tool-launcher-dialog .el-dialog__body {
  padding: 16px 20px;
  max-height: 75vh;
  overflow-y: auto;
}

</style>
