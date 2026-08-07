<template>
  <div class="mock-dict">
    <el-tabs v-model="activeTab">
      <el-tab-pane label="数据字典" name="list">
        <div class="dict-panel">
          <!-- Not connected -->
          <div v-if="!conn" class="dict-empty">
            <p>选择数据源和数据库以生成数据字典</p>
            <div class="dict-connect-row">
              <el-select v-model="selectedDsId" placeholder="选择数据源" filterable size="default" @change="onDsChange">
                <el-option v-for="ds in dataSources" :key="ds.id" :label="`${ds.name} (${ds.dbType})`" :value="ds.id!" />
              </el-select>
              <el-select v-model="selectedDb" placeholder="选择数据库" filterable size="default" :disabled="!selectedDsId" :loading="dbLoading">
                <el-option v-for="db in dbOptions" :key="db" :label="db" :value="db" />
              </el-select>
              <el-select v-if="showSchema" v-model="selectedSchema" placeholder="选择 Schema" filterable size="default" :disabled="!selectedDb" :loading="schemaLoading">
                <el-option v-for="s in schemaOptions" :key="s" :label="s" :value="s" />
              </el-select>
              <el-button type="primary" size="default" :disabled="!selectedDsId || !selectedDb" @click="connectDs">连接</el-button>
            </div>
          </div>

          <!-- Connected -->
          <template v-else>
            <div class="dict-toolbar">
              <span class="conn-info">{{ conn.name }} / {{ conn.database }}{{ conn.schemaName ? ' / ' + conn.schemaName : '' }}</span>
              <el-button size="small" @click="loadAll">刷新</el-button>
              <el-button size="small" @click="disconnect">切换数据源</el-button>
              <div class="toolbar-spacer" />
              <el-input v-model="searchKeyword" placeholder="搜索表名/列名/注释…" size="small" clearable class="dict-search" />
              <el-button size="small" :disabled="!filteredTableNames.length || !!exportLoading" :loading="exportLoading === 'html'" @click="exportHtml">导出 HTML</el-button>
              <el-button size="small" :disabled="!filteredTableNames.length || !!exportLoading" :loading="exportLoading === 'markdown'" @click="exportMarkdown">导出 Markdown</el-button>
              <el-button size="small" :disabled="!filteredTableNames.length || !!exportLoading" :loading="exportLoading === 'copy'" @click="copyDictionary">
                {{ scopedTableName ? '复制字段说明' : '复制数据字典' }}
              </el-button>
            </div>

            <el-alert v-if="loadError" type="error" :closable="false" show-icon class="dict-error">
              <template #title>
                <span>{{ loadError }}</span>
                <el-button link type="primary" :loading="loading" @click="loadAll">重试</el-button>
              </template>
            </el-alert>

            <div class="dict-layout" v-loading="loading">
              <aside class="dict-sidebar">
                <div class="dict-sidebar-head">
                  <span>表</span>
                  <el-tag size="small" type="info">{{ filteredTableNames.length }}</el-tag>
                </div>
                <div v-if="!filteredTableNames.length && !loading" class="dict-empty-small">
                  <span v-if="searchKeyword">未找到匹配的表</span>
                  <span v-else>无表数据</span>
                </div>
                <button
                  v-for="tName in filteredTableNames"
                  :key="tName"
                  type="button"
                  class="dict-table-item"
                  :class="{ active: activeTableName === tName }"
                  @click="selectTable(tName)"
                >
                  <span class="table-name">{{ tName }}</span>
                  <span v-if="tableDetails.has(tName) && tableDetails.get(tName)!.tableComment" class="table-comment">
                    {{ tableDetails.get(tName)!.tableComment }}
                  </span>
                  <el-icon v-if="detailLoading === tName" :size="14" class="is-loading table-loading"><Loading /></el-icon>
                  <el-tag v-else-if="tableDetails.has(tName)" size="small" type="info" class="table-count">
                    {{ tableDetails.get(tName)!.columns.length }} 列
                  </el-tag>
                </button>
              </aside>

              <section class="dict-detail">
                <div v-if="!activeTableName && !loading" class="dict-detail-empty">选择左侧表查看字段、索引和约束</div>
                <div v-else-if="detailLoading === activeTableName && !activeTableDetail" class="dict-detail-empty">正在加载表结构…</div>
                <el-alert v-else-if="detailError && !activeTableDetail" type="error" :closable="false" show-icon class="dict-detail-error">
                  <template #title>
                    <span>{{ detailError }}</span>
                    <el-button link type="primary" @click="selectTable(activeTableName, true)">重试</el-button>
                  </template>
                </el-alert>
                <template v-else-if="activeTableDetail">
                  <div class="dict-detail-hd">
                    <div>
                      <div class="dict-detail-title">{{ activeTableName }}</div>
                      <div class="dict-detail-sub">{{ activeTableDetail.tableComment || '暂无表注释' }}</div>
                    </div>
                    <el-tag size="small" type="info">{{ activeTableDetail.columns.length }} 列</el-tag>
                  </div>

                  <el-table :data="filterColumns(activeTableDetail)" stripe size="small" border class="dict-column-table">
                    <el-table-column prop="columnName" label="列名" min-width="150" show-overflow-tooltip />
                    <el-table-column label="类型" min-width="150" show-overflow-tooltip>
                      <template #default="{ row }">{{ formatType(row) }}</template>
                    </el-table-column>
                    <el-table-column label="可空" width="70" align="center">
                      <template #default="{ row }">{{ row.nullable ? 'YES' : 'NO' }}</template>
                    </el-table-column>
                    <el-table-column label="默认值" min-width="130" show-overflow-tooltip>
                      <template #default="{ row }">{{ row.defaultValue || '—' }}</template>
                    </el-table-column>
                    <el-table-column prop="columnComment" label="注释" min-width="180" show-overflow-tooltip>
                      <template #default="{ row }">{{ row.columnComment || '—' }}</template>
                    </el-table-column>
                    <el-table-column label="约束" width="100">
                      <template #default="{ row }">
                        <el-tag v-if="row.primaryKey" size="small" type="warning">PK</el-tag>
                        <el-tag v-if="isFkColumn(activeTableDetail, row.columnName)" size="small" type="info">FK</el-tag>
                      </template>
                    </el-table-column>
                  </el-table>

                  <div v-if="hasExtra(activeTableDetail)" class="dict-extra-body">
                    <div v-if="activeTableDetail.indices.length" class="dict-section">
                      <div class="dict-section-title">索引</div>
                      <el-table :data="activeTableDetail.indices" size="small" border>
                        <el-table-column prop="indexName" label="名称" min-width="140" show-overflow-tooltip />
                        <el-table-column label="唯一" width="60" align="center">
                          <template #default="{ row }">{{ row.unique ? 'YES' : 'NO' }}</template>
                        </el-table-column>
                        <el-table-column label="列" min-width="200" show-overflow-tooltip>
                          <template #default="{ row }">{{ row.columnNames.join(', ') }}</template>
                        </el-table-column>
                      </el-table>
                    </div>
                    <div v-if="activeTableDetail.foreignKeys?.length" class="dict-section">
                      <div class="dict-section-title">外键</div>
                      <el-table :data="activeTableDetail.foreignKeys" size="small" border>
                        <el-table-column prop="constraintName" label="名称" min-width="140" show-overflow-tooltip />
                        <el-table-column prop="columnName" label="列" width="120" show-overflow-tooltip />
                        <el-table-column label="引用" min-width="200" show-overflow-tooltip>
                          <template #default="{ row }">{{ row.referencedTableName }}.{{ row.referencedColumnName }}</template>
                        </el-table-column>
                      </el-table>
                    </div>
                    <div v-if="activeTableDetail.checkConstraints?.length" class="dict-section">
                      <div class="dict-section-title">CHECK 约束</div>
                      <el-table :data="activeTableDetail.checkConstraints" size="small" border>
                        <el-table-column prop="constraintName" label="名称" min-width="140" show-overflow-tooltip />
                        <el-table-column prop="checkClause" label="条件" min-width="260" show-overflow-tooltip />
                      </el-table>
                    </div>
                  </div>
                </template>
              </section>
            </div>
          </template>
        </div>
      </el-tab-pane>
      <el-tab-pane label="使用记录" name="records">
        <ToolUsageRecordList fixed-tool-type="DATA_DICTIONARY" />
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { Loading } from '@element-plus/icons-vue'
import { useDataSourceStore } from '../../stores/datasource'
import { getDatabases, getSchemas, getTables, getTableDetail, exportDataDictionary, type TableDetail, type ColumnVO } from '../../api/metadata'
import { isRelationalToolUnsupportedDbType, relationalToolUnsupportedMessage } from '../../utils/dbTypeGuards'
import { saveText } from '../../utils/fileDownload'
import ToolUsageRecordList from './ToolUsageRecordList.vue'

