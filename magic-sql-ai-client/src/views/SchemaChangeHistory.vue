<template>
  <div class="schema-change-history">
    <el-alert
      class="scope-alert"
      type="warning"
      show-icon
      :closable="false"
      title="&#20165;&#32479;&#35745;&#26412;&#31995;&#32479; SQL &#24037;&#20855;&#25104;&#21151;&#25191;&#34892;&#36807;&#30340; DDL"
      description="&#19981;&#21253;&#21547;&#20854;&#20182;&#23458;&#25143;&#31471;&#12289;&#21629;&#20196;&#34892;&#12289;&#36801;&#31227;&#24037;&#20855;&#25110;&#25968;&#25454;&#24211;&#21518;&#21488;&#25191;&#34892;&#30340;&#32467;&#26500;&#21464;&#26356;&#65307;&#22914;&#38656;&#23436;&#25972;&#23457;&#35745;&#65292;&#21518;&#32493;&#24212;&#21551;&#29992;&#32467;&#26500;&#24555;&#29031;&#12290;"
    />

    <section class="filter-card">
      <el-form class="filter-form" label-width="74px">
        <el-form-item class="filter-item filter-item--datasource" label="&#25968;&#25454;&#28304;">
          <el-select v-model="filters.dataSourceId" clearable filterable placeholder="&#20840;&#37096;&#25968;&#25454;&#28304;" class="filter-control is-datasource" @change="onDataSourceChange">
            <el-option v-for="ds in dataSourceList" :key="ds.id" :label="ds.name" :value="ds.id!" />
          </el-select>
        </el-form-item>
        <el-form-item class="filter-item filter-item--database" label="&#25968;&#25454;&#24211;">
          <el-input v-model="filters.databaseName" clearable placeholder="&#25968;&#25454;&#24211;&#21517;" class="filter-control is-database" @keyup.enter="search(true)" />
        </el-form-item>
        <el-form-item class="filter-item filter-item--time" label="&#26102;&#38388;&#27573;">
          <el-date-picker v-model="dateRange" type="datetimerange" range-separator="&#33267;" start-placeholder="&#24320;&#22987;&#26102;&#38388;" end-placeholder="&#32467;&#26463;&#26102;&#38388;" value-format="YYYY-MM-DDTHH:mm:ss" class="filter-control is-time" />
        </el-form-item>
        <el-form-item class="filter-item filter-item--ddl" label="DDL &#31867;&#22411;">
          <el-select v-model="filters.ddlType" clearable placeholder="&#20840;&#37096;" class="filter-control is-ddl">
            <el-option label="CREATE" value="CREATE" />
            <el-option label="ALTER" value="ALTER" />
            <el-option label="DROP" value="DROP" />
            <el-option label="TRUNCATE" value="TRUNCATE" />
            <el-option label="RENAME" value="RENAME" />
          </el-select>
        </el-form-item>
        <el-form-item class="filter-item filter-item--keyword" label="&#20851;&#38190;&#23383;">
          <el-input v-model="filters.keyword" clearable placeholder="&#34920;&#21517; / SQL" class="filter-control is-keyword" @keyup.enter="search(true)" />
        </el-form-item>
        <el-form-item class="filter-actions">
          <el-button type="primary" @click="search(true)">&#26597;&#35810;</el-button>
          <el-button @click="resetFilters">&#37325;&#32622;</el-button>
        </el-form-item>
      </el-form>
    </section>

    <section class="result-card">
      <div class="result-toolbar">
        <div class="summary">
          <span>&#20849; {{ total }} &#26465; DDL &#35760;&#24405;</span>
          <el-tag size="small" type="info" effect="plain">&#36731;&#37327;&#36861;&#36394;</el-tag>
        </div>
        <div class="actions">
          <el-button size="small" :disabled="!records.length" @click="exportMarkdown">&#23548;&#20986; Markdown</el-button>
          <el-button size="small" :disabled="!records.length" @click="exportSql">&#23548;&#20986; SQL</el-button>
        </div>
      </div>

      <el-table v-loading="loading" :data="records" stripe border class="ddl-table" size="small" table-layout="fixed" @row-click="showDetail">
        <el-table-column prop="createTime" label="&#25191;&#34892;&#26102;&#38388;" width="150" />
        <el-table-column prop="dataSourceName" label="&#25968;&#25454;&#28304;" width="130" show-overflow-tooltip />
        <el-table-column prop="databaseName" label="&#25968;&#25454;&#24211;" width="120" show-overflow-tooltip />
        <el-table-column prop="ddlType" label="&#31867;&#22411;" width="82"><template #default="{ row }"><el-tag size="small">{{ row.ddlType }}</el-tag></template></el-table-column>
        <el-table-column prop="objectType" label="&#23545;&#35937;" width="86" />
        <el-table-column prop="objectName" label="&#23545;&#35937;&#21517;" min-width="120" show-overflow-tooltip />
        <el-table-column label="&#39118;&#38505;" width="98"><template #default="{ row }"><el-tag size="small" :type="riskTagType(row.riskLevel)">{{ riskLabel(row.riskLevel) }}</el-tag></template></el-table-column>
        <el-table-column prop="riskDescription" label="&#39118;&#38505;&#35828;&#26126;" width="150" show-overflow-tooltip />
        <el-table-column label="SQL &#39044;&#35272;" min-width="180" show-overflow-tooltip><template #default="{ row }"><code class="sql-preview">{{ compactSql(row.sqlContent) }}</code></template></el-table-column>
        <el-table-column label="&#25805;&#20316;" width="92" fixed="right" align="center" class-name="operation-cell"><template #default="{ row }"><div class="operation-actions"><el-button link type="primary" @click.stop="showDetail(row)">&#26597;&#30475;</el-button><el-button link type="primary" @click.stop="copySql(row)">&#22797;&#21046;</el-button></div></template></el-table-column>
      </el-table>
      <div v-if="!loading && !records.length" class="empty-tip">&#26242;&#26080; DDL &#21464;&#26356;&#35760;&#24405;</div>
      <div class="pagination-wrap"><el-pagination v-model:current-page="page" v-model:page-size="pageSize" :total="total" :page-sizes="[20, 50, 100]" layout="total, sizes, prev, pager, next, jumper" size="small" @change="search(false)" /></div>
    </section>

    <el-dialog v-model="detailVisible" title="DDL 详情" width="760px" append-to-body destroy-on-close>
      <div v-if="selected" class="detail-block">
        <div class="meta-grid">
          <div><b>&#25191;&#34892;&#26102;&#38388;&#65306;</b>{{ selected.createTime || '-' }}</div>
          <div><b>&#25968;&#25454;&#28304;&#65306;</b>{{ selected.dataSourceName || '-' }}</div>
          <div><b>&#25968;&#25454;&#24211;&#65306;</b>{{ selected.databaseName || '-' }}</div>
          <div><b>&#23545;&#35937;&#65306;</b>{{ selected.objectType }} / {{ selected.objectName }}</div>
          <div><b>&#39118;&#38505;&#65306;</b>{{ riskLabel(selected.riskLevel) }} - {{ selected.riskDescription }}</div>
          <div><b>&#35299;&#26512;&#29366;&#24577;&#65306;</b>{{ selected.parsed ? parsedText : unparsedText }}</div>
        </div>
        <pre class="sql-block">{{ selected.sqlContent }}</pre>
      </div>
      <template #footer><el-button v-if="selected" @click="copySql(selected)">&#22797;&#21046; SQL</el-button><el-button type="primary" @click="detailVisible = false">&#20851;&#38381;</el-button></template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { getDataSourceList, type DataSource } from '../api/datasource'
