<template>
  <div class="redis-tool-tab">
    <div v-if="status === 'loading'" class="redis-tool-status">
      <el-icon class="is-loading" :size="18"><Loading /></el-icon>
      <span>正在加载 Redis 信息...</span>
    </div>

    <div v-else-if="status === 'error'" class="redis-tool-status redis-tool-error">
      <el-icon><WarningFilled /></el-icon>
      <span>{{ errorMsg }}</span>
      <el-button size="small" @click="load">
        <el-icon><Refresh /></el-icon>
        重试
      </el-button>
    </div>

    <template v-else>
      <header class="redis-tool-header">
        <div>
          <div class="redis-tool-title">{{ toolTitle }}</div>
          <div class="redis-tool-subtitle">
            <span>{{ connectionName }}</span>
            <span>DB {{ dbIndex }}</span>
            <span>{{ loadedAt }}</span>
          </div>
        </div>
        <el-button size="small" @click="load">
          <el-icon><Refresh /></el-icon>
          刷新
        </el-button>
      </header>

      <section class="redis-metrics">
        <div v-for="metric in metrics" :key="metric.label" class="redis-metric">
          <span class="metric-label">{{ metric.label }}</span>
          <strong>{{ metric.value }}</strong>
          <span v-if="metric.hint" class="metric-hint">{{ metric.hint }}</span>
        </div>
      </section>

      <section v-if="dbRows.length" class="redis-section">
        <div class="section-head">
          <h3>DB / Keyspace</h3>
        </div>
        <el-table :data="dbRows" size="small" border class="redis-info-table">
          <el-table-column prop="db" label="DB" width="90" />
          <el-table-column prop="keys" label="Keys" width="120" />
          <el-table-column prop="expires" label="Expires" width="120" />
          <el-table-column prop="avgTtl" label="Avg TTL" width="140" />
          <el-table-column prop="source" label="Source" min-width="180" show-overflow-tooltip />
        </el-table>
      </section>

      <section v-for="section in visibleSections" :key="section.name" class="redis-section">
        <div class="section-head">
          <h3>{{ section.name }}</h3>
          <span>{{ section.rows.length }} 项</span>
        </div>
        <el-table :data="section.rows" size="small" border class="redis-info-table">
          <el-table-column prop="key" label="配置项" min-width="220" show-overflow-tooltip />
          <el-table-column prop="value" label="值" min-width="360" show-overflow-tooltip />
        </el-table>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Loading, Refresh, WarningFilled } from '@element-plus/icons-vue'
import { redisExecute } from '../../../api/nosql'
import { useDataSourceStore } from '../../../stores/datasource'
import { useTabStore, type RedisToolKind } from '../../../stores/tabs'

const props = defineProps<{ tabId: string }>()

type Status = 'loading' | 'loaded' | 'error'
type InfoSections = Record<string, Record<string, string>>

const tabStore = useTabStore()
const dsStore = useDataSourceStore()

const tab = computed(() => tabStore.tabs.find(t => t.id === props.tabId))
const info = computed(() => tab.value?.redisToolInfo)
const kind = computed<RedisToolKind>(() => info.value?.kind || 'info')
const connectionId = computed(() => Number(tab.value?.connectionId || 0))
const dbIndex = computed(() => Number(tab.value?.database || info.value?.db || 0))
const connectionName = computed(() => dsStore.dataSourceList.find(ds => Number(ds.id) === connectionId.value)?.name || 'Redis')
const toolTitle = computed(() => info.value?.title || 'Redis 信息')

const status = ref<Status>('loading')
const errorMsg = ref('')
const loadedAt = ref('')
const sections = ref<InfoSections>({})
const dbSize = ref<number | null>(null)

const commandPlan = computed(() => {
  switch (kind.value) {
    case 'monitor':
      return ['INFO server', 'INFO stats', 'INFO memory', 'INFO keyspace', 'DBSIZE']
    case 'memory':
      return ['INFO memory']
    case 'keyspace':
    case 'db':
      return ['INFO keyspace', 'DBSIZE']
    case 'info':
    default:
      return ['INFO']
  }
})

const preferredSections = computed(() => {
  switch (kind.value) {
    case 'monitor':
      return ['Server', 'Stats', 'Memory', 'Clients', 'Keyspace']
    case 'memory':
      return ['Memory']
    case 'keyspace':
    case 'db':
      return ['Keyspace']
    case 'info':
    default:
      return Object.keys(sections.value)
  }
})

const visibleSections = computed(() => {
  const names = preferredSections.value.length ? preferredSections.value : Object.keys(sections.value)
  return names
    .filter(name => sections.value[name])
    .map(name => ({
      name,
      rows: Object.entries(sections.value[name]).map(([key, value]) => ({ key, value }))
    }))
})

const dbRows = computed(() => {
  const keyspace = sections.value.Keyspace || {}
  const rows = Object.entries(keyspace)
    .map(([db, value]) => parseKeyspaceRow(db, value))
    .filter(Boolean) as Array<{ db: string; keys: string; expires: string; avgTtl: string; source: string }>
  if (!rows.length && dbSize.value != null) {
    rows.push({ db: `db${dbIndex.value}`, keys: String(dbSize.value), expires: '-', avgTtl: '-', source: 'DBSIZE' })
  }
  return rows
})