const props = withDefaults(defineProps<{
  initialDataSourceId?: number
  initialDatabase?: string
  initialSchemaName?: string
  initialTable?: string
  initialAction?: 'open' | 'export-html' | 'export-markdown' | 'copy'
}>(), {
  initialAction: 'open'
})

const activeTab = ref('list')

const PG_FAMILY = ['PostgreSQL', 'openGauss', 'GaussDB', 'CockroachDB']

const dsStore = useDataSourceStore()
const dataSources = computed(() => dsStore.dataSourceList)

const selectedDsId = ref<number | null>(null)
const selectedDb = ref('')
const selectedSchema = ref('')
const dbOptions = ref<string[]>([])
const schemaOptions = ref<string[]>([])
const dbLoading = ref(false)
const schemaLoading = ref(false)

const conn = ref<{ id: number; name: string; dbType: string; database: string; schemaName?: string } | null>(null)

const tableNames = ref<string[]>([])
const tableDetails = ref<Map<string, TableDetail>>(new Map())
const activeTableName = ref('')
const loading = ref(false)
const detailLoading = ref<string | null>(null)
const detailError = ref('')
const loadError = ref('')
const searchKeyword = ref('')
const scopedTableName = ref(props.initialTable?.trim() || '')
const exportLoading = ref<'html' | 'markdown' | 'copy' | null>(null)
let contextVersion = 0
let detailRequestVersion = 0
let initialActionHandled = false

