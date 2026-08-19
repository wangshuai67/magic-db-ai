import { describe, expect, it } from 'vitest'
import { buildKafkaMessagesParams } from '../modules/kafka/KafkaTopicTab.vue'

describe('buildKafkaMessagesParams — time range assembly', () => {
  const base = { dataSourceId: 1, topicName: 'events', limit: 100 }

  it('both range bounds map to timestamp and endTimestamp', () => {
    const params = buildKafkaMessagesParams({
      ...base,
      timeRange: ['1700000000000', '1700086400000']
    })
    expect(params.timestamp).toBe(1700000000000)
    expect(params.endTimestamp).toBe(1700086400000)
  })

  it('null timeRange → both fields are undefined', () => {
    const params = buildKafkaMessagesParams({ ...base, timeRange: null })
    expect(params.timestamp).toBeUndefined()
    expect(params.endTimestamp).toBeUndefined()
  })

  it('no timeRange at all → both fields are undefined', () => {
    const params = buildKafkaMessagesParams({ ...base })
    expect(params.timestamp).toBeUndefined()
    expect(params.endTimestamp).toBeUndefined()
  })

  it('passes partition and offset through unchanged', () => {
    const params = buildKafkaMessagesParams({ ...base, partition: 3, offset: 200 })
    expect(params.partition).toBe(3)
    expect(params.offset).toBe(200)
  })

  it('empty start string → timestamp is undefined', () => {
    const params = buildKafkaMessagesParams({
      ...base,
      timeRange: ['' as string, '1700086400000']
    })
    expect(params.timestamp).toBeUndefined()
  })

  it('numeric string values are converted to numbers', () => {
    const params = buildKafkaMessagesParams({
      ...base,
      timeRange: ['1700000000000', '1700086400000']
    })
    expect(typeof params.timestamp).toBe('number')
    expect(typeof params.endTimestamp).toBe('number')
  })
})