import { searchSchemaChangeDdlHistory, type SchemaChangeDdlHistoryItem } from '../api/schema-change-ddl'
import { saveText } from '../utils/fileDownload'

const props = defineProps<{ initialDataSourceId?: number; initialDatabase?: string; initialStartTime?: string; initialEndTime?: string; initialKeyword?: string }>()
const route = useRoute()
const parsedText = '\u5df2\u8bc6\u522b'
const unparsedText = '\u672a\u8bc6\u522b\uff0c\u9700\u4eba\u5de5\u786e\u8ba4'
const dataSourceList = ref<DataSource[]>([])
const records = ref<SchemaChangeDdlHistoryItem[]>([])
const loading = ref(false)
const total = ref(0)
const page = ref(1)
const pageSize = ref(20)
const dateRange = ref<string[]>([])
const detailVisible = ref(false)
const selected = ref<SchemaChangeDdlHistoryItem | null>(null)
const filters = reactive({ dataSourceId: undefined as number | undefined, databaseName: '', ddlType: '', keyword: '' })
function applyInitialState() { const q = route.query; filters.dataSourceId = props.initialDataSourceId ?? (q.dataSourceId ? Number(q.dataSourceId) : undefined); filters.databaseName = props.initialDatabase ?? (q.databaseName ? String(q.databaseName) : ''); filters.keyword = props.initialKeyword ?? (q.keyword ? String(q.keyword) : ''); const start = props.initialStartTime ?? (q.startTime ? String(q.startTime) : ''); const end = props.initialEndTime ?? (q.endTime ? String(q.endTime) : ''); dateRange.value = start && end ? [start, end] : getDefaultDateRange() }
function getDefaultDateRange() { const end = new Date(); const start = new Date(); start.setDate(start.getDate() - 7); start.setHours(0, 0, 0, 0); return [formatDate(start), formatDate(end)] }
function formatDate(d: Date) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + 'T' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0') }
async function loadDataSources() { try { const res = await getDataSourceList(); const data = (res as any)?.data ?? res; dataSourceList.value = Array.isArray(data) ? data : [] } catch (e) { console.warn('load datasource failed', e) } }
function onDataSourceChange() { const ds = dataSourceList.value.find(x => x.id === filters.dataSourceId); if (ds?.databaseName && !filters.databaseName) filters.databaseName = ds.databaseName }
async function search(resetPage = false) { if (resetPage) page.value = 1; loading.value = true; try { const res = await searchSchemaChangeDdlHistory({ dataSourceId: filters.dataSourceId, databaseName: filters.databaseName || undefined, ddlType: filters.ddlType || undefined, keyword: filters.keyword || undefined, startTime: dateRange.value?.[0], endTime: dateRange.value?.[1], page: page.value, pageSize: pageSize.value }); const data = (res as any)?.data ?? res; records.value = data.records || []; total.value = Number(data.total || 0) } catch (e: any) { ElMessage.error(e?.message || '\u67e5\u8be2 DDL \u53d8\u66f4\u5931\u8d25') } finally { loading.value = false } }
function resetFilters() { filters.dataSourceId = undefined; filters.databaseName = ''; filters.ddlType = ''; filters.keyword = ''; dateRange.value = getDefaultDateRange(); search(true) }
function showDetail(row: SchemaChangeDdlHistoryItem) { selected.value = row; detailVisible.value = true }
async function copySql(row: SchemaChangeDdlHistoryItem) { await navigator.clipboard.writeText(row.sqlContent || ''); ElMessage.success('SQL \u5df2\u590d\u5236') }
function compactSql(sql: string) { return String(sql || '').replace(/\s+/g, ' ').trim() }
function riskTagType(level: string) { if (level === 'HIGH') return 'danger'; if (level === 'MEDIUM_HIGH' || level === 'MEDIUM') return 'warning'; if (level === 'REVIEW') return 'info'; return 'success' }
function riskLabel(level: string) { const map: Record<string, string> = { HIGH: '\u9ad8\u98ce\u9669', MEDIUM_HIGH: '\u4e2d\u9ad8\u98ce\u9669', MEDIUM: '\u4e2d\u98ce\u9669', LOW: '\u4f4e\u98ce\u9669', REVIEW: '\u9700\u786e\u8ba4' }; return map[level] || level || '\u672a\u77e5' }
async function downloadText(filename: string, content: string, type = 'text/plain;charset=utf-8') { try { await saveText(filename, content, type) } catch (e: any) { ElMessage.error(e?.message || '导出失败') } }
function exportMarkdown() { const lines = ['# DDL \u7ed3\u6784\u53d8\u66f4\u6e05\u5355', '', '> \u5f53\u524d\u4ec5\u7edf\u8ba1\u901a\u8fc7\u672c\u7cfb\u7edf SQL \u5de5\u5177\u6267\u884c\u5e76\u8bb0\u5f55\u6210\u529f\u7684 DDL\u3002', '']; for (const r of records.value) { lines.push('## ' + (r.createTime || '-') + ' ' + r.ddlType + ' ' + (r.objectName || '')); lines.push('- \u6570\u636e\u6e90\uff1a' + (r.dataSourceName || '-')); lines.push('- \u6570\u636e\u5e93\uff1a' + (r.databaseName || '-')); lines.push('- \u5bf9\u8c61\uff1a' + (r.objectType || '-') + ' / ' + (r.objectName || '-')); lines.push('- \u98ce\u9669\uff1a' + riskLabel(r.riskLevel) + '\uff08' + (r.riskDescription || '-') + '\uff09'); lines.push('', '```sql', r.sqlContent || '', '```', '') } downloadText('ddl-change-history.md', lines.join('\n'), 'text/markdown;charset=utf-8') }
function exportSql() { const content = records.value.map(r => '-- ' + (r.createTime || '-') + ' ' + (r.dataSourceName || '') + '.' + (r.databaseName || '') + ' ' + riskLabel(r.riskLevel) + '\n' + (r.sqlContent || '') + ';').join('\n\n'); downloadText('ddl-change-history.sql', content, 'application/sql;charset=utf-8') }
onMounted(async () => { applyInitialState(); await loadDataSources(); await search(false) })
watch(() => [props.initialDataSourceId, props.initialDatabase, props.initialStartTime, props.initialEndTime, props.initialKeyword], async () => { applyInitialState(); await search(true) })
</script>