const showSchema = computed(() => {
  const ds = dataSources.value.find(d => d.id === selectedDsId.value)
  return ds ? PG_FAMILY.includes(ds.dbType) : false
})

const filteredTableNames = computed(() => {
  const scopedNames = scopedTableName.value
    ? tableNames.value.filter(name => name === scopedTableName.value)
    : tableNames.value
  if (!searchKeyword.value) return scopedNames
  const kw = searchKeyword.value.toLowerCase()
  return scopedNames.filter(name => {
    if (name.toLowerCase().includes(kw)) return true
    const detail = tableDetails.value.get(name)
    if (!detail) return false
    if (detail.tableComment?.toLowerCase().includes(kw)) return true
    return detail.columns.some(c =>
      c.columnName.toLowerCase().includes(kw) || c.columnComment?.toLowerCase().includes(kw)
    )
  })
})

const activeTableDetail = computed(() => {
  if (!activeTableName.value) return null
  return tableDetails.value.get(activeTableName.value) || null
})

watch(filteredTableNames, (names) => {
  if (!conn.value || loading.value) return
  if (!names.length) {
    activeTableName.value = ''
    return
  }
  if (!names.includes(activeTableName.value)) {
    void selectTable(names[0])
  }
})

function errorMessage(error: unknown, fallback: string): string {
  const message = (error as any)?.message || (error as any)?.response?.data?.message
  return typeof message === 'string' && message.trim() ? message : fallback
}

async function onDsChange(id: number) {
  selectedDb.value = ''
  selectedSchema.value = ''
  dbOptions.value = []
  schemaOptions.value = []
  if (!id) return
  const ds = dataSources.value.find(d => d.id === id)
  if (isRelationalToolUnsupportedDbType(ds?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(ds?.dbType))
    return
  }
  dbLoading.value = true
  try {
    const res = await getDatabases(id)
    dbOptions.value = ((res as any)?.data ?? res as any) || []
  } catch (error) {
    dbOptions.value = []
    ElMessage.error(errorMessage(error, '数据库列表加载失败'))
  } finally {
    dbLoading.value = false
  }
}

