<template>
  <div class="migration-assessment">
    <div class="assessment-header">
      <h3>{{ translateOr('tools.items.migration-assessment.name', '迁移兼容性评估') }}</h3>
      <p class="assessment-subtitle">
        {{ translateOr('tools.items.migration-assessment.desc', '扫描源库对象,分析目标库兼容性风险与工作量') }}
      </p>
    </div>

    <el-form :model="form" label-width="100px" size="default" class="assessment-form">
      <el-form-item :label="translateOr('miscViews.sourceDatabase', '源数据库')">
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

      <el-form-item :label="translateOr('miscViews.targetDatabase', '目标数据库')">
        <div class="form-row">
          <el-select
            v-model="form.targetDbType"
            placeholder="选择目标数据库类型"
            style="width: 200px"
            @change="onTargetTypeChange"
          >
            <el-option label="达梦 (DM)" value="DM" />
            <el-option label="人大金仓 (Kingbase)" value="KINGBASE_ES" />
            <el-option label="openGauss" value="OPENGAUSS" />
            <el-option label="OceanBase (MySQL)" value="OCEANBASE" />
            <el-option label="OceanBase (Oracle)" value="OCEANBASE_ORACLE" />
          </el-select>

          <el-select
            v-if="targetVersionOptions.length"
            v-model="form.targetVersion"
            placeholder="目标版本"
            clearable
            style="width: 200px"
          >
            <el-option
              v-for="opt in targetVersionOptions"
              :key="opt.value"
              :label="opt.label"
              :value="opt.value"
            />
          </el-select>
        </div>
        <div v-if="targetVersionOptions.length" class="form-hint">
          不同版本兼容性差异较大，建议选择实际目标版本以获得准确评估
        </div>
      </el-form-item>

      <el-form-item>
        <el-button type="primary" :loading="assessing" :disabled="!canAssess" @click="runAssessment">
          {{ translateOr('miscViews.startAssessment', '开始评估') }}
        </el-button>
        <el-button @click="resetForm">{{ translateOr('miscViews.reset', '重置') }}</el-button>
      </el-form-item>
    </el-form>

    <div v-if="report" class="assessment-report">
      <el-alert
        v-if="report.partial && report.scanWarnings && report.scanWarnings.length > 0"
        type="warning"
        :closable="false"
        class="scan-warning-banner"
      >
        <template #title>
          <strong>⚠️ 扫描不完整警告</strong>
        </template>
        <ul class="warning-list">
          <li v-for="(warning, idx) in report.scanWarnings" :key="idx">{{ warning }}</li>
        </ul>
      </el-alert>

      <div class="report-summary">
        <div class="summary-card" :class="`risk-${report.overallRisk.toLowerCase()}`">
          <div class="summary-label">总体风险</div>
          <div class="summary-value">{{ report.overallRisk }}</div>
        </div>
        <div class="summary-card">
          <div class="summary-label">预估工作量</div>
          <div class="summary-value">{{ report.estimatedEffort }}</div>
        </div>
        <div class="summary-card">
          <div class="summary-label">扫描对象</div>
          <div class="summary-value">{{ report.totalObjects }}</div>
        </div>
      </div>

      <el-tabs v-model="activeTab" class="report-tabs">
        <el-tab-pane label="类型兼容性" name="types">
          <div v-if="report.typeIssues.length === 0" class="empty-section">
            <el-empty description="未发现类型兼容性问题" />
          </div>
          <el-table v-else :data="report.typeIssues" stripe>
            <!-- 只给出"影响 N 列"无法排期，展开行落到具体 表.列 才可执行 -->
            <el-table-column type="expand">
              <template #default="{ row }">
                <div class="expand-detail">
                  <template v-if="row.affectedColumns && row.affectedColumns.length > 0">
                    <div class="expand-title">受影响列</div>
                    <div class="affected-columns">
                      <el-tag
                        v-for="col in row.affectedColumns"
                        :key="col"
                        size="small"
                        class="affected-column-tag"
                      >{{ col }}</el-tag>
                    </div>
                    <div v-if="row.truncated" class="expand-hint">
                      仅展示前 {{ row.affectedColumns.length }} 列示例，实际共影响
                      {{ row.affectedCount }} 列，完整清单请导出报告查看。
                    </div>
                  </template>
                  <div v-else class="expand-hint">本次扫描未采集到具体列名。</div>
                </div>
              </template>
            </el-table-column>
            <el-table-column prop="sourceType" label="源类型" width="150" />
            <el-table-column prop="targetType" label="目标类型" width="150" />
            <el-table-column prop="risk" label="风险" width="100">
              <template #default="{ row }">
                <el-tag :type="riskTagType(row.risk)">{{ row.risk }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="warning" label="说明" />
            <el-table-column prop="affectedCount" label="影响列数" width="100" />
            <el-table-column prop="affectedTableCount" label="影响表数" width="100">
              <template #default="{ row }">{{ row.affectedTableCount ?? '-' }}</template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <el-tab-pane label="对象兼容性" name="objects">
          <div v-if="report.objectIssues.length === 0" class="empty-section">
            <el-empty description="未发现对象兼容性问题" />
          </div>
          <template v-else>
            <!-- 真实对象要改写代码，版本能力差异要改部署方案，混在一张表里会让用户按错方向排期 -->
            <div class="object-filters">
              <el-radio-group v-model="objectCategoryFilter" size="small">
                <el-radio-button label="all">全部 ({{ report.objectIssues.length }})</el-radio-button>
                <el-radio-button label="OBJECT">库内对象 ({{ realObjectCount }})</el-radio-button>
                <el-radio-button label="VERSION_FEATURE">版本能力 ({{ versionFeatureCount }})</el-radio-button>
              </el-radio-group>
              <el-input
                v-model="objectKeyword"
                size="small"
                clearable
                placeholder="按对象名称/原因过滤"
                class="object-keyword"
              />
            </div>
            <div v-if="filteredObjectIssues.length === 0" class="empty-section">
              <el-empty description="当前筛选条件下没有匹配的对象" />
            </div>
            <el-table v-else :data="filteredObjectIssues" stripe>
              <el-table-column prop="category" label="分类" width="110">
                <template #default="{ row }">
                  <el-tag :type="categoryTagType(row.category)" size="small">
                    {{ categoryLabel(row.category) }}
                  </el-tag>
                </template>
              </el-table-column>
              <el-table-column prop="objectType" label="对象类型" width="120" />
              <el-table-column prop="objectName" label="对象名称" width="200" />
              <el-table-column prop="risk" label="风险" width="100">
                <template #default="{ row }">
                  <el-tag :type="riskTagType(row.risk)">{{ row.risk }}</el-tag>
                </template>
              </el-table-column>
              <el-table-column prop="reason" label="原因" />
              <el-table-column prop="recommendation" label="建议" />
            </el-table>
          </template>
        </el-tab-pane>

        <el-tab-pane label="建议措施" name="recommendations">
          <div v-if="report.recommendations.length === 0" class="empty-section">
            <el-empty description="暂无建议措施" />
          </div>
          <div v-else class="recommendations-list">
            <div v-for="(rec, idx) in report.recommendations" :key="idx" class="recommendation-item">
              <div class="rec-priority" :class="`priority-${rec.priority.toLowerCase()}`">{{ rec.priority }}</div>
              <div class="rec-content">
                <div class="rec-title">{{ rec.title }}</div>
                <div class="rec-detail">{{ rec.detail }}</div>
                <div v-if="rec.relatedItems && rec.relatedItems.length > 0" class="rec-related">
                  相关项: {{ rec.relatedItems.join(', ') }}
                </div>
                <!-- 建议要能落到证据上，否则用户得自己回头猜是哪几个对象 -->
                <el-button
                  v-if="canJump(rec.targetSection)"
                  class="rec-jump"
                  type="primary"
                  link
                  size="small"
                  @click="jumpToSection(rec.targetSection!)"
                >查看{{ sectionLabel(rec.targetSection!) }} →</el-button>
              </div>
            </div>
          </div>
        </el-tab-pane>
      </el-tabs>

      <div class="report-actions">
        <el-dropdown trigger="click" @command="exportReport">
          <el-button :loading="exportLoading !== null">
            {{ exportLoading ? '导出中...' : '导出报告' }}
            <el-icon class="el-icon--right"><arrow-down /></el-icon>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="html">导出 HTML</el-dropdown-item>
              <el-dropdown-item command="markdown">导出 Markdown</el-dropdown-item>
              <el-dropdown-item command="json">导出 JSON</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
    </div>

    <el-empty v-else-if="!assessing" description="配置源数据库和目标类型后开始评估" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { ArrowDown } from '@element-plus/icons-vue'
import { useDataSourceStore } from '../../stores/datasource'
import { translateOr } from '../../utils/i18nText'
import { getDatabases } from '../../api/metadata'
import { assessMigration, type MigrationAssessmentReport } from '../../api/migration'
import { saveText } from '@/utils/fileDownload'
import { buildReportExport, generateExportFilename } from '@/utils/reportExport'

const dataSourceStore = useDataSourceStore()

const form = ref({
  sourceConnectionId: undefined as number | undefined,
  sourceDatabase: '',
  targetDbType: '',
  targetVersion: ''
})

const sourceDatabases = ref<string[]>([])
const assessing = ref(false)
const report = ref<MigrationAssessmentReport | null>(null)
const activeTab = ref('types')

const dataSources = computed(() => dataSourceStore.dataSources)

/** 各目标库的版本选项。值需能被后端 DbVersionHelper 解析 */
const TARGET_VERSION_OPTIONS: Record<string, { label: string; value: string }[]> = {
  DM: [
    { label: 'DM8 (兼容 Oracle 12c+)', value: '8.1' },
    { label: 'DM7 (兼容 Oracle 11g)', value: '7.6' }
  ],
  KINGBASE_ES: [
    { label: 'V8R6 (内核 PG 12)', value: 'V8R6' },
    { label: 'V8R3 (内核 PG 9.6)', value: 'V8R3' }
  ],
  OCEANBASE: [
    { label: '4.x (兼容 MySQL 8.0)', value: '4.2' },
    { label: '3.x (兼容 MySQL 5.7)', value: '3.2' }
  ],
  OCEANBASE_ORACLE: [
    { label: '4.x (Oracle 模式)', value: '4.2' },
    { label: '3.x (Oracle 模式)', value: '3.2' }
  ],
  OPENGAUSS: [
    { label: '5.x', value: '5.0' },
    { label: '3.x', value: '3.0' },
    { label: '2.x', value: '2.0' }
  ]
}

const targetVersionOptions = computed(
  () => TARGET_VERSION_OPTIONS[form.value.targetDbType] || []
)

function onTargetTypeChange() {
  form.value.targetVersion = ''
}

const canAssess = computed(() =>
  form.value.sourceConnectionId &&
  form.value.sourceDatabase &&
  form.value.targetDbType
)

onMounted(() => {
  dataSourceStore.fetchDataSources()
})

async function onSourceConnectionChange() {
  form.value.sourceDatabase = ''
  sourceDatabases.value = []

  if (!form.value.sourceConnectionId) return

  try {
    const resp = await getDatabases(form.value.sourceConnectionId)
    sourceDatabases.value = resp || []
  } catch (err: any) {
    ElMessage.error('获取数据库列表失败: ' + (err.message || err))
  }
}

async function runAssessment() {
  if (assessing.value) return

  assessing.value = true
  report.value = null

  try {
    const result = await assessMigration({
      sourceConnectionId: form.value.sourceConnectionId!,
      sourceDatabase: form.value.sourceDatabase,
      targetDbType: form.value.targetDbType,
      targetVersion: form.value.targetVersion || undefined
    })

    report.value = result

    ElMessage.success('评估完成')
  } catch (err: any) {
    ElMessage.error('评估失败: ' + (err.message || err))
  } finally {
    assessing.value = false
  }
}

function resetForm() {
  form.value = {
    sourceConnectionId: undefined,
    sourceDatabase: '',
    targetDbType: '',
    targetVersion: ''
  }
  sourceDatabases.value = []
  report.value = null
}

function riskTagType(risk: string) {
  const map: Record<string, any> = {
    LOW: 'success',
    MEDIUM: 'warning',
    HIGH: 'danger',
    CRITICAL: 'danger'
  }
  return map[risk] || 'info'
}

const objectCategoryFilter = ref<'all' | 'OBJECT' | 'VERSION_FEATURE'>('all')
const objectKeyword = ref('')

/** 后端没写 category 的老报告按"库内对象"处理，不能凭空归到版本能力 */
function normalizeCategory(category?: string) {
  return category === 'VERSION_FEATURE' ? 'VERSION_FEATURE' : 'OBJECT'
}

const realObjectCount = computed(
  () => (report.value?.objectIssues ?? []).filter(o => normalizeCategory(o.category) === 'OBJECT').length
)
const versionFeatureCount = computed(
  () => (report.value?.objectIssues ?? []).filter(o => normalizeCategory(o.category) === 'VERSION_FEATURE').length
)

const filteredObjectIssues = computed(() => {
  const issues = report.value?.objectIssues ?? []
  const keyword = objectKeyword.value.trim().toLowerCase()
  return issues.filter(issue => {
    if (objectCategoryFilter.value !== 'all'
        && normalizeCategory(issue.category) !== objectCategoryFilter.value) {
      return false
    }
    if (!keyword) return true
    return `${issue.objectName} ${issue.objectType} ${issue.reason}`.toLowerCase().includes(keyword)
  })
})

function categoryLabel(category?: string) {
  return normalizeCategory(category) === 'VERSION_FEATURE' ? '版本能力' : '库内对象'
}

function categoryTagType(category?: string) {
  return normalizeCategory(category) === 'VERSION_FEATURE' ? 'warning' : 'info'
}

const SECTION_LABELS: Record<string, string> = { types: '类型兼容性', objects: '对象兼容性' }

function canJump(targetSection?: string) {
  return !!targetSection && targetSection in SECTION_LABELS
}

function sectionLabel(targetSection: string) {
  return SECTION_LABELS[targetSection] ?? targetSection
}

function jumpToSection(targetSection: string) {
  if (!canJump(targetSection)) return
  // 从"版本能力确认"跳过去时把筛选一起带上，否则用户还要自己再筛一次
  if (targetSection === 'objects' && versionFeatureCount.value > 0 && realObjectCount.value > 0) {
    objectCategoryFilter.value = 'all'
  }
  activeTab.value = targetSection
}

const exportLoading = ref<'html' | 'markdown' | 'json' | null>(null)

async function exportReport(format: 'html' | 'markdown' | 'json') {
  if (!report.value || exportLoading.value) return

  exportLoading.value = format
  try {
    const filename = generateExportFilename(report.value, format)
    const content = buildReportExport(report.value, { format, filename })
    const mimeType = format === 'html' ? 'text/html' : format === 'markdown' ? 'text/markdown' : 'application/json'
    const saved = await saveText(filename, content, mimeType)
    if (saved) ElMessage.success('导出成功')
  } catch (error: any) {
    ElMessage.error(error?.message || '导出失败')
  } finally {
    exportLoading.value = null
  }
}
</script>

<style scoped>
.migration-assessment {
  padding: 20px;
}

.assessment-header {
  margin-bottom: 24px;
}

.assessment-header h3 {
  margin: 0 0 8px 0;
  font-size: 18px;
  font-weight: 600;
}

.assessment-subtitle {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 14px;
}

.assessment-form {
  margin-bottom: 24px;
}

.form-row {
  display: flex;
  gap: 12px;
}

.form-hint {
  width: 100%;
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--el-text-color-secondary);
}

