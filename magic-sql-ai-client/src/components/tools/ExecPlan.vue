<template>
  <div class="exec-plan">
    <div class="ep-sql">
      <div class="panel-title">查询 SQL</div>
      <el-input v-model="sql" type="textarea" :rows="3" placeholder="输入 SELECT 语句..." />
      <div class="ep-sql-actions">
        <el-select v-model="selectedDs" placeholder="选择数据源" size="small" style="width:180px">
          <el-option v-for="ds in dataSources" :key="ds.id" :label="ds.name" :value="ds.id" />
        </el-select>
        <el-select v-model="selectedDb" placeholder="数据库" size="small" style="width:140px" clearable>
          <el-option v-for="db in databases" :key="db" :label="db" :value="db" />
        </el-select>
        <el-button type="primary" size="small" :loading="loading" :disabled="execPlanUnsupported" :title="execPlanUnsupported ? '当前数据库类型尚未验证执行计划' : ''" @click="runExplain">分析执行计划</el-button>
      </div>
    </div>

    <div v-if="error" class="ep-error">{{ error }}</div>

    <div v-if="result" class="ep-layout">
      <div class="ep-tree">
        <div class="panel-title">执行计划</div>
        <div class="raw-text"><pre>{{ formattedResult }}</pre></div>
      </div>

      <div class="ep-stats">
        <div class="panel-title">统计</div>
        <div class="stat-grid">
          <div class="stat-item">
            <div class="stat-value">{{ (result.nodes?.length ?? 0).toLocaleString() }}</div>
            <div class="stat-label">操作节点数</div>
          </div>
          <div class="stat-item">
            <div class="stat-value">{{ (warnCount ?? 0).toLocaleString() }}</div>
            <div class="stat-label">警告节点</div>
          </div>
        </div>
        <div class="panel-title" style="margin-top:16px">优化建议</div>
        <div class="suggest-list">
          <div v-if="!warnCount" class="suggest-item info">
            <el-icon :size="14"><InfoFilled /></el-icon>
            <span>未发现明显的性能问题</span>
          </div>
          <div v-if="warnCount" class="suggest-item warn">
            <el-icon :size="14"><WarningFilled /></el-icon>
            <span>发现 {{ warnCount }} 个警告节点，请检查扫描方式和索引使用</span>
          </div>
        </div>

        <!-- AI 解读 -->
        <div class="panel-title" style="margin-top:16px">🤖 AI 解读</div>
        <div class="ai-explain-section">
          <el-button
            v-if="!aiExplainResult && !aiExplainLoading"
            size="small"
            type="primary"
            :disabled="!formattedResult"
            @click="runAiExplain"
          >
            <DIcon name="ai_robot" :size="12" />
            <span style="margin-left:4px">AI 解读执行计划</span>
          </el-button>
          <div v-else-if="aiExplainLoading" class="ai-explain-loading">
            <el-icon class="is-loading"><Loading /></el-icon>
            <span>AI 分析中...</span>
          </div>
          <div v-else-if="aiExplainResult" class="ai-explain-result">
            <div class="ai-explain-content">{{ aiExplainResult }}</div>
            <el-button size="small" text @click="aiExplainResult = ''; aiExplainError = ''">
              <el-icon><Close /></el-icon> 清除
            </el-button>
          </div>
          <div v-if="aiExplainError" class="ai-explain-error">{{ aiExplainError }}</div>
        </div>

        <!-- AI 索引建议 -->
        <div class="panel-title" style="margin-top:16px">🤖 AI 索引建议</div>
        <div class="ai-index-section">
          <el-button
            v-if="!aiIndexResult && !aiIndexLoading"
            size="small"
            type="warning"
            :disabled="!formattedResult"
            @click="runAiIndexSuggest"
          >
            <DIcon name="ai_assistant" :size="12" />
            <span style="margin-left:4px">生成索引建议</span>
          </el-button>
          <div v-else-if="aiIndexLoading" class="ai-explain-loading">
            <el-icon class="is-loading"><Loading /></el-icon>
            <span>AI 生成索引建议中...</span>
          </div>
          <div v-else-if="aiIndexResult" class="ai-explain-result">
            <div class="ai-explain-content">{{ aiIndexResult }}</div>
            <div class="ai-index-actions">
              <el-button size="small" text @click="copyText(aiIndexResult)">
                <el-icon><DocumentCopy /></el-icon> 复制 DDL
              </el-button>
              <el-button size="small" text @click="aiIndexResult = ''; aiIndexError = ''">
                <el-icon><Close /></el-icon> 清除
              </el-button>
            </div>
            <el-alert type="warning" :closable="false" show-icon style="margin-top:8px">
              <template #title>
                <span style="font-size:12px">索引会影响写入性能，请在测试环境验证后再执行</span>
              </template>
            </el-alert>
          </div>
          <div v-if="aiIndexError" class="ai-explain-error">{{ aiIndexError }}</div>
        </div>
      </div>
    </div>

    <el-empty v-if="!result && !loading && !error" description="输入 SQL 后点击「分析执行计划」" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { InfoFilled, WarningFilled, Loading, Close, DocumentCopy } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { explainSqlPlan } from '../../api/sql'
