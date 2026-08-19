<template>
  <div class="partition-graph">
    <VueFlow
      :id="flowId"
      :nodes="nodes"
      :edges="edges"
      :default-viewport="{ zoom: 0.9, x: 0, y: 0 }"
      :min-zoom="0.2"
      :max-zoom="2"
      :nodes-draggable="false"
      :nodes-connectable="false"
      :elements-selectable="true"
      fit-view-on-init
      @nodes-initialized="onNodesInit"
    >
      <template #node-kafkaTopic="{ data }">
        <div class="pg-node pg-node--topic">{{ data.label }}</div>
      </template>

      <template #node-kafkaPartition="{ data }">
        <div class="pg-node pg-node--partition">
          <span class="pg-partition-label">{{ data.label }}</span>
          <span class="pg-partition-offsets">{{ data.beginningOffset ?? '-' }} → {{ data.endOffset ?? '-' }}</span>
        </div>
      </template>

      <template #node-kafkaGroup="{ data }">
        <div class="pg-node pg-node--group" :class="`pg-node--group-${data.groupKind}`">
          {{ data.label }}
        </div>
      </template>

      <template #node-kafkaBroker="{ data }">
        <div
          class="pg-node pg-node--broker"
          :class="{ 'pg-node--leader': data.isLeader, 'pg-node--ur': data.isUnderReplicated }"
        >
          <span class="pg-broker-label">{{ data.label }}</span>
          <span v-if="data.isLeader" class="pg-badge pg-badge--leader">leader</span>
          <span v-if="data.isUnderReplicated" class="pg-badge pg-badge--ur">UR</span>
        </div>
      </template>

      <Background variant="dots" :gap="18" :size="1" />
      <Controls position="bottom-left" />
    </VueFlow>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { VueFlow, useVueFlow, type Node, type Edge } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/controls/dist/style.css'
import { buildPartitionGraph } from './partitionGraph'
import type { KafkaTopic } from './api'

const props = defineProps<{ topic: KafkaTopic | null }>()

const flowId = `kafka-partition-graph-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const { fitView } = useVueFlow({ id: flowId })

const nodes = ref<Node[]>([])
const edges = ref<Edge[]>([])

function rebuild() {
  if (!props.topic) {
    nodes.value = []
    edges.value = []
    return
  }
  const graph = buildPartitionGraph(props.topic)
  nodes.value = graph.nodes as unknown as Node[]
  edges.value = graph.edges as unknown as Edge[]
}

watch(() => props.topic, rebuild, { immediate: true, deep: true })

function onNodesInit() {
  fitView({ padding: 0.15 })
}

onBeforeUnmount(() => {
  // no async resources to dispose; fitView closure released with component
})
</script>

<style scoped>
.partition-graph {
  height: 460px;
  width: 100%;
  margin-top: 10px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-app);
}

.pg-node {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 12px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.2;
  border: 1px solid var(--border-color);
  background: var(--bg-panel);
  color: var(--text-primary);
  box-shadow: var(--shadow-soft);
  text-align: center;
}

.pg-node--topic {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--el-color-white);
  font-weight: 600;
}

.pg-node--partition {
  flex-direction: column;
  gap: 2px;
}

.pg-partition-label {
  font-weight: 600;
}

.pg-partition-offsets {
  color: var(--text-muted);
  font-size: 11px;
}

.pg-node--group {
  background: var(--bg-elevated);
  color: var(--text-secondary);
  font-weight: 600;
  font-size: 11px;
}

.pg-node--group-isr {
  border-color: var(--accent-secondary);
}

.pg-node--broker {
  font-family: var(--font-mono);
}

.pg-node--leader {
  border-color: var(--accent);
  border-width: 2px;
}

.pg-node--ur {
  border-color: var(--danger);
  border-width: 2px;
}

.pg-badge {
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
}

.pg-badge--leader {
  background: var(--accent);
  color: var(--el-color-white);
}

.pg-badge--ur {
  background: var(--danger);
  color: var(--el-color-white);
}

.partition-graph :deep(.vue-flow__edge-path) {
  stroke: var(--border-color);
  stroke-width: 1.5;
}

.partition-graph :deep(.vue-flow__background) {
  background: var(--bg-app);
}
</style>
