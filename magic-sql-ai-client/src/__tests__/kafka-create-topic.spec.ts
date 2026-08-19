import { describe, it, expect } from 'vitest'
import { TOPIC_NAME_RE, validateTopicName, validateReplicationFactor } from '../components/workbench/KafkaCreateTopicDialog.vue'

describe('TOPIC_NAME_RE', () => {
  it('allows letters, digits, dots, underscores, hyphens', () => {
    expect(TOPIC_NAME_RE.test('my-topic')).toBe(true)
    expect(TOPIC_NAME_RE.test('events_v2')).toBe(true)
    expect(TOPIC_NAME_RE.test('orders.created')).toBe(true)
    expect(TOPIC_NAME_RE.test('TOPIC123')).toBe(true)
    expect(TOPIC_NAME_RE.test('a')).toBe(true)
  })

  it('rejects spaces, slashes, @', () => {
    expect(TOPIC_NAME_RE.test('topic name')).toBe(false)
    expect(TOPIC_NAME_RE.test('my/topic')).toBe(false)
    expect(TOPIC_NAME_RE.test('topic@domain')).toBe(false)
  })
})

describe('validateTopicName', () => {
  it('accepts valid names', () => {
    expect(validateTopicName('my-topic')).toBe(true)
    expect(validateTopicName('events_v2')).toBe(true)
    expect(validateTopicName('orders.created')).toBe(true)
    expect(validateTopicName('TOPIC123')).toBe(true)
  })

  it('rejects empty string', () => {
    expect(validateTopicName('')).toBe(false)
  })

  it('rejects names with illegal characters', () => {
    expect(validateTopicName('topic name')).toBe(false)
    expect(validateTopicName('topic@domain')).toBe(false)
    expect(validateTopicName('my/topic')).toBe(false)
    expect(validateTopicName('topic!')).toBe(false)
  })
})

describe('validateReplicationFactor', () => {
  it('allows factor <= broker count', () => {
    expect(validateReplicationFactor(1, 3)).toBe(true)
    expect(validateReplicationFactor(3, 3)).toBe(true)
  })

  it('rejects factor > broker count when broker count is known (> 0)', () => {
    expect(validateReplicationFactor(4, 3)).toBe(false)
    expect(validateReplicationFactor(2, 1)).toBe(false)
  })

  it('blocks creation when broker count is unknown or empty', () => {
    expect(validateReplicationFactor(1, 0)).toBe(false)
    expect(validateReplicationFactor(10, 0)).toBe(false)
  })

  it('rejects invalid broker and replication counts', () => {
    expect(validateReplicationFactor(1, -1)).toBe(false)
    expect(validateReplicationFactor(0, 3)).toBe(false)
  })
})
