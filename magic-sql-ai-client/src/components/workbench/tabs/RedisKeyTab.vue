<template>
  <div class="redis-tab">
    <div v-if="status === 'loading'" class="redis-status">
      <el-icon class="is-loading" :size="18"><Loading /></el-icon>
      <span>{{ translateOr('workbenchOutput.redisKeyLoading', '正在加载 Redis Key...') }}</span>
    </div>

    <div v-else-if="status === 'error'" class="redis-status redis-status-error">
      <span>{{ errorMsg }}</span>
      <el-button size="small" @click="loadDetail">
        <el-icon><Refresh /></el-icon>
        重试
      </el-button>
    </div>

    <template v-else>
      <div class="redis-toolbar">
        <div class="redis-title">
          <span class="redis-type">{{ detail?.type || '-' }}</span>
          <span class="redis-key" :title="keyName">{{ keyName }}</span>
          <span class="redis-meta">DB {{ dbIndex }}</span>
        </div>
        <div class="redis-actions">
          <el-select v-model="ttlMode" size="small" class="ttl-mode" :disabled="saving || readonly">
            <el-option label="保持 TTL" value="keep" />
            <el-option label="永久" value="persist" />
            <el-option label="设置过期" value="expire" />
          </el-select>
          <el-input-number
            v-if="ttlMode === 'expire'"
            v-model="ttlSeconds"
            :min="1"
            :step="60"
            size="small"
            class="ttl-input"
            :disabled="saving || readonly"
          />
          <span class="ttl-current">当前 TTL: {{ ttlLabel }}</span>
          <el-button size="small" @click="loadDetail" :disabled="saving">
            <el-icon><Refresh /></el-icon>
            刷新
          </el-button>
          <el-button size="small" type="primary" :disabled="!dirty || readonly" :loading="saving" @click="save">
            <el-icon><Check /></el-icon>
            保存
          </el-button>
        </div>
      </div>

      <div v-if="readonly" class="redis-notice">
        <el-icon><WarningFilled /></el-icon>
        <span>{{ readonlyReason }}</span>
      </div>

      <section v-if="redisType === 'string'" class="redis-editor redis-string">
        <el-input
          v-model="stringValue"
          type="textarea"
          resize="none"
          :autosize="false"
          spellcheck="false"
          :disabled="saving"
          class="string-editor"
        />
      </section>

      <section v-else-if="redisType === 'hash'" class="redis-editor">
        <div class="table-actions">
          <el-button size="small" @click="addHashRow" :disabled="saving">
            <el-icon><Plus /></el-icon>
            字段
          </el-button>
        </div>
        <el-table :data="hashRows" border size="small" class="redis-table">
          <el-table-column prop="field" label="Field" min-width="220">
            <template #default="{ row }">
              <el-input v-model="row.field" size="small" :disabled="saving" />
            </template>
          </el-table-column>
          <el-table-column prop="value" label="Value" min-width="320">
            <template #default="{ row }">
              <el-input v-model="row.value" size="small" :disabled="saving" />
            </template>
          </el-table-column>
          <el-table-column width="56" align="center">
            <template #default="{ $index }">
              <el-button link type="danger" :disabled="saving" @click="hashRows.splice($index, 1)">
                <el-icon><Delete /></el-icon>
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </section>

      <section v-else-if="redisType === 'list'" class="redis-editor">
        <div class="table-actions">
          <el-button size="small" @click="addListRow" :disabled="saving">
            <el-icon><Plus /></el-icon>
            元素
          </el-button>
        </div>
        <el-table :data="listRows" border size="small" class="redis-table">
          <el-table-column label="#" width="70" align="center">
            <template #default="{ $index }">{{ $index }}</template>
          </el-table-column>
          <el-table-column prop="value" label="Value" min-width="420">
            <template #default="{ row }">
              <el-input v-model="row.value" size="small" :disabled="saving" />
            </template>
          </el-table-column>
          <el-table-column width="56" align="center">
            <template #default="{ $index }">
              <el-button link type="danger" :disabled="saving" @click="listRows.splice($index, 1)">
                <el-icon><Delete /></el-icon>
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </section>

      <section v-else-if="redisType === 'set'" class="redis-editor">
        <div class="table-actions">
          <el-button size="small" @click="addSetRow" :disabled="saving">
            <el-icon><Plus /></el-icon>
            Member
          </el-button>
        </div>
        <el-table :data="setRows" border size="small" class="redis-table">
          <el-table-column prop="member" label="Member" min-width="420">
            <template #default="{ row }">
              <el-input v-model="row.member" size="small" :disabled="saving" />
            </template>
          </el-table-column>
          <el-table-column width="56" align="center">
            <template #default="{ $index }">
              <el-button link type="danger" :disabled="saving" @click="setRows.splice($index, 1)">
                <el-icon><Delete /></el-icon>
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </section>

      <section v-else-if="redisType === 'zset'" class="redis-editor">
        <div class="table-actions">
          <el-button size="small" @click="addZsetRow" :disabled="saving">
            <el-icon><Plus /></el-icon>
            Member
          </el-button>
        </div>
        <el-table :data="zsetRows" border size="small" class="redis-table">
          <el-table-column prop="member" label="Member" min-width="320">
            <template #default="{ row }">
              <el-input v-model="row.member" size="small" :disabled="saving" />
            </template>
          </el-table-column>
          <el-table-column prop="score" label="Score" width="180">
            <template #default="{ row }">
              <el-input-number v-model="row.score" size="small" :controls="false" class="score-input" :disabled="saving" />
            </template>
          </el-table-column>
          <el-table-column width="56" align="center">
            <template #default="{ $index }">
              <el-button link type="danger" :disabled="saving" @click="zsetRows.splice($index, 1)">
                <el-icon><Delete /></el-icon>
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </section>

      <section v-else-if="redisType === 'stream'" class="redis-editor">
        <el-table :data="streamRows" border size="small" class="redis-table">
          <el-table-column prop="id" label="ID" width="220" show-overflow-tooltip />
          <el-table-column prop="body" label="Fields" min-width="420">
            <template #default="{ row }">
              <pre class="stream-body">{{ row.body }}</pre>
            </template>
          </el-table-column>
        </el-table>
      </section>

      <section v-else class="redis-editor redis-string">
        <pre class="raw-value">{{ rawValue }}</pre>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Check, Delete, Loading, Plus, Refresh, WarningFilled } from '@element-plus/icons-vue'
