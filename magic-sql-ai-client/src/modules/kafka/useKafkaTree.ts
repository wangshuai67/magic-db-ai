import { ElMessage } from 'element-plus'
import type { NavNode } from '../../views/WorkbenchView.vue'
import { kafkaCluster, kafkaConsumerGroups, kafkaTopics } from './api'

function normalizeDbType(dbType?: string): string {
  return String(dbType || '').trim().toUpperCase().replace(/[\s_-]+/g, '')
}

export function isKafkaDbType(dbType?: string): boolean {
  return normalizeDbType(dbType) === 'KAFKA'
}

export function isKafkaTreeNode(data: NavNode): boolean {
  return isKafkaDbType(data.dbType)
}

export async function loadKafkaConnectionNode(data: NavNode, resolve: (data: NavNode[]) => void) {
  try {
    await kafkaCluster(data.connId)
    resolve([
      kafkaFolder(data, 'cluster', 'Cluster'),
      kafkaFolder(data, 'topics', 'Topics'),
      kafkaFolder(data, 'consumerGroups', 'Consumer Groups')
    ])
    return true
  } catch (e: any) {
    ElMessage.error(`Kafka load failed: ${e?.message || 'unknown error'}`)
    resolve([])
    return false
  }
}

export async function loadKafkaChildNode(data: NavNode, resolve: (data: NavNode[]) => void) {
  const kind = String((data as any).kafkaKind || '')
  if (kind === 'cluster') {
    try {
      const nodes = await kafkaCluster(data.connId)
      resolve(nodes.map(node => ({
        id: `kafka-node-${data.connId}-${node.id}`,
        name: `${node.host}:${node.port}${node.controller ? ' (controller)' : ''}`,
        nodeKind: 'dbObject' as const,
        objectKind: 'kafkaCluster' as any,
        connId: data.connId,
        dbType: data.dbType,
        isLeaf: true
      })))
    } catch {
      resolve([])
    }
    return
  }

  if (kind === 'topics') {
    try {
      const topics = await kafkaTopics(data.connId, false)
      resolve(topics.map(topic => ({
        id: `kafka-topic-${data.connId}-${topic.name}`,
        name: topic.name,
        nodeKind: 'dbObject' as const,
        objectKind: 'kafkaTopic' as any,
        connId: data.connId,
        dbType: data.dbType,
        tableKey: topic.name,
        isLeaf: true
      })))
    } catch {
      resolve([])
    }
    return
  }

  if (kind === 'consumerGroups') {
    try {
      const groups = await kafkaConsumerGroups(data.connId)
      resolve(groups.map(group => ({
        id: `kafka-group-${data.connId}-${group.groupId}`,
        name: group.groupId,
        nodeKind: 'dbObject' as const,
        objectKind: 'kafkaConsumerGroup' as any,
        connId: data.connId,
        dbType: data.dbType,
        tableKey: group.groupId,
        isLeaf: true
      })))
    } catch {
      resolve([])
    }
    return
  }

  resolve([])
}

function kafkaFolder(data: NavNode, kind: 'cluster' | 'topics' | 'consumerGroups', name: string): NavNode {
  return {
    id: `kafka-${kind}-${data.connId}`,
    name,
    nodeKind: 'folder',
    folderKind: 'kafka' as any,
    connId: data.connId,
    dbType: data.dbType,
    isLeaf: false,
    kafkaKind: kind
  } as NavNode
}
