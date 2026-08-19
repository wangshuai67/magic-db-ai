import { describe, expect, it } from 'vitest'
import { localeMessages } from '../i18n'

function readPath(root: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => {
    if (!value || typeof value !== 'object') return undefined
    return (value as Record<string, unknown>)[key]
  }, root)
}

const kafkaKeys = [
  'kafka.view.table',
  'kafka.view.topology',
  'kafka.messages.fromTime',
  'kafka.messages.toTime',
  'kafka.messages.size',
  'kafka.messages.detailTitle',
  'kafka.debug.title',
  'kafka.debug.producer',
  'kafka.debug.consumer',
  'kafka.debug.timestampRequired',
  'kafka.consumerDetail',
  'kafka.resetOffset',
  'kafka.updateOffsetTitle',
  'kafka.createTopicTitle',
  'kafka.brokerCountFailed',
  'kafka.tree.createTopic',
  'kafka.tree.refreshTopics',
  'kafka.tree.topicsRefreshed'
]

const connectionKeys = [
  'connections.kafkaBootstrapPlaceholder',
  'connections.kafkaClusterHint'
]

describe('Kafka i18n dictionaries', () => {
  it.each(['zh-CN', 'en-US'] as const)('%s contains every Kafka feature key', locale => {
    const messages = localeMessages[locale] as unknown as Record<string, unknown>
    for (const key of [...kafkaKeys, ...connectionKeys]) {
      const value = readPath(messages, key)
      expect(value, `${locale}:${key}`).toBeTypeOf('string')
      expect(String(value).trim(), `${locale}:${key}`).not.toBe('')
    }
  })

  it('keeps language-specific user-facing text', () => {
    const zh = localeMessages['zh-CN'] as unknown as Record<string, unknown>
    const en = localeMessages['en-US'] as unknown as Record<string, unknown>
    expect(readPath(zh, 'kafka.createTopicTitle')).not.toBe(readPath(en, 'kafka.createTopicTitle'))
    expect(readPath(zh, 'connections.kafkaClusterHint')).not.toBe(readPath(en, 'connections.kafkaClusterHint'))
  })
})