import { translateOr } from '../../../utils/i18nText'
import { ElMessage } from 'element-plus'
import { redisGetKeyDetail, redisUpdateKey, type RedisKeyDetail } from '../../../api/nosql'
import { useTabStore } from '../../../stores/tabs'

const props = defineProps<{ tabId: string }>()

const tabStore = useTabStore()
const tab = computed(() => tabStore.tabs.find(t => t.id === props.tabId))
const connectionId = computed(() => Number(tab.value?.connectionId || 0))
const dbIndex = computed(() => Number(tab.value?.database || 0))
const keyName = computed(() => tab.value?.title || '')

type Status = 'loading' | 'loaded' | 'error'
type TtlMode = 'keep' | 'persist' | 'expire'

const status = ref<Status>('loading')
const errorMsg = ref('')
const saving = ref(false)
const detail = ref<RedisKeyDetail | null>(null)
const redisType = computed(() => String(detail.value?.type || '').toLowerCase())

const stringValue = ref('')
const hashRows = ref<{ field: string; value: string }[]>([])
const listRows = ref<{ value: string }[]>([])
const setRows = ref<{ member: string }[]>([])
const zsetRows = ref<{ member: string; score: number }[]>([])
const streamRows = ref<{ id: string; body: string }[]>([])
const originalSignature = ref('')
const ttlMode = ref<TtlMode>('keep')
const ttlSeconds = ref(3600)