<style scoped>
.schema-change-history {
  height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  color: var(--text-primary);
  overflow: hidden;
}
.scope-alert { flex: none; }
.scope-alert :deep(.el-alert__title) { font-size: 13px; }
.scope-alert :deep(.el-alert__description) { margin-top: 2px; font-size: 12px; line-height: 1.45; }
.filter-card,
.result-card {
  min-width: 0;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: var(--bg-panel);
}
.filter-card { flex: none; padding: 10px 12px 2px; }
.filter-form {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 10px;
  align-items: flex-start;
}
.filter-item { flex: 1 1 220px; min-width: 200px; }
.filter-item--datasource { flex-basis: 260px; }
.filter-item--time { flex-basis: 410px; }
.filter-item--ddl { flex: 0 1 200px; }
.filter-item--keyword { flex-basis: 250px; }
.filter-form :deep(.el-form-item) { margin: 0 0 8px; }
.filter-form :deep(.el-form-item__label) { padding-right: 6px; font-size: 12px; }
.filter-form :deep(.el-form-item__content) { min-width: 0; }
.filter-control { width: 100% !important; }
.filter-actions { flex: 0 0 auto; margin-left: auto; white-space: nowrap; }
.filter-actions :deep(.el-form-item__content) { flex-wrap: nowrap; }
.filter-actions :deep(.el-button) { padding: 8px 12px; }
.result-card {
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 10px 12px;
  overflow: hidden;
}
.result-toolbar {
  flex: none;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}
