import { describe, it, expect } from 'vitest'
import { layoutBrokerGraph, lagBarInfo } from '../modules/kafka/brokerGraph'
import type { KafkaClusterNode } from '../modules/kafka/api'

function makeNodes(count: number): KafkaClusterNode[] {
  return Array.from({ length: count }, (_, i) => ({
    id: String(i),
    host: `broker-${i}`,
    port: 9092 + i,
    controller: i === 0
  }))
}

describe('layoutBrokerGraph', () => {
  it('uses ring layout for ≤12 nodes', () => {
    const result = layoutBrokerGraph(makeNodes(5))
    expect(result.layout).toBe('ring')
    expect(result.nodes).toHaveLength(5)
  })

  it('uses dagre layout for >12 nodes', () => {
    const result = layoutBrokerGraph(makeNodes(13))
    expect(result.layout).toBe('dagre')
    expect(result.nodes).toHaveLength(13)
  })

  it('generates all-pairs edges (C(n,2))', () => {
    const result = layoutBrokerGraph(makeNodes(3))
    // C(3,2) = 3
    expect(result.edges).toHaveLength(3)
    const ids = result.edges.map(e => e.id)
    expect(ids).toContain('e-0-1')
    expect(ids).toContain('e-0-2')
    expect(ids).toContain('e-1-2')
  })

  it('generates zero edges for single node', () => {
    const result = layoutBrokerGraph(makeNodes(1))
    expect(result.edges).toHaveLength(0)
    expect(result.nodes).toHaveLength(1)
  })

  it('marks controller node in layout', () => {
    const result = layoutBrokerGraph(makeNodes(4))
    const controller = result.nodes.find(n => n.controller)
    expect(controller).toBeDefined()
    expect(controller?.id).toBe('0')
  })

  it('assigns distinct positions in ring layout', () => {
    const result = layoutBrokerGraph(makeNodes(4))
    const positions = result.nodes.map(n => `${Math.round(n.x)},${Math.round(n.y)}`)
    const unique = new Set(positions)
    expect(unique.size).toBe(4)
  })

  it('returns empty result for empty brokers array', () => {
    const result = layoutBrokerGraph([])
    expect(result.nodes).toHaveLength(0)
    expect(result.edges).toHaveLength(0)
    expect(result.layout).toBe('ring')
  })

  it('ring layout produces finite numeric coordinates', () => {
    const result = layoutBrokerGraph(makeNodes(6))
    for (const node of result.nodes) {
      expect(Number.isFinite(node.x)).toBe(true)
      expect(Number.isFinite(node.y)).toBe(true)
    }
  })
})

describe('lagBarInfo', () => {
  it('returns 0% for zero lag', () => {
    expect(lagBarInfo(0, 1000).percent).toBe(0)
    expect(lagBarInfo(0, 1000).danger).toBe(false)
  })

  it('returns 50% at the danger threshold', () => {
    const r = lagBarInfo(500, 1000)
    expect(r.percent).toBe(50)
    expect(r.danger).toBe(true)
  })

  it('caps at 100% even when lag exceeds logEndOffset', () => {
    expect(lagBarInfo(9999, 100).percent).toBe(100)
    expect(lagBarInfo(9999, 100).danger).toBe(true)
  })

  it('handles zero logEndOffset gracefully', () => {
    expect(lagBarInfo(5, 0).percent).toBe(0)
    expect(lagBarInfo(5, 0).danger).toBe(false)
  })

  it('marks danger only when the exact lag ratio is >= 50%', () => {
    expect(lagBarInfo(499, 1000).danger).toBe(false)
    expect(lagBarInfo(500, 1000).danger).toBe(true)
    expect(lagBarInfo(501, 1000).danger).toBe(true)
  })

  it('small lag against large end offset gives small percent', () => {
    const r = lagBarInfo(10, 10000)
    expect(r.percent).toBeLessThan(1)
    expect(r.danger).toBe(false)
  })
})