.assessment-report {
  margin-top: 24px;
}

.report-summary {
  display: flex;
  gap: 16px;
  margin-bottom: 24px;
}

.summary-card {
  flex: 1;
  padding: 16px;
  background: var(--el-fill-color-light);
  border-radius: 4px;
  text-align: center;
}

.summary-card.risk-low {
  background: #f0f9ff;
  border: 1px solid #67c23a;
}

.summary-card.risk-medium {
  background: #fef0e6;
  border: 1px solid #e6a23c;
}

.summary-card.risk-high {
  background: #fef0f0;
  border: 1px solid #f56c6c;
}

.summary-card.risk-critical {
  background: #fef0f0;
  border: 2px solid #f56c6c;
}

.scan-warning-banner {
  margin-bottom: 16px;
}

.warning-list {
  margin: 8px 0 0 0;
  padding-left: 20px;
  font-size: 13px;
  line-height: 1.6;
}

.empty-section {
  padding: 20px 0;
}

.expand-detail {
  padding: 8px 24px 12px;
}

.expand-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 8px;
}

.affected-columns {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.affected-column-tag {
  font-family: var(--el-font-family-monospace, monospace);
}

.expand-hint {
  margin-top: 8px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}

.object-filters {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.object-keyword {
  max-width: 240px;
}

.summary-label {
  font-size: 14px;
  color: var(--el-text-color-secondary);
  margin-bottom: 8px;
}

.summary-value {
  font-size: 24px;
  font-weight: 600;
}

.report-tabs {
  margin-bottom: 16px;
}

.recommendations-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.recommendation-item {
  display: flex;
  gap: 12px;
  padding: 16px;
  background: var(--el-fill-color-light);
  border-radius: 4px;
}

.rec-priority {
  flex-shrink: 0;
  width: 48px;
  height: 32px;
  line-height: 32px;
  text-align: center;
  background: var(--el-color-primary);
  color: white;
  border-radius: 4px;
  font-weight: 600;
  font-size: 12px;
}

.rec-priority.priority-p0 {
  background: var(--el-color-danger);
}

.rec-priority.priority-p1 {
  background: var(--el-color-warning);
}

.rec-priority.priority-p2 {
  background: var(--el-color-primary);
}

.rec-related {
  margin-top: 8px;
  font-size: 13px;
  color: var(--el-text-color-secondary);
}

.rec-jump {
  margin-top: 4px;
  padding-left: 0;
}

.rec-content {
  flex: 1;
}

.rec-title {
  font-weight: 600;
  margin-bottom: 4px;
}

.rec-detail {
  color: var(--el-text-color-secondary);
  font-size: 14px;
}

.report-actions {
  margin-top: 16px;
  text-align: right;
}
</style>