.summary { display: flex; align-items: center; gap: 8px; color: var(--text-secondary); font-size: 13px; min-width: 0; }
.actions { display: flex; gap: 8px; flex: none; white-space: nowrap; }
.ddl-table { flex: 1; min-width: 0; }
.ddl-table :deep(.el-table__cell) { padding: 6px 0; }
.ddl-table :deep(.cell) { padding: 0 8px; line-height: 20px; }
.ddl-table :deep(th .cell) { font-size: 12px; font-weight: 600; }
.sql-preview {
  display: inline-block;
  max-width: 100%;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 12px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: bottom;
}
.operation-actions {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  white-space: nowrap;
}
.operation-actions :deep(.el-button) {
  margin-left: 0;
  padding: 0;
  font-size: 12px;
}
.empty-tip { padding: 18px; text-align: center; color: var(--text-muted); }
.pagination-wrap { flex: none; display: flex; justify-content: flex-end; margin-top: 10px; }
.pagination-wrap :deep(.el-pagination) { --el-pagination-button-width: 28px; --el-pagination-button-height: 28px; }
.meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 16px; margin-bottom: 12px; font-size: 13px; }
.sql-block { max-height: 360px; overflow: auto; padding: 12px; border-radius: 8px; background: #0f172a; color: #e2e8f0; white-space: pre-wrap; }
@media (max-width: 720px) {
  .filter-item,
  .filter-actions {
    flex: 1 1 100%;
    min-width: 0;
    margin-left: 0;
  }
  .result-toolbar { align-items: flex-start; flex-direction: column; }
  .meta-grid { grid-template-columns: 1fr; }
}
</style>
