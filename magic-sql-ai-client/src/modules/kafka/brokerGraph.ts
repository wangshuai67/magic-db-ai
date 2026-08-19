import dagre from 'dagre'
import type { KafkaClusterNode } from './api'

export interface KafkaBrokerLayoutNode extends KafkaClusterNode {
  x: number
  y: number
}

export interface BrokerLayoutEdge {
  id: string
  source: string
  target: string
}

export interface BrokerLayoutResult {
  nodes: KafkaBrokerLayoutNode[]
  edges: BrokerLayoutEdge[]
  layout: 'ring' | 'dagre'
}

const NODE_W = 160
const NODE_H = 56
const RING_THRESHOLD = 12

/** Compute positions with a ring layout. */
function ringLayout(brokers: KafkaClusterNode[]): KafkaBrokerLayoutNode[] {
  const n = brokers.length
  const cx = 300
  const cy = 250
  const r = Math.max(160, (n * 70) / (2 * Math.PI))
  return brokers.map((b, i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n
    return {
      ...b,
      x: cx + r * Math.cos(angle) - NODE_W / 2,
      y: cy + r * Math.sin(angle) - NODE_H / 2,
    }
  })
}

/** Compute positions with dagre (left-to-right chain). */
function dagreLayout(brokers: KafkaClusterNode[]): KafkaBrokerLayoutNode[] {
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: 'LR', nodesep: 60, ranksep: 100, marginx: 40, marginy: 40 })
  g.setDefaultNodeLabel(() => ({}))
  g.setDefaultEdgeLabel(() => ({}))

  for (const b of brokers) {
    g.setNode(b.id, { width: NODE_W, height: NODE_H })
  }
  // Add chain edges so dagre spreads nodes horizontally
  for (let i = 0; i < brokers.length - 1; i++) {
    g.setEdge(brokers[i].id, brokers[i + 1].id)
  }
  dagre.layout(g)

  return brokers.map(b => {
    const pos = g.node(b.id)
    return {
      ...b,
      x: pos ? pos.x - NODE_W / 2 : 0,
      y: pos ? pos.y - NODE_H / 2 : 0,
    }
  })
}

/** Build all-pairs edges (C(n,2) edges). */
function allPairsEdges(brokers: KafkaClusterNode[]): BrokerLayoutEdge[] {
  const edges: BrokerLayoutEdge[] = []
  for (let i = 0; i < brokers.length; i++) {
    for (let j = i + 1; j < brokers.length; j++) {
      edges.push({ id: `e-${brokers[i].id}-${brokers[j].id}`, source: brokers[i].id, target: brokers[j].id })
    }
  }
  return edges
}

/**
 * Compute node positions and all-pairs edges for a broker topology graph.
 * Uses ring layout for ≤12 nodes, dagre for larger clusters.
 */
export function layoutBrokerGraph(brokers: KafkaClusterNode[]): BrokerLayoutResult {
  if (!brokers.length) return { nodes: [], edges: [], layout: 'ring' }
  const useRing = brokers.length <= RING_THRESHOLD
  const nodes = useRing ? ringLayout(brokers) : dagreLayout(brokers)
  const edges = allPairsEdges(brokers)
  return { nodes, edges, layout: useRing ? 'ring' : 'dagre' }
}

/**
 * Compute lag bar visualisation data for a single partition row.
 * @param lag       Unconsumed messages count
 * @param logEndOffset  Latest offset from broker
 * @returns percent [0-100] and whether it exceeds the 50% danger threshold
 */
export function lagBarInfo(lag: number, logEndOffset: number): { percent: number; danger: boolean } {
  if (!Number.isFinite(lag) || !Number.isFinite(logEndOffset) || logEndOffset <= 0) {
    return { percent: 0, danger: false }
  }
  const ratio = Math.max(0, lag) / logEndOffset
  const percent = Math.min(100, ratio * 100)
  return { percent, danger: ratio >= 0.5 }
}
