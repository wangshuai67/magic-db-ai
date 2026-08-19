import request from '../../utils/request'
import type { DataSource } from '../../api/datasource'

export interface KafkaClusterNode {
  id: string
  host: string
  port: number
  rack?: string
  controller?: boolean
}

export interface KafkaPartition {
  partition: number
  leader?: KafkaClusterNode
  replicas: KafkaClusterNode[]
  isr: KafkaClusterNode[]
  beginningOffset?: number
  endOffset?: number
}

export interface KafkaTopic {
  name: string
  internal: boolean
  partitionCount: number
  replicationFactor: number
  partitions?: KafkaPartition[]
}

export interface KafkaMessage {
  topic: string
  partition: number
  offset: number
  timestamp: number
  timestampType: string
  key?: string
  value?: string
  serializedKeySize?: number
  serializedValueSize?: number
  headers?: Record<string, string>
}

export interface KafkaConsumerGroup {
  groupId: string
  state: string
  coordinator: string
  memberCount: number
  simpleConsumerGroup: boolean
  partitionAssignor?: string
  members?: KafkaConsumerMember[]
}

export interface KafkaConsumerMemberAssignment {
  topic: string
  partition: number
}

export interface KafkaConsumerMember {
  memberId: string
  groupInstanceId?: string
  clientId: string
  host: string
  assignments: KafkaConsumerMemberAssignment[]
}

export interface KafkaConsumerGroupOffset {
  groupId: string
  topic: string
  partition: number
  committedOffset: number
  logEndOffset: number
  lag: number
  metadata?: string
}

export function kafkaTestConnection(data: Partial<DataSource>) {
  return request.post<boolean>('/kafka/test-connection', data)
}

export function kafkaCluster(dataSourceId: number) {
  return request.post<KafkaClusterNode[]>('/kafka/cluster', { dataSourceId })
}

export function kafkaTopics(dataSourceId: number, includeInternal = false) {
  return request.post<KafkaTopic[]>('/kafka/topics', { dataSourceId, includeInternal })
}

export function kafkaTopicDetail(dataSourceId: number, topicName: string) {
  return request.post<KafkaTopic>('/kafka/topic-detail', { dataSourceId, topicName })
}

export function kafkaCreateTopic(params: {
  dataSourceId: number
  topicName: string
  partitions?: number
  replicationFactor?: number
}) {
  return request.post('/kafka/create-topic', params)
}

export function kafkaDeleteTopic(dataSourceId: number, topicName: string) {
  return request.post('/kafka/delete-topic', { dataSourceId, topicName })
}

export function kafkaIncreasePartitions(params: {
  dataSourceId: number
  topicName: string
  partitions: number
}) {
  return request.post('/kafka/increase-partitions', params)
}

export function kafkaMessages(params: {
  dataSourceId: number
  topicName: string
  partition?: number
  offset?: number
  timestamp?: number
  endTimestamp?: number
  limit?: number
}) {
  return request.post<KafkaMessage[]>('/kafka/messages', params)
}

export function kafkaSendMessage(params: {
  dataSourceId: number
  topicName: string
  partition?: number
  key?: string
  value: string
}) {
  return request.post('/kafka/send-message', params)
}

export function kafkaConsumerGroups(dataSourceId: number) {
  return request.post<KafkaConsumerGroup[]>('/kafka/consumer-groups', { dataSourceId })
}

export function kafkaConsumerGroupOffsets(dataSourceId: number, groupId: string) {
  return request.post<KafkaConsumerGroupOffset[]>('/kafka/consumer-group-offsets', { dataSourceId, groupId })
}

export function kafkaUpdateOffset(params: {
  dataSourceId: number
  groupId: string
  topicName: string
  partition: number
  offset: number
}) {
  return request.post('/kafka/update-offset', params)
}