const readonly = computed(() => redisType.value === 'stream' || !['string', 'hash', 'list', 'set', 'zset'].includes(redisType.value))
const readonlyReason = computed(() => {
  if (redisType.value === 'stream') return 'Stream 暂不支持原地编辑，可以使用 Redis 命令 XADD/XDEL 操作。'
  return `暂不支持编辑 ${redisType.value || 'unknown'} 类型。`
})
const ttlLabel = computed(() => {
  const ttl = detail.value?.ttl
  if (ttl == null) return '-'
  if (ttl === -1) return '永久'
  if (ttl === -2) return '已过期'
  return `${ttl}s`
})
const rawValue = computed(() => JSON.stringify(detail.value?.value ?? null, null, 2))
const dirty = computed(() => !readonly.value && signature() !== originalSignature.value)

function signature() {
  return JSON.stringify({
    type: redisType.value,
    value: buildValuePayload(false),
    ttlMode: ttlMode.value,
    ttlSeconds: ttlMode.value === 'expire' ? ttlSeconds.value : null
  })
}

async function loadDetail() {
  if (!connectionId.value || !keyName.value) {
    status.value = 'error'
    errorMsg.value = 'Redis 标签页缺少连接或 Key 信息'
    return
  }
  status.value = 'loading'
  try {
    const res = await redisGetKeyDetail(connectionId.value, dbIndex.value, keyName.value)
    detail.value = res
    hydrate(res)
    status.value = 'loaded'
  } catch (e: any) {
    errorMsg.value = e?.message || '加载 Redis Key 失败'
    status.value = 'error'
  }
}

function hydrate(next: RedisKeyDetail) {
  const type = String(next.type || '').toLowerCase()
  const value = normalizeRedisValue(next.value)
  stringValue.value = type === 'string' ? String(value ?? '') : ''
  hashRows.value = type === 'hash' && value && typeof value === 'object' && !Array.isArray(value)
    ? Object.entries(value).map(([field, val]) => ({ field, value: String(val ?? '') }))
    : []
  listRows.value = type === 'list' && Array.isArray(value)
    ? value.map(v => ({ value: String(v ?? '') }))
    : []
  setRows.value = type === 'set' && Array.isArray(value)
    ? value.map(v => ({ member: String(v ?? '') }))
    : []
  zsetRows.value = type === 'zset' && Array.isArray(value)
    ? value.map((v: any) => ({ member: String(v?.member ?? ''), score: Number(v?.score ?? 0) }))
    : []
  streamRows.value = type === 'stream' && Array.isArray(value)
    ? value.map((v: any) => ({ id: String(v?.id ?? ''), body: JSON.stringify(v?.body ?? {}, null, 2) }))
    : []
  ttlMode.value = 'keep'
  ttlSeconds.value = next.ttl && next.ttl > 0 ? next.ttl : 3600
  originalSignature.value = signature()
}

function normalizeRedisValue(value: any): any {
  if (Array.isArray(value) && value.length === 1 && value[0] && typeof value[0] === 'object' && 'result' in value[0]) {
    return value[0].result
  }
  if (value && typeof value === 'object' && !Array.isArray(value) && 'result' in value && Object.keys(value).length === 1) {
    return value.result
  }
  return value
}