import { getDataSourceList } from '../../api/datasource'
import { getDatabases } from '../../api/metadata'
import { explainSql, optimizeSql, explainPlanAi, generateIndex } from '../../api/ai'
import { useDatabaseCapabilitiesStore } from '../../stores/databaseCapabilities'
import { isRelationalToolUnsupportedDbType, relationalToolUnsupportedMessage } from '../../utils/dbTypeGuards'
import { isWorkbenchExecPlanUnsupportedDbType } from '../../utils/workbenchHelpers'
import DIcon from '../DIcon.vue'

interface ExplainPlanVO {
  nodes?: PlanNode[]
  rawText?: string
}

interface PlanNode {
  id: string
  operation: string
  table?: string
  type?: string
  rows?: number
  cost?: number
  extra?: string
  warn?: boolean
  depth?: number
}

const sql = ref('')
const selectedDs = ref<number>()
const selectedDb = ref('')
const loading = ref(false)
const error = ref('')
const result = ref<ExplainPlanVO | null>(null)
const dataSources = ref<{ id: number; name: string; dbType?: string }[]>([])
const databases = ref<string[]>([])
const databaseCapabilities = useDatabaseCapabilitiesStore()
const selectedDataSource = computed(() => dataSources.value.find(ds => ds.id === selectedDs.value))
const execPlanUnsupported = computed(() => {
  const dbType = selectedDataSource.value?.dbType
  return isWorkbenchExecPlanUnsupportedDbType(dbType, {
    hasSnapshot: databaseCapabilities.hasSnapshot,
    explainSupported: databaseCapabilities.supports(dbType, 'explain'),
  })
})

function warnUnverifiedExecPlan(): boolean {
  if (!execPlanUnsupported.value) return false
  ElMessage.warning('当前数据库类型尚未验证执行计划，仅开放已验证的工作台动作')
  return true
}

// AI 解读状态
const aiExplainLoading = ref(false)
const aiExplainResult = ref('')
const aiExplainError = ref('')

// AI 索引建议状态
const aiIndexLoading = ref(false)
const aiIndexResult = ref('')
const aiIndexError = ref('')

onMounted(async () => {
  try {
    const res = await getDataSourceList()
    dataSources.value = (res ?? []).map((d: any) => ({ id: d.id, name: d.name, dbType: d.dbType }))
  } catch {}
})

watch(selectedDs, async (id) => {
  databases.value = []
  selectedDb.value = ''
  if (!id) return
  if (warnUnverifiedExecPlan()) return
  if (isRelationalToolUnsupportedDbType(selectedDataSource.value?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(selectedDataSource.value?.dbType))
    return
  }
  try {
    const res = await getDatabases(id)
    databases.value = res ?? []
  } catch {}
})

