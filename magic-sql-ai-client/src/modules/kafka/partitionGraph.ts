import dagre from 'dagre'
import type { KafkaClusterNode, KafkaPartition, KafkaTopic } from './api'

/** Custom vue-flow node type names used by KafkaPartitionGraph.vue slots. */
export const PARTITION_GRAPH_NODE_TYPES = {
  topic: 'kafkaTopic',
  partition: 'kafkaPartition',
  group: 'kafkaGroup',
  broker: 'kafkaBroker'
} as const

export interface PartitionGraphBrokerData {
  host: string
  port: number
  label: string
  isLeader: boolean
  /** In replicas of some partition but absent from that partition's ISR. */
  isUnderReplicated: boolean
}

export interface PartitionGraphNode {
  id: string
  type: string
  position: { x: number; y: number }
  data: Record<string, unknown>
}

export interface PartitionGraphEdge {
  id: string
  source: string
  target: string
}

export interface PartitionGraph {
  nodes: PartitionGraphNode[]
  edges: PartitionGraphEdge[]
}

const TOPIC_NODE_ID = 'topic'
const partitionNodeId = (partition: number) => `p-${partition}`
const replicasGroupId = (partition: number) => `p-${partition}-replicas`
const isrGroupId = (partition: number) => `p-${partition}-isr`
const brokerNodeId = (key: string) => `b-${key}`

export function brokerKey(node?: KafkaClusterNode | null): string {
  if (!node) return ''
  return `${node.host}:${node.port}`
}

interface BrokerMeta {
  host: string
  port: number
  isLeader: boolean
  isUnderReplicated: boolean
}

function collectBrokers(partitions: KafkaPartition[]): Map<string, BrokerMeta> {
  const brokers = new Map<string, BrokerMeta>()

  const ensure = (node?: KafkaClusterNode | null): string | null => {
    if (!node) return null
    const key = brokerKey(node)
    if (!brokers.has(key)) {
      brokers.set(key, { host: node.host, port: node.port, isLeader: false, isUnderReplicated: false })
    }
    return key
  }

  for (const partition of partitions) {
    const leaderKey = ensure(partition.leader)
    if (leaderKey) {
      const meta = brokers.get(leaderKey)!
      meta.isLeader = true
    }

    const isrKeys = new Set((partition.isr || []).map(n => brokerKey(n)).filter(Boolean))
    for (const replica of partition.replicas || []) {
      const key = ensure(replica)
      if (key && !isrKeys.has(key)) {
        brokers.get(key)!.isUnderReplicated = true
      }
    }
    for (const isr of partition.isr || []) {
      ensure(isr)
    }
  }

  return brokers
}

/**
 * Build the raw node/edge topology (positions zeroed) for a topic.
 * Structure: Topic → partitions → (replicas group + isr group) → shared brokers.
 * Broker nodes are de-duplicated by host:port; leaders and under-replicated
 * brokers are flagged for styling.
 */
export function buildPartitionGraphData(topic: KafkaTopic): PartitionGraph {
  const partitions = topic?.partitions || []
  const brokers = collectBrokers(partitions)

  const nodes: PartitionGraphNode[] = []
  const edges: PartitionGraphEdge[] = []
  const zero = () => ({ x: 0, y: 0 })

  nodes.push({
    id: TOPIC_NODE_ID,
    type: PARTITION_GRAPH_NODE_TYPES.topic,
    position: zero(),
    data: { label: topic?.name || 'topic' }
  })

  for (const partition of partitions) {
    const pid = partitionNodeId(partition.partition)
    nodes.push({
      id: pid,
      type: PARTITION_GRAPH_NODE_TYPES.partition,
      position: zero(),
      data: {
        index: partition.partition,
        label: `P${partition.partition}`,
        beginningOffset: partition.beginningOffset,
        endOffset: partition.endOffset
      }
    })
    edges.push({ id: `e-${TOPIC_NODE_ID}-${pid}`, source: TOPIC_NODE_ID, target: pid })

    const replicaKeys = (partition.replicas || []).map(brokerKey).filter(Boolean)
    if (replicaKeys.length > 0) {
      const rgid = replicasGroupId(partition.partition)
      nodes.push({
        id: rgid,
        type: PARTITION_GRAPH_NODE_TYPES.group,
        position: zero(),
        data: { label: 'Replicas', groupKind: 'replicas' }
      })
      edges.push({ id: `e-${pid}-${rgid}`, source: pid, target: rgid })
      for (const key of replicaKeys) {
        edges.push({ id: `e-${rgid}-${key}`, source: rgid, target: brokerNodeId(key) })
      }
    }

    const isrKeys = (partition.isr || []).map(brokerKey).filter(Boolean)
    if (isrKeys.length > 0) {
      const igid = isrGroupId(partition.partition)
      nodes.push({
        id: igid,
        type: PARTITION_GRAPH_NODE_TYPES.group,
        position: zero(),
        data: { label: 'ISR', groupKind: 'isr' }
      })
      edges.push({ id: `e-${pid}-${igid}`, source: pid, target: igid })
      for (const key of isrKeys) {
        edges.push({ id: `e-${igid}-${key}`, source: igid, target: brokerNodeId(key) })
      }
    }
  }

  for (const [key, meta] of brokers) {
    const data: PartitionGraphBrokerData = {
      host: meta.host,
      port: meta.port,
      label: `${meta.host}:${meta.port}`,
      isLeader: meta.isLeader,
      isUnderReplicated: meta.isUnderReplicated
    }
    nodes.push({
      id: brokerNodeId(key),
      type: PARTITION_GRAPH_NODE_TYPES.broker,
      position: zero(),
      data: data as unknown as Record<string, unknown>
    })
  }

  return { nodes, edges }
}

/** Node sizing hints for dagre layout. */
const NODE_SIZE: Record<string, { width: number; height: number }> = {
  [PARTITION_GRAPH_NODE_TYPES.topic]: { width: 170, height: 44 },
  [PARTITION_GRAPH_NODE_TYPES.partition]: { width: 130, height: 46 },
  [PARTITION_GRAPH_NODE_TYPES.group]: { width: 110, height: 34 },
  [PARTITION_GRAPH_NODE_TYPES.broker]: { width: 160, height: 44 }
}

/**
 * Run a left-to-right dagre layout over the given topology, returning new
 * node objects with computed positions. Does not mutate the input.
 */
export function layoutPartitionGraph(graph: PartitionGraph): PartitionGraph {
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: 'LR', nodesep: 28, ranksep: 90, marginx: 20, marginy: 20 })
  g.setDefaultEdgeLabel(() => ({}))

  for (const node of graph.nodes) {
    const size = NODE_SIZE[node.type] || { width: 140, height: 40 }
    g.setNode(node.id, { width: size.width, height: size.height })
  }
  for (const edge of graph.edges) {
    g.setEdge(edge.source, edge.target)
  }

  dagre.layout(g)

  const nodes = graph.nodes.map(node => {
    const pos = g.node(node.id)
    const size = NODE_SIZE[node.type] || { width: 140, height: 40 }
    return {
      ...node,
      position: {
        x: (pos?.x ?? 0) - size.width / 2,
        y: (pos?.y ?? 0) - size.height / 2
      }
    }
  })

  return { nodes, edges: graph.edges }
}

/** Convenience: build topology and apply dagre layout in one call. */
export function buildPartitionGraph(topic: KafkaTopic): PartitionGraph {
  return layoutPartitionGraph(buildPartitionGraphData(topic))
}
