import { describe, expect, it } from 'vitest'
import { isMongoDbType, isNoSqlDbType } from '../composables/useWorkbenchNoSqlTree'
import { isRelationalToolUnsupportedDbType } from '../utils/dbTypeGuards'
import { isEditableSelect } from '../utils/workbench/editableSelect'

describe('database type routing', () => {
  it('routes canonical and historical MongoDB aliases to the native tree/API', () => {
    for (const dbType of ['MONGODB', 'MongoDB', 'MONGODB_NATIVE', 'mongodb-native', 'MongoDB Native']) {
      expect(isMongoDbType(dbType), dbType).toBe(true)
      expect(isNoSqlDbType(dbType), dbType).toBe(true)
    }
  })

  it.each(['ZOOKEEPER', 'RABBITMQ', 'ROCKETMQ', 'PULSAR'])(
    'keeps %s out of relational-only tools',
    (dbType) => {
      expect(isRelationalToolUnsupportedDbType(dbType)).toBe(true)
    },
  )

  it('keeps every MongoDB alias out of relational SQL editing checks', () => {
    expect(isEditableSelect('SELECT id, name FROM users', 'MONGODB')).toBe(false)
    expect(isEditableSelect('SELECT id, name FROM users', 'MONGODB_NATIVE')).toBe(false)
  })
})