async function runExplain() {
  if (!sql.value.trim()) return ElMessage.warning('请输入 SQL')
  if (!selectedDs.value) return ElMessage.warning('请选择数据源')
  if (warnUnverifiedExecPlan()) return
  if (isRelationalToolUnsupportedDbType(selectedDataSource.value?.dbType)) {
    ElMessage.warning(relationalToolUnsupportedMessage(selectedDataSource.value?.dbType))
    return
  }
  loading.value = true
  error.value = ''
  result.value = null
  try {
    const res = await explainSqlPlan({
      dataSourceId: selectedDs.value,
      databaseName: selectedDb.value || undefined,
      sql: sql.value
    })
    // request interceptor unwraps Result.data, so res is ExplainPlanVO directly
    const plan = res as unknown as ExplainPlanVO
    if (!plan) {
      error.value = 'EXPLAIN 返回空结果'
      return
    }
    result.value = plan
  } catch (e: any) {
    error.value = e?.message ?? '执行失败'
  } finally {
    loading.value = false
  }
}

const warnCount = computed(() => {
  const nodes = result.value?.nodes ?? []
  return nodes.filter(n => n.warn).length
})

async function runAiExplain() {
  if (!formattedResult.value) return
  aiExplainLoading.value = true
  aiExplainResult.value = ''
  aiExplainError.value = ''
  try {
    // 041 专用接口：结构化解读执行计划，避免借道 /api/ai/explain-sql
    const res = await explainPlanAi({
      sql: sql.value,
      explainPlan: formattedResult.value,
      dbType: dataSources.value.find(d => d.id === selectedDs.value)?.dbType
    })
    // 组装成可读文本展示；如结构化字段为空则回退到 rawResponse（兼容 LLM 偶发未按 JSON 输出）
    const sections: string[] = []
    if (res.bottlenecks?.length) sections.push('【性能瓶颈】\n' + res.bottlenecks.map(s => '• ' + s).join('\n'))
    if (res.joinCost) sections.push('【JOIN 成本】\n' + res.joinCost)
    if (res.indexSuggestions?.length) sections.push('【索引建议】\n' + res.indexSuggestions.map(s => '• ' + s).join('\n'))
    if (res.rewriteSuggestions?.length) sections.push('【SQL 改写建议】\n' + res.rewriteSuggestions.map(s => '• ' + s).join('\n'))
    aiExplainResult.value = sections.length ? sections.join('\n\n') : (res.rawResponse || '未生成解读')
  } catch (e: any) {
    aiExplainError.value = e?.message || 'AI 解读失败'
    // 兜底：旧路径（避免后端尚未部署新接口时整页不可用）
    try {
      const fallback = await explainSql(
        `执行计划分析：\n${formattedResult.value}\n\n请分析上述执行计划的性能瓶颈，指出是否存在全表扫描、索引缺失、JOIN效率低等问题，并给出优化建议。`,
        undefined
      )
      aiExplainResult.value = fallback
      aiExplainError.value = ''
    } catch (_) { /* keep original error */ }
  } finally {
    aiExplainLoading.value = false
  }
}

async function runAiIndexSuggest() {
  if (!sql.value.trim() || !formattedResult.value) return
  aiIndexLoading.value = true
  aiIndexResult.value = ''
  aiIndexError.value = ''
  try {
    // 042 专用接口：结构化 DDL + 收益 + 写入成本
    const res = await generateIndex({
      sql: sql.value,
      explainPlan: formattedResult.value,
      dbType: dataSources.value.find(d => d.id === selectedDs.value)?.dbType
    })
    if (res.suggestions?.length) {
      aiIndexResult.value = res.suggestions.map((s, i) =>
        `#${i + 1}\nDDL: ${s.ddl}\n适用 SQL: ${s.applicableSql}\n预期收益: ${s.expectedBenefit}\n写入成本: ${s.writeCost}`
      ).join('\n\n')
    } else {
      aiIndexResult.value = res.rawResponse || '未生成索引建议'
    }
  } catch (e: any) {
    aiIndexError.value = e?.message || 'AI 索引建议生成失败'
    // 兜底：旧 optimizeSql 路径
    try {
      const fallback = await optimizeSql({
        sql: sql.value,
        dbType: dataSources.value.find(d => d.id === selectedDs.value)?.dbType
      })
      aiIndexResult.value = fallback.indexSuggestions || '未生成索引建议'
      aiIndexError.value = ''
    } catch (_) { /* keep original error */ }
  } finally {
    aiIndexLoading.value = false
  }
}

