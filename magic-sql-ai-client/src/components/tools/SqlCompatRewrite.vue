<template>
  <div class="sql-compat-rewrite">
    <div class="rewrite-header">
      <h3>{{ t('tools.items.sql-compat-rewrite.name') }}</h3>
      <p class="rewrite-subtitle">
        {{ t('tools.items.sql-compat-rewrite.desc') }}
      </p>
    </div>

    <el-form :model="form" label-width="100px" size="default" class="rewrite-form">
      <el-form-item label="源数据库">
        <el-select v-model="form.sourceDbType" placeholder="选择源数据库类型" style="width: 250px">
          <el-option label="Oracle" value="ORACLE" />
          <el-option label="MySQL" value="MYSQL" />
          <el-option label="SQL Server" value="SQLSERVER" />
          <el-option label="PostgreSQL" value="POSTGRESQL" />
          <el-option label="达梦 (DM)" value="DM" />
          <el-option label="人大金仓 (Kingbase)" value="KINGBASE_ES" />
        </el-select>
      </el-form-item>

      <el-form-item label="目标数据库">
        <div class="form-row">
          <el-select v-model="form.targetDbType" placeholder="选择目标数据库类型" style="width: 250px" @change="onTargetTypeChange">
            <el-option label="Oracle" value="ORACLE" />
            <el-option label="MySQL" value="MYSQL" />
            <el-option label="SQL Server" value="SQLSERVER" />
            <el-option label="PostgreSQL" value="POSTGRESQL" />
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
            style="width: 180px"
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
          不同版本语法差异较大，建议选择实际目标版本
        </div>
      </el-form-item>

      <el-form-item label="对象类型">
        <el-select v-model="form.objectType" placeholder="选择对象类型" style="width: 250px">
          <el-option label="普通查询 (QUERY)" value="QUERY" />
          <el-option label="视图 (VIEW)" value="VIEW" />
          <el-option label="存储过程 (PROCEDURE)" value="PROCEDURE" />
          <el-option label="函数 (FUNCTION)" value="FUNCTION" />
          <el-option label="触发器 (TRIGGER)" value="TRIGGER" />
        </el-select>
      </el-form-item>

      <el-form-item label="源 SQL">
        <el-input
          v-model="form.sourceSql"
          type="textarea"
          :rows="10"
          placeholder="粘贴需要改写的 SQL 代码..."
          class="sql-textarea"
        />
      </el-form-item>

      <el-form-item label="AI 辅助">
        <el-checkbox v-model="form.useAi">
          启用 AI 处理复杂语法（过程体/触发器/复杂函数）
        </el-checkbox>
        <div class="form-hint">
          规则引擎处理简单语法转换；AI 处理复杂逻辑，但响应较慢
        </div>
      </el-form-item>

      <el-form-item>
        <el-button type="primary" :loading="rewriting" :disabled="!canRewrite" @click="runRewrite">
          开始改写
        </el-button>
        <el-button @click="resetForm">重置</el-button>
      </el-form-item>
    </el-form>

    <div v-if="result" class="rewrite-result">
      <div class="result-header">
        <h4>改写结果</h4>
        <el-tag v-if="result.requiresManualReview" type="warning">需人工审查</el-tag>
        <el-tag v-else type="success">自动改写完成</el-tag>
      </div>

      <div class="result-explanation">
        <el-alert type="info" :closable="false" show-icon>
          <template #title>
            <div style="white-space: pre-wrap">{{ result.explanation }}</div>
          </template>
        </el-alert>
      </div>

      <div class="result-sql">
        <div class="sql-header">
          <span>改写后的 SQL</span>
          <el-button size="small" @click="copyRewrittenSql">复制</el-button>
        </div>
        <pre class="sql-content">{{ result.rewrittenSql }}</pre>
      </div>

      <div v-if="result.issues.length" class="result-issues">
        <h5>兼容性问题明细（{{ result.issues.length }} 项）</h5>
        <el-table :data="result.issues" stripe size="small">
          <el-table-column prop="description" label="问题描述" min-width="200" />
          <el-table-column prop="originalSyntax" label="原语法" width="150">
            <template #default="{ row }">
              <code>{{ row.originalSyntax }}</code>
            </template>
          </el-table-column>
          <el-table-column prop="rewrittenSyntax" label="改写后" width="150">
            <template #default="{ row }">
              <code>{{ row.rewrittenSyntax }}</code>
            </template>
          </el-table-column>
          <el-table-column prop="confidence" label="置信度" width="100">
            <template #default="{ row }">
              <el-tag :type="confidenceTagType(row.confidence)" size="small">
                {{ row.confidence }}
              </el-tag>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { ElMessage } from 'element-plus'
