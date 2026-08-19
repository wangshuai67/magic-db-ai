import { describe, expect, it } from 'vitest'
import { buildPartitionGraphData, brokerKey, PARTITION_GRAPH_NODE_TYPES } from '../modules/kafka/partitionGraph'
import type { KafkaTopic, KafkaClusterNode } from '../modules/kafka/api'

function makeNode(id: string, host: string, port: number): KafkaClusterNode {
  return { id, host, port }
}

const broker1 = makeNode('1', 'broker1', 9092)
const broker2 = makeNode('2', 'broker2', 9092)
const broker3 = makeNode('3', 'broker3', 9092)

/** topic with 2 partitions; partition 1 is under-replicated (broker3 is in replicas but not ISR) */
const sampleTopic: KafkaTopic = {
  name: 'test-topic',
  internal: false,
  partitionCount: 2,
  replicationFactor: 3,
  partitions: [
    {
      partition: 0,
      leader: broker1,
      replicas: [broker1, broker2, broker3],
      isr: [broker1, broker2, broker3],
      beginningOffset: 0,
      endOffset: 100
    },
    {
      partition: 1,
      leader: broker2,
      replicas: [broker2, broker1, broker3],
      isr: [broker2, broker1],  // broker3 is missing → under-replicated
      beginningOffset: 0,
      endOffset: 50
    }
  ]
}

describe('brokerKey', () => {
  it('returns host:port', () => {
    expect(brokerKey(broker1)).toBe('broker1:9092')
  })
  it('returns empty string for null', () => {
    expect(brokerKey(null)).toBe('')
  })
})

describe('buildPartitionGraphData — node topology', () => {
  const { nodes } = buildPartitionGraphData(sampleTopic)
  const nodeById = new Map(nodes.map(n => [n.id, n]))

  it('creates a topic node', () => {
    const n = nodeById.get('topic')
    expect(n).toBeTruthy()
    expect(n!.type).toBe(PARTITION_GRAPH_NODE_TYPES.topic)
    expect(n!.data.label).toBe('test-topic')
  })

  it('creates partition nodes for each partition', () => {
    expect(nodeById.get('p-0')).toBeTruthy()
    expect(nodeById.get('p-1')).toBeTruthy()
    expect(nodeById.get('p-0')!.type).toBe(PARTITION_GRAPH_NODE_TYPES.partition)
  })

  it('creates replicas and isr group nodes per partition', () => {
    expect(nodeById.get('p-0-replicas')?.type).toBe(PARTITION_GRAPH_NODE_TYPES.group)
    expect(nodeById.get('p-0-isr')?.type).toBe(PARTITION_GRAPH_NODE_TYPES.group)
    expect(nodeById.get('p-1-replicas')?.type).toBe(PARTITION_GRAPH_NODE_TYPES.group)
    expect(nodeById.get('p-1-isr')?.type).toBe(PARTITION_GRAPH_NODE_TYPES.group)
  })

  it('deduplicates broker nodes (3 unique brokers, not 6)', () => {
    const brokerNodes = nodes.filter(n => n.type === PARTITION_GRAPH_NODE_TYPES.broker)
    expect(brokerNodes.length).toBe(3)
  })

  it('marks broker1 as leader (leader of partition 0)', () => {
    const b1 = nodeById.get('b-broker1:9092')
    expect(b1).toBeTruthy()
    expect((b1!.data as any).isLeader).toBe(true)
  })

  it('marks broker2 as leader (leader of partition 1)', () => {
    const b2 = nodeById.get('b-broker2:9092')
    expect((b2!.data as any).isLeader).toBe(true)
  })

  it('marks broker3 as under-replicated (in replicas of p1 but not in isr of p1)', () => {
    const b3 = nodeById.get('b-broker3:9092')
    expect(b3).toBeTruthy()
    expect((b3!.data as any).isUnderReplicated).toBe(true)
  })

  it('broker1 and broker2 are NOT under-replicated (fully in ISR everywhere they appear)', () => {
    expect((nodeById.get('b-broker1:9092')!.data as any).isUnderReplicated).toBe(false)
    expect((nodeById.get('b-broker2:9092')!.data as any).isUnderReplicated).toBe(false)
  })
})

describe('buildPartitionGraphData — edges', () => {
  const { edges } = buildPartitionGraphData(sampleTopic)
  const edgeSet = new Set(edges.map(e => `${e.source}->${e.target}`))

  it('connects topic to each partition', () => {
    expect(edgeSet.has('topic->p-0')).toBe(true)
    expect(edgeSet.has('topic->p-1')).toBe(true)
  })

  it('connects partitions to their replica and isr groups', () => {
    expect(edgeSet.has('p-0->p-0-replicas')).toBe(true)
    expect(edgeSet.has('p-0->p-0-isr')).toBe(true)
  })

  it('connects replica group to each broker in the replicas list', () => {
    expect(edgeSet.has('p-0-replicas->b-broker1:9092')).toBe(true)
    expect(edgeSet.has('p-0-replicas->b-broker2:9092')).toBe(true)
    expect(edgeSet.has('p-0-replicas->b-broker3:9092')).toBe(true)
  })

  it('connects isr group to each broker in the isr list', () => {
    expect(edgeSet.has('p-1-isr->b-broker2:9092')).toBe(true)
    expect(edgeSet.has('p-1-isr->b-broker1:9092')).toBe(true)
    // broker3 is NOT in p-1 isr
    expect(edgeSet.has('p-1-isr->b-broker3:9092')).toBe(false)
  })
})

describe('buildPartitionGraphData — empty/null partitions', () => {
  it('handles topic with no partitions', () => {
    const topic: KafkaTopic = { name: 't', internal: false, partitionCount: 0, replicationFactor: 1 }
    const { nodes, edges } = buildPartitionGraphData(topic)
    expect(nodes.some(n => n.type === PARTITION_GRAPH_NODE_TYPES.topic)).toBe(true)
    expect(nodes.filter(n => n.type === PARTITION_GRAPH_NODE_TYPES.partition).length).toBe(0)
    expect(edges.length).toBe(0)
  })
})