function copyText(text: string) {
  navigator.clipboard?.writeText(text).then(
    () => ElMessage.success('已复制到剪贴板'),
    () => ElMessage.error('复制失败')
  )
}

const formattedResult = computed(() => {
  const plan = result.value
  if (!plan) return ''
  const nodes = plan.nodes ?? []
  if (!nodes.length && plan.rawText) return plan.rawText
  if (!nodes.length) return '无数据'
  const hasReadableNode = nodes.some(node => Boolean(node.operation || node.table || node.type || node.extra))
  if (!hasReadableNode && plan.rawText) return plan.rawText
  return nodes.map((n: PlanNode) => {
    const indent = '  '.repeat(n.depth ?? 0)
    const warn = n.warn ? ' [!]' : ''
    const meta = [
      n.table ? `table=${n.table}` : '',
      n.type ? `type=${n.type}` : '',
      n.rows != null ? `rows=${n.rows}` : '',
      n.cost != null ? `cost=${n.cost.toFixed(2)}` : '',
      n.extra || ''
    ].filter(Boolean).join('  ')
    return `${indent}${n.operation}${warn}  ${meta}`
  }).join('\n')
})
</script>

<style scoped>
.exec-plan {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow: hidden;
}
.ep-sql {
  flex-shrink: 0;
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 30%, transparent);
  padding: 12px;
}
.panel-title { font-size: 13px; font-weight: 600; color: var(--text-secondary); margin-bottom: 8px; }
.ep-sql-actions { margin-top: 8px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.ep-sql-actions :deep(.el-select) {
  width: min(100%, 190px) !important;
}
.ep-error { color: var(--danger); font-size: 13px; padding: 8px 12px; background: color-mix(in srgb, var(--danger) 8%, transparent); border-radius: 8px; }
.ep-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(260px, 300px);
  gap: 10px;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.ep-tree,
.ep-stats {
  min-width: 0;
  min-height: 0;
  border: 1px solid color-mix(in srgb, var(--border-color) 78%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--bg-elevated) 30%, transparent);
  padding: 12px;
  overflow: auto;
}
.raw-text pre { margin: 0; font-size: 11px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text-primary); }
.stat-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.stat-item { text-align: center; padding: 10px; border: 1px solid var(--border-color); border-radius: 8px; background: var(--bg-elevated); }
.stat-value { font-size: 18px; font-weight: 700; }
.stat-label { font-size: 11px; color: var(--text-secondary); margin-top: 2px; }
.suggest-list { display: flex; flex-direction: column; gap: 6px; }
.suggest-item { display: flex; align-items: flex-start; gap: 6px; padding: 8px; border-radius: 6px; font-size: 12px; line-height: 1.5; }
.suggest-item.info { background: color-mix(in srgb, var(--accent) 8%, transparent); color: var(--text-secondary); }
.suggest-item.warn { background: color-mix(in srgb, var(--danger) 8%, transparent); color: var(--danger); }

@media (max-width: 900px) {
  .exec-plan {
    overflow: auto;
  }
  .ep-layout {
    grid-template-columns: 1fr;
    overflow: visible;
  }
  .ep-tree,
  .ep-stats {
    min-height: 260px;
  }
  .ep-sql-actions :deep(.el-select),
  .ep-sql-actions :deep(.el-button) {
    flex: 1 1 160px;
  }
}
</style>