import { rewriteSql, type SqlRewriteRequest, type SqlRewriteResult } from '@/api/migration'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const form = ref<SqlRewriteRequest>({
  sourceSql: '',
  sourceDbType: 'ORACLE',
  targetDbType: 'DM',
  objectType: 'QUERY',
  targetVersion: '',
  useAi: false
})

const rewriting = ref(false)
const result = ref<SqlRewriteResult | null>(null)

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

const targetVersionOptions = computed(() => TARGET_VERSION_OPTIONS[form.value.targetDbType] || [])

const canRewrite = computed(() => {
  return form.value.sourceSql.trim().length > 0 &&
         form.value.sourceDbType &&
         form.value.targetDbType &&
         form.value.sourceDbType !== form.value.targetDbType
})

function onTargetTypeChange() {
  form.value.targetVersion = ''
}

async function runRewrite() {
  if (!canRewrite.value) return

  rewriting.value = true
  result.value = null

  try {
    const resp = await rewriteSql({
      ...form.value,
      targetVersion: form.value.targetVersion || undefined
    })
    result.value = resp
    ElMessage.success('改写完成')
  } catch (error: any) {
    ElMessage.error(error.message || '改写失败')
  } finally {
    rewriting.value = false
  }
}

function resetForm() {
  form.value = {
    sourceSql: '',
    sourceDbType: 'ORACLE',
    targetDbType: 'DM',
    objectType: 'QUERY',
    targetVersion: '',
    useAi: false
  }
  result.value = null
}

function copyRewrittenSql() {
  if (!result.value) return
  navigator.clipboard.writeText(result.value.rewrittenSql)
  ElMessage.success('已复制到剪贴板')
}

function confidenceTagType(confidence: string) {
  if (confidence === 'HIGH') return 'success'
  if (confidence === 'MEDIUM') return ''
  return 'warning'
}
</script>

<style scoped>
.sql-compat-rewrite {
  padding: 20px;
  max-width: 1200px;
  margin: 0 auto;
}

.rewrite-header {
  margin-bottom: 24px;
}

.rewrite-header h3 {
  font-size: 20px;
  font-weight: 600;
  margin: 0 0 8px;
}

.rewrite-header .rewrite-subtitle {
  color: var(--el-text-color-secondary);
  font-size: 14px;
  margin: 0;
}

.rewrite-form .form-row {
  display: flex;
  gap: 12px;
  align-items: center;
}

.rewrite-form .form-hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-top: 4px;
}

.rewrite-form .sql-textarea {
  font-family: 'Consolas', 'Monaco', monospace;
}

.rewrite-result {
  margin-top: 32px;
  border-top: 1px solid var(--el-border-color);
  padding-top: 24px;
}

.rewrite-result .result-header {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}

.rewrite-result .result-header h4 {
  font-size: 16px;
  font-weight: 600;
  margin: 0;
}

.rewrite-result .result-explanation {
  margin-bottom: 16px;
}

.rewrite-result .result-sql {
  margin-bottom: 24px;
}

.rewrite-result .result-sql .sql-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 12px;
  background: var(--el-fill-color-light);
  border: 1px solid var(--el-border-color);
  border-bottom: none;
  border-radius: 4px 4px 0 0;
}

.rewrite-result .result-sql .sql-header span {
  font-weight: 500;
  font-size: 14px;
}

.rewrite-result .result-sql .sql-content {
  margin: 0;
  padding: 16px;
  background: var(--el-fill-color-blank);
  border: 1px solid var(--el-border-color);
  border-radius: 0 0 4px 4px;
  font-family: 'Consolas', 'Monaco', monospace;
  font-size: 13px;
  line-height: 1.6;
  overflow-x: auto;
  white-space: pre-wrap;
  word-wrap: break-word;
}

.rewrite-result .result-issues h5 {
  font-size: 14px;
  font-weight: 600;
  margin: 0 0 12px;
}

.rewrite-result .result-issues code {
  padding: 2px 6px;
  background: var(--el-fill-color-light);
  border-radius: 3px;
  font-size: 12px;
  font-family: 'Consolas', 'Monaco', monospace;
}
</style>
