<template>
  <div class="broker-graph-wrap">
    <VueFlow
      :id="flowId"
      :nodes="vfNodes"
      :edges="vfEdges"
      fit-view-on-init
      :min-zoom="0.2"
      :max-zoom="3"
      :nodes-draggable="true"
      :nodes-connectable="false"
      :elements-selectable="true"
    >
      <template #node-broker="nodeProps">
        <div class="broker-node" :class="{ 'broker-node--controller': nodeProps.data.controller }">
          <div v-if="nodeProps.data.controller" class="broker-node-badge">(controller)</div>
          <div class="broker-node-id">Broker {{ nodeProps.data.id }}</div>
          <div class="broker-node-addr">{{ nodeProps.data.host }}:{{ nodeProps.data.port }}</div>
        </div>
      </template>
      <Background />
      <Controls />
    </VueFlow>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { VueFlow } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/controls/dist/style.css'
import type { Node, Edge } from '@vue-flow/core'
import type { KafkaClusterNode } from './api'
import { layoutBrokerGraph } from './brokerGraph'

const props = defineProps<{ brokers: KafkaClusterNode[] }>()

// Unique id per component instance so several graphs can coexist without store clashes
const flowId = `broker-graph-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

const vfNodes = computed<Node[]>(() =>
  layoutBrokerGraph(props.brokers).nodes.map(node => ({
    id: node.id,
    type: 'broker',
    position: { x: node.x, y: node.y },
    data: {
      id: node.id,
      host: node.host,
      port: node.port,
      rack: node.rack,
      controller: !!node.controller
    }
  }))
)

const vfEdges = computed<Edge[]>(() =>
  layoutBrokerGraph(props.brokers).edges.map(edge => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    type: 'default',
    style: { stroke: 'var(--border-color)', strokeWidth: 1.5 }
  }))
)
</script>

<style scoped>
.broker-graph-wrap {
  width: 100%;
  height: 420px;
  border: 1px solid var(--border-color);
  border-radius: 6px;
  background: var(--bg-app);
}

.broker-node {
  background: var(--bg-panel);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 10px 14px;
  min-width: 140px;
}

.broker-node--controller {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent);
}

.broker-node-badge {
  font-size: 10px;
  color: var(--accent);
  font-weight: 650;
  margin-bottom: 2px;
}

.broker-node-id {
  font-weight: 600;
  font-size: 13px;
  color: var(--text-primary);
}

.broker-node-addr {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
}
</style>