async function loadSchemas() {
  if (!selectedDsId.value || !selectedDb.value) return
  schemaLoading.value = true
  schemaOptions.value = []
  try {
    const res = await getSchemas(selectedDsId.value, selectedDb.value)
    schemaOptions.value = Array.isArray(res) ? (res as any).data ?? res : []
  } catch (error) {
    schemaOptions.value = []
    ElMessage.error(errorMessage(error, 'Schema 列表加载失败'))
  } finally {
    schemaLoading.value = false
  }
}

// Auto-load schemas when database is selected for PG family
watch([selectedDb, showSchema], ([db, show]) => {
  selectedSchema.value = ''
  schemaOptions.value = []
  if (show && db && selectedDsId.value) loadSchemas()
})

async function connectDs() {
  if (!selectedDsId.value || !selectedDb.value) return
  const ds = dataSources.value.find(d => d.id === selectedDsId.value)
  if (!ds) return
  if (isRelationalToolUnsupportedDbType(ds.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(ds.dbType))
    return
  }
  conn.value = {
    id: ds.id!,
    name: ds.name,
    dbType: ds.dbType,
    database: selectedDb.value,
    schemaName: showSchema.value ? selectedSchema.value || undefined : undefined
  }
  scopedTableName.value = ''
  initialActionHandled = true
  await loadAll()
}

async function connectInitialContext() {
  if (!props.initialDataSourceId) return
  if (!dataSources.value.length) await dsStore.fetchDataSources()
  const ds = dataSources.value.find(d => d.id === props.initialDataSourceId)
  if (!ds) return
  if (isRelationalToolUnsupportedDbType(ds.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(ds.dbType))
    return
  }
  selectedDsId.value = ds.id!
  if (!props.initialDatabase) {
    await onDsChange(ds.id!)
    return
  }
  selectedDb.value = props.initialDatabase
  if (showSchema.value) {
    await loadSchemas()
    selectedSchema.value = props.initialSchemaName || selectedSchema.value
  } else {
    selectedSchema.value = props.initialSchemaName || ''
  }
  conn.value = {
    id: ds.id!,
    name: ds.name,
    dbType: ds.dbType,
    database: props.initialDatabase,
    schemaName: props.initialSchemaName
  }
  await loadAll()
}

function disconnect() {
  contextVersion += 1
  detailRequestVersion += 1
  conn.value = null
  tableNames.value = []
  activeTableName.value = ''
  tableDetails.value.clear()
  scopedTableName.value = ''
  searchKeyword.value = ''
  loadError.value = ''
  detailError.value = ''
  detailLoading.value = null
  initialActionHandled = true
}

async function runInitialAction() {
  if (initialActionHandled || props.initialAction === 'open') return
  initialActionHandled = true
  if (props.initialAction === 'export-html') await doExport('html')
  else if (props.initialAction === 'export-markdown') await doExport('markdown')
  else if (props.initialAction === 'copy') {
    ElMessage.info(scopedTableName.value
      ? '字段说明已就绪，请点击“复制字段说明”完成复制'
      : '数据字典已就绪，请点击“复制数据字典”完成复制')
  }
}

async function loadAll() {
  const currentConn = conn.value
  if (!currentConn) return
  if (isRelationalToolUnsupportedDbType(currentConn.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(currentConn.dbType))
    return
  }
  const version = ++contextVersion
  loading.value = true
  loadError.value = ''
  detailError.value = ''
  try {
    const res = await getTables(currentConn.id, currentConn.database, currentConn.schemaName)
    if (version !== contextVersion || conn.value !== currentConn) return
    const names = (((res as any)?.data ?? res as any) || []).filter((name: unknown) => typeof name === 'string') as string[]
    if (scopedTableName.value && !names.includes(scopedTableName.value)) {
      throw new Error('当前库中未找到表：' + scopedTableName.value)
    }
    tableNames.value = names
    activeTableName.value = ''
    tableDetails.value.clear()
    const firstTable = scopedTableName.value || names[0]
    if (firstTable) await selectTable(firstTable)
    if (version === contextVersion && conn.value === currentConn) await runInitialAction()
  } catch (error) {
    if (version !== contextVersion || conn.value !== currentConn) return
    tableNames.value = []
    activeTableName.value = ''
    tableDetails.value.clear()
    loadError.value = errorMessage(error, '数据字典加载失败')
  } finally {
    if (version === contextVersion && conn.value === currentConn) loading.value = false
  }
}