const metrics = computed(() => {
  const server = sections.value.Server || {}
  const clients = sections.value.Clients || {}
  const stats = sections.value.Stats || {}
  const memory = sections.value.Memory || {}
  const firstDb = dbRows.value.find(row => row.db === `db${dbIndex.value}`) || dbRows.value[0]
  const base = [
    { label: 'Redis 版本', value: valueOrDash(server.redis_version), hint: server.redis_mode },
    { label: '运行时间', value: formatDuration(server.uptime_in_seconds), hint: server.tcp_port ? `端口 ${server.tcp_port}` : '' },
    { label: '连接数', value: valueOrDash(clients.connected_clients), hint: clients.blocked_clients ? `阻塞 ${clients.blocked_clients}` : '' },
    { label: '内存', value: valueOrDash(memory.used_memory_human || memory.used_memory), hint: memory.used_memory_peak_human ? `峰值 ${memory.used_memory_peak_human}` : '' },
    { label: 'OPS', value: valueOrDash(stats.instantaneous_ops_per_sec), hint: stats.total_commands_processed ? `累计 ${stats.total_commands_processed}` : '' },
    { label: 'Keys', value: firstDb?.keys || (dbSize.value == null ? '-' : String(dbSize.value)), hint: firstDb?.db || `DB ${dbIndex.value}` }
  ]
  if (kind.value === 'memory') {
    return base.filter(item => ['内存', 'Redis 版本', '运行时间'].includes(item.label)).concat([
      { label: 'RSS', value: valueOrDash(memory.used_memory_rss_human || memory.used_memory_rss), hint: '' },
      { label: '碎片率', value: valueOrDash(memory.mem_fragmentation_ratio), hint: '' },
      { label: '数据集', value: valueOrDash(memory.used_memory_dataset_perc), hint: '' }
    ])
  }
  return base
})

async function load() {
  if (!connectionId.value) {
    status.value = 'error'
    errorMsg.value = '缺少 Redis 连接'
    return
  }
  status.value = 'loading'
  errorMsg.value = ''
  try {
    const merged: InfoSections = {}
    dbSize.value = null
    for (const command of commandPlan.value) {
      const res = await redisExecute({ dataSourceId: connectionId.value, db: dbIndex.value, command })
      if (!res.success) throw new Error(res.message || `${command} 执行失败`)
      const result = res.data?.[0]?.result
      if (command === 'DBSIZE') {
        dbSize.value = Number(result)
      } else {
        mergeSections(merged, parseInfo(String(result || '')))
      }
    }
    sections.value = merged
    loadedAt.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    status.value = 'loaded'
  } catch (e: any) {
    status.value = 'error'
    errorMsg.value = e?.message || '加载 Redis 信息失败'
  }
}

function parseInfo(raw: string): InfoSections {
  const parsed: InfoSections = {}
  let current = 'General'
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    if (line.startsWith('#')) {
      current = line.replace(/^#+\s*/, '').trim() || 'General'
      parsed[current] ||= {}
      continue
    }
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    parsed[current] ||= {}
    parsed[current][line.slice(0, idx)] = line.slice(idx + 1)
  }
  return parsed
}

function mergeSections(target: InfoSections, next: InfoSections) {
  for (const [name, values] of Object.entries(next)) {
    target[name] = { ...(target[name] || {}), ...values }
  }
}

function parseKeyspaceRow(db: string, value: string) {
  const fields: Record<string, string> = {}
  for (const part of value.split(',')) {
    const [key, nextValue] = part.split('=')
    if (key) fields[key] = nextValue || ''
  }
  return {
    db,
    keys: fields.keys || '-',
    expires: fields.expires || '-',
    avgTtl: fields.avg_ttl || '-',
    source: value
  }
}

function valueOrDash(value: unknown) {
  const text = String(value ?? '').trim()
  return text || '-'
}

function formatDuration(value: unknown) {
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds <= 0) return '-'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (days > 0) return `${days} 天 ${hours} 小时`
  if (hours > 0) return `${hours} 小时 ${minutes} 分钟`
  return `${minutes} 分钟`
}

onMounted(load)
watch(() => props.tabId, load)
</script>

<style scoped>
.redis-tool-tab {
  height: 100%;
  min-height: 0;
  overflow: auto;
  padding: 12px;
  background: var(--bg-primary);
  color: var(--text-primary);
}
.redis-tool-status {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--text-secondary);
}
.redis-tool-error {
  color: var(--danger);
}
.redis-tool-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.redis-tool-title {
  font-size: 16px;
  font-weight: 700;
}
.redis-tool-subtitle {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 4px;
  font-size: 12px;
  color: var(--text-secondary);
}
.redis-metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px;
  margin-bottom: 12px;
}
.redis-metric {
  min-height: 76px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  padding: 10px;
  background: var(--bg-secondary);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
}
.metric-label,
.metric-hint,
.section-head span {
  font-size: 12px;
  color: var(--text-secondary);
}
.redis-metric strong {
  font-size: 18px;
  line-height: 1.2;
  overflow-wrap: anywhere;
}
.redis-section {
  margin-top: 12px;
}
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}
.section-head h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
}
.redis-info-table {
  width: 100%;
}
:deep(.el-table) {
  --el-table-bg-color: var(--bg-secondary);
  --el-table-tr-bg-color: var(--bg-secondary);
  --el-table-header-bg-color: var(--bg-tertiary);
  --el-table-border-color: var(--border-color);
}
</style>