function buildValuePayload(validate = true): any {
  switch (redisType.value) {
    case 'string':
      return stringValue.value
    case 'hash': {
      const map: Record<string, string> = {}
      for (const row of hashRows.value) {
        const field = row.field.trim()
        if (!field) {
          if (validate) throw new Error('Hash field 不能为空')
          continue
        }
        map[field] = row.value
      }
      if (validate && Object.keys(map).length === 0) throw new Error('Redis 不支持空 Hash，请至少保留一个字段')
      return map
    }
    case 'list': {
      if (validate && listRows.value.length === 0) throw new Error('Redis 不支持空 List，请至少保留一个元素')
      return listRows.value.map(row => row.value)
    }
    case 'set': {
      const members = setRows.value.map(row => row.member).filter(v => v !== '')
      if (validate && members.length === 0) throw new Error('Redis 不支持空 Set，请至少保留一个 member')
      if (validate && new Set(members).size !== members.length) throw new Error('Set member 不能重复')
      return members
    }
    case 'zset': {
      const rows = zsetRows.value.filter(row => row.member !== '')
      if (validate && rows.length === 0) throw new Error('Redis 不支持空 ZSet，请至少保留一个 member')
      if (validate && new Set(rows.map(row => row.member)).size !== rows.length) throw new Error('ZSet member 不能重复')
      if (validate && rows.some(row => !Number.isFinite(Number(row.score)))) throw new Error('ZSet score 必须是数字')
      return rows.map(row => ({ member: row.member, score: Number(row.score) }))
    }
    default:
      return null
  }
}

function buildTtlPayload(): number | null {
  if (ttlMode.value === 'keep') return null
  if (ttlMode.value === 'persist') return -1
  return Number(ttlSeconds.value || 1)
}

async function save() {
  if (!detail.value || readonly.value) return
  let value: any
  try {
    value = buildValuePayload(true)
  } catch (e: any) {
    ElMessage.warning(e?.message || '请检查 Redis 值')
    return
  }
  saving.value = true
  try {
    const next = await redisUpdateKey({
      dataSourceId: connectionId.value,
      db: dbIndex.value,
      key: keyName.value,
      type: redisType.value,
      value,
      ttl: buildTtlPayload()
    })
    detail.value = next
    hydrate(next)
    ElMessage.success('Redis Key 已保存')
  } catch (e: any) {
    ElMessage.error(e?.message || '保存 Redis Key 失败')
  } finally {
    saving.value = false
  }
}

function addHashRow() {
  hashRows.value.push({ field: '', value: '' })
}
function addListRow() {
  listRows.value.push({ value: '' })
}
function addSetRow() {
  setRows.value.push({ member: '' })
}
function addZsetRow() {
  zsetRows.value.push({ member: '', score: 0 })
}

onMounted(loadDetail)
watch(() => props.tabId, loadDetail)
</script>

<style scoped>
.redis-tab {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  overflow: hidden;
  background: var(--bg-main);
}
.redis-status {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--text-secondary);
  font-size: 13px;
}
.redis-status-error {
  color: var(--danger);
}
.redis-toolbar {
  flex: 0 0 auto;
  min-height: 34px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid var(--border-color);
  padding-bottom: 6px;
}
.redis-title,
.redis-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.redis-type {
  flex: 0 0 auto;
  padding: 2px 6px;
  border-radius: 4px;
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 10%, transparent);
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
}
.redis-key {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 13px;
  color: var(--text-primary);
}
.redis-meta,
.ttl-current {
  flex: 0 0 auto;
  color: var(--text-secondary);
  font-size: 12px;
}
.ttl-mode {
  width: 108px;
}
.ttl-input {
  width: 118px;
}
.redis-notice {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border: 1px solid color-mix(in srgb, var(--warning) 35%, var(--border-color));
  border-radius: 6px;
  color: var(--warning);
  background: color-mix(in srgb, var(--warning) 8%, transparent);
  font-size: 12px;
}
.redis-editor {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.redis-string :deep(.el-textarea),
.redis-string :deep(.el-textarea__inner) {
  height: 100%;
  min-height: 0 !important;
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
}
.string-editor {
  flex: 1;
  min-height: 0;
}
.table-actions {
  flex: 0 0 auto;
  display: flex;
  justify-content: flex-end;
  padding-bottom: 6px;
}
.redis-table {
  flex: 1;
  min-height: 0;
}
.score-input {
  width: 100%;
}
.stream-body,
.raw-value {
  margin: 0;
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
}
.raw-value {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 10px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-elevated);
}
@media (max-width: 900px) {
  .redis-toolbar {
    align-items: stretch;
    flex-direction: column;
  }
  .redis-actions {
    flex-wrap: wrap;
  }
}
</style>