async function selectTable(name: string, force = false) {
  activeTableName.value = name
  detailError.value = ''
  const currentConn = conn.value
  if (!currentConn) return
  if (!force && tableDetails.value.has(name)) return
  if (isRelationalToolUnsupportedDbType(currentConn.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(currentConn.dbType))
    return
  }
  const contextAtStart = contextVersion
  const requestVersion = ++detailRequestVersion
  detailLoading.value = name
  try {
    const res = await getTableDetail(currentConn.id, name, currentConn.database, currentConn.schemaName)
    if (contextAtStart !== contextVersion || conn.value !== currentConn) return
    const detail = (res as any)?.data ?? res as any
    if (!detail) throw new Error('表 ' + name + ' 未返回元数据')
    tableDetails.value.set(name, detail)
  } catch (error) {
    if (contextAtStart === contextVersion && conn.value === currentConn && activeTableName.value === name) {
      tableDetails.value.delete(name)
      detailError.value = errorMessage(error, '表 ' + name + ' 的结构加载失败')
    }
  } finally {
    if (requestVersion === detailRequestVersion) detailLoading.value = null
  }
}

function hasExtra(detail: TableDetail): boolean {
  return !!(
    detail.indices?.length ||
    detail.foreignKeys?.length ||
    detail.checkConstraints?.length
  )
}

function isFkColumn(detail: TableDetail, colName: string): boolean {
  return !!detail.foreignKeys?.some(fk => fk.columnName === colName)
}

function formatType(col: ColumnVO): string {
  let t = col.dataType.toUpperCase()
  if (col.columnSize > 0) {
    t += col.decimalDigits != null ? `(${col.columnSize},${col.decimalDigits})` : `(${col.columnSize})`
  }
  return t
}

function filterColumns(detail: TableDetail): ColumnVO[] {
  if (!searchKeyword.value) return detail.columns
  const kw = searchKeyword.value.toLowerCase()
  return detail.columns.filter(c =>
    c.columnName.toLowerCase().includes(kw) || c.columnComment?.toLowerCase().includes(kw)
  )
}

// --- Export / clipboard (backend generated content) ---

function exportTableNames(): string[] {
  return [...filteredTableNames.value]
}

function exportFilename(format: 'html' | 'markdown'): string {
  const c = conn.value!
  const scope = scopedTableName.value || c.schemaName || c.database
  const safeScope = scope.replace(/[\\/:*?"<>|]/g, '_')
  return '数据字典-' + safeScope + '.' + (format === 'html' ? 'html' : 'md')
}

async function fetchDictionary(format: 'html' | 'markdown'): Promise<string> {
  const c = conn.value
  const tables = exportTableNames()
  if (!c || !tables.length) throw new Error('没有可导出的表')
  const res = await exportDataDictionary(c.id, c.database, c.schemaName, tables, format)
  const content = (res as any)?.data ?? res
  if (typeof content !== 'string' || !content.trim()) throw new Error('后端返回了空的数据字典')
  return content
}

async function doExport(format: 'html' | 'markdown') {
  if (exportLoading.value) return
  exportLoading.value = format
  try {
    const content = await fetchDictionary(format)
    const mime = format === 'html' ? 'text/html' : 'text/markdown'
    await downloadFile(content, exportFilename(format), mime)
  } catch (error) {
    ElMessage.error(errorMessage(error, '导出失败'))
  } finally {
    exportLoading.value = null
  }
}

function exportHtml() { return doExport('html') }
function exportMarkdown() { return doExport('markdown') }

async function writeClipboardText(content: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(content)
      if (navigator.clipboard.readText) {
        const verified = await navigator.clipboard.readText().catch(() => '')
        if (verified !== content) {
          throw new Error('剪贴板写入失败，可能正被其他程序占用，请稍后重试')
        }
      }
      return
    } catch { /* fall back for non-secure origins / Electron edge cases */ }
  }
  const textarea = document.createElement('textarea')
  textarea.value = content
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  const copied = document.execCommand('copy')
  textarea.remove()
  if (!copied) throw new Error('剪贴板写入失败，可能正被其他程序占用，请稍后重试')
  if (navigator.clipboard?.readText) {
    const verified = await navigator.clipboard.readText().catch(() => '')
    if (verified !== content) {
      throw new Error('剪贴板写入失败，可能正被其他程序占用，请稍后重试')
    }
  }
}

