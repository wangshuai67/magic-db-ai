<template>
  <div class="kafka-tab">
    <header class="kafka-header">
      <div>
        <h2>Kafka Cluster</h2>
        <p>{{ connectionName }} · {{ loadedAt || 'not loaded' }}</p>
      </div>
      <div class="header-actions">
        <el-radio-group v-model="viewMode" size="small">
          <el-radio-button value="table">{{ translateOr('kafka.viewTable', 'Table') }}</el-radio-button>
          <el-radio-button value="graph">{{ translateOr('kafka.viewGraph', 'Topology') }}</el-radio-button>
        </el-radio-group>
        <el-button size="small" @click="load">
          <el-icon><Refresh /></el-icon>
          Refresh
        </el-button>
      </div>
    </header>

    <div v-if="status === 'loading'" class="kafka-state">
      <el-icon class="is-loading"><Loading /></el-icon>
      <span>Loading cluster nodes...</span>
    </div>
    <div v-else-if="status === 'error'" class="kafka-state is-error">
      <el-icon><WarningFilled /></el-icon>
      <span>{{ errorMsg }}</span>
    </div>
    <template v-else>
      <section class="kafka-metrics">
        <div class="kafka-metric">
          <span>Nodes</span>
          <strong>{{ nodes.length }}</strong>
        </div>
        <div class="kafka-metric">
          <span>Controller</span>
          <strong>{{ controllerLabel }}</strong>
        </div>
      </section>

      <el-table v-if="viewMode === 'table'" :data="nodes" size="small" border class="kafka-table">
        <el-table-column prop="id" label="ID" width="90" />
        <el-table-column prop="host" label="Host" min-width="180" show-overflow-tooltip />
        <el-table-column prop="port" label="Port" width="100" />
        <el-table-column prop="rack" label="Rack" min-width="120" show-overflow-tooltip />
        <el-table-column label="Role" width="130">
          <template #default="{ row }">
            <el-tag v-if="row.controller" size="small" type="success">Controller</el-tag>
            <span v-else>Broker</span>
          </template>
        </el-table-column>
      </el-table>

      <KafkaBrokerGraph v-else :brokers="nodes" />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Loading, Refresh, WarningFilled } from '@element-plus/icons-vue'
import { kafkaCluster, type KafkaClusterNode } from './api'
import { useDataSourceStore } from '../../stores/datasource'
import { useTabStore } from '../../stores/tabs'
import { translateOr } from '../../utils/i18nText'
import KafkaBrokerGraph from './KafkaBrokerGraph.vue'

const props = defineProps<{ tabId: string }>()

const tabStore = useTabStore()
const dsStore = useDataSourceStore()
const tab = computed(() => tabStore.tabs.find(t => t.id === props.tabId))
const connectionId = computed(() => Number(tab.value?.connectionId || 0))
const connectionName = computed(() => dsStore.dataSourceList.find(ds => Number(ds.id) === connectionId.value)?.name || 'Kafka')

const viewMode = ref<'table' | 'graph'>('table')
const status = ref<'loading' | 'loaded' | 'error'>('loading')
const errorMsg = ref('')
const loadedAt = ref('')
const nodes = ref<KafkaClusterNode[]>([])
const controllerLabel = computed(() => {
  const controller = nodes.value.find(node => node.controller)
  return controller ? `${controller.host}:${controller.port}` : '-'
})

async function load() {
  if (!connectionId.value) return
  status.value = 'loading'
  errorMsg.value = ''
  try {
    nodes.value = await kafkaCluster(connectionId.value)
    loadedAt.value = new Date().toLocaleTimeString()
    status.value = 'loaded'
  } catch (e: any) {
    status.value = 'error'
    errorMsg.value = e?.message || 'Load Kafka cluster failed'
  }
}

onMounted(load)
watch(connectionId, load)
</script>

<style scoped>
.kafka-tab {
  height: 100%;
  padding: 16px;
  overflow: auto;
  background: var(--bg-app);
  color: var(--text-primary);
}

.kafka-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px;
}

.kafka-header h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
}

.kafka-header p {
  margin: 4px 0 0;
  color: var(--text-muted);
  font-size: 12px;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.kafka-state {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 120px;
  color: var(--text-secondary);
}

.kafka-state.is-error {
  color: var(--danger);
}

.kafka-metrics {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}

.kafka-metric {
  padding: 12px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-panel);
}

.kafka-metric span {
  display: block;
  color: var(--text-muted);
  font-size: 12px;
}

.kafka-metric strong {
  display: block;
  margin-top: 6px;
  font-size: 18px;
}

.kafka-table {
  width: 100%;
}
</style>
