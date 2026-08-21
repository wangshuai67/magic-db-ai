import request from '../utils/request'
import type { DataSource } from './datasource'

export function rabbitMqTestConnection(data: Partial<DataSource>) {
  return request.post<boolean>('/rabbitmq/test-connection', data)
}

export function rocketMqTestConnection(data: Partial<DataSource>) {
  return request.post<boolean>('/rocketmq/test-connection', data)
}

export function pulsarTestConnection(data: Partial<DataSource>) {
  return request.post<boolean>('/pulsar/test-connection', data)
}