async function copyDictionary() {
  if (exportLoading.value) return
  exportLoading.value = 'copy'
  try {
    const content = await fetchDictionary('markdown')
    await writeClipboardText(content)
    ElMessage.success(scopedTableName.value ? '字段说明已复制' : '数据字典已复制')
  } catch (error) {
    ElMessage.error(errorMessage(error, '复制失败'))
  } finally {
    exportLoading.value = null
  }
}

async function downloadFile(content: string, filename: string, mimeType: string) {
  const saved = await saveText(filename, content, mimeType)
  if (saved) ElMessage.success('导出成功')
}

onMounted(async () => {
  await dsStore.fetchDataSources()
  await connectInitialContext()
})
</script>

<style scoped>
.mock-dict {
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.mock-dict :deep(.el-tabs) {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.mock-dict :deep(.el-tabs__content) {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.mock-dict :deep(.el-tab-pane) {
  height: 100%;
  min-height: 0;
}

.dict-panel {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.dict-empty {
  min-height: 240px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
}

.dict-empty p {
  margin: 0;
  color: var(--text-secondary);
  font-size: 13px;
}

.dict-connect-row {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
}

.dict-connect-row .el-select {
  width: 220px;
}

.dict-empty-small,
.dict-detail-empty {
  text-align: center;
  padding: 32px;
  color: var(--text-secondary);
  font-size: 13px;
}

.dict-toolbar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 0 12px;
  flex-wrap: wrap;
}

.toolbar-spacer {
  flex: 1;
  min-width: 12px;
}

.conn-info {
  min-width: 0;
  max-width: 360px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
}

.dict-search {
  width: 240px;
}

.dict-error {
  margin-bottom: 10px;
}

.dict-error :deep(.el-alert__title),
.dict-detail-error :deep(.el-alert__title) {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dict-detail-error {
  margin: 16px;
}

.dict-layout {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(220px, 280px) minmax(0, 1fr);
  gap: 12px;
}

.dict-sidebar,
.dict-detail {
  min-height: 0;
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 30%, transparent);
}

.dict-sidebar {
  display: flex;
  flex-direction: column;
  overflow: auto;
}

.dict-sidebar-head {
  flex: 0 0 auto;
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-color);
  background: color-mix(in srgb, var(--bg-elevated) 64%, var(--bg-panel));
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
}

.dict-table-item {
  width: 100%;
  min-height: 46px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px 8px;
  padding: 9px 12px;
  border: 0;
  border-bottom: 1px solid var(--border-color);
  background: transparent;
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
}

.dict-table-item:hover,
.dict-table-item.active {
  background: var(--bg-hover);
}

.dict-table-item.active {
  box-shadow: inset 3px 0 0 var(--accent);
}

.table-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  font-size: 13px;
}

.table-comment {
  grid-column: 1 / -1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-secondary);
  font-size: 12px;
}

.table-count,
.table-loading {
  grid-column: 2;
  grid-row: 1;
}

.dict-detail {
  overflow: auto;
  padding: 12px;
}

.dict-detail-hd {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.dict-detail-title {
  font-size: 15px;
  font-weight: 700;
  color: var(--text-primary);
}

.dict-detail-sub {
  margin-top: 4px;
  color: var(--text-secondary);
  font-size: 12px;
}

.dict-column-table {
  margin-bottom: 12px;
}

.dict-extra-body {
  display: grid;
  gap: 10px;
}

.dict-section-title {
  font-size: 12px;
  font-weight: 600;
  margin-bottom: 6px;
  color: var(--text-secondary);
}

@media (max-width: 860px) {
  .mock-dict {
    overflow: auto;
  }

  .mock-dict :deep(.el-tabs__content),
  .mock-dict :deep(.el-tab-pane) {
    overflow: visible;
  }

  .dict-layout {
    grid-template-columns: 1fr;
    overflow: visible;
  }

  .dict-sidebar {
    max-height: 220px;
  }

  .dict-toolbar {
    align-items: stretch;
  }

  .toolbar-spacer {
    display: none;
  }

  .conn-info,
  .dict-search,
  .dict-toolbar :deep(.el-button) {
    max-width: none;
    width: 100%;
  }
}
</style>
