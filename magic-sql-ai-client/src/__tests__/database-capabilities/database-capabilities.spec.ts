import { describe, expect, it } from 'vitest'
import { DATABASE_CAPABILITY_FEATURE_KEYS } from '../../types/databaseCapability'
import {
  createDatabaseCapabilityIndex,
  createUnknownDatabaseCapability,
  databaseCapabilityReason,
  normalizeDatabaseCapability,
  resolveDatabaseCapability,
  supportsDatabaseCapability,
} from '../../utils/databaseCapabilities'

const mysqlFixture = {
  databaseType: 'MYSQL',
  displayName: 'MySQL',
  knownType: true,
  schemaStrategy: 'CATALOG_ONLY',
  dialectFamily: 'MYSQL',
  identifierQuote: 'BACKTICK',
  unquotedIdentifierCase: 'PRESERVE',
  features: Object.fromEntries(
    DATABASE_CAPABILITY_FEATURE_KEYS.map((key) => [key, { supported: true, reason: null }]),
  ),
}

describe('databaseCapabilities', () => {
  it('indexes backend manifests by enum name and display name without defining a second database enum', () => {
    const index = createDatabaseCapabilityIndex([mysqlFixture])

    expect(resolveDatabaseCapability('mysql', index)).toMatchObject({
      databaseType: 'MYSQL',
      displayName: 'MySQL',
      knownType: true,
      schemaStrategy: 'CATALOG_ONLY',
      dialectFamily: 'MYSQL',
    })
    expect(resolveDatabaseCapability('MySQL', index).identifierQuote).toBe('BACKTICK')
    expect(index.size).toBe(1)
  })

  it('fails closed for unknown database types with all ten features disabled', () => {
    const capability = resolveDatabaseCapability('FutureDB', new Map())

    expect(capability).toMatchObject({
      databaseType: 'FUTUREDB',
      displayName: 'FutureDB',
      knownType: false,
      schemaStrategy: 'FLAT',
      dialectFamily: 'GENERIC',
      identifierQuote: 'NONE',
    })
    expect(DATABASE_CAPABILITY_FEATURE_KEYS).toHaveLength(10)
    for (const feature of DATABASE_CAPABILITY_FEATURE_KEYS) {
      expect(supportsDatabaseCapability(capability, feature)).toBe(false)
      expect(databaseCapabilityReason(capability, feature)).toContain('FutureDB')
    }
  })

  it('does not trust feature flags from a payload marked as an unknown type', () => {
    const capability = normalizeDatabaseCapability({
      ...mysqlFixture,
      databaseType: 'FUTURE_DB',
      displayName: 'Future DB',
      knownType: false,
    })

    expect(capability.knownType).toBe(false)
    expect(capability.features.tableDataEdit.supported).toBe(false)
    expect(capability.features.ddl.supported).toBe(false)
  })

  it('defaults missing or malformed known-type fields and features to disabled values', () => {
    const capability = normalizeDatabaseCapability({
      ...mysqlFixture,
      schemaStrategy: 'NEW_STRATEGY',
      dialectFamily: 'NEW_DIALECT',
      identifierQuote: 'CURLY_BRACES',
      unquotedIdentifierCase: 'RANDOM',
      features: {
        tableDataEdit: { supported: true, reason: 'ignored for supported feature' },
        ddl: { supported: false },
      },
    })

    expect(capability.schemaStrategy).toBe('FLAT')
    expect(capability.dialectFamily).toBe('GENERIC')
    expect(capability.identifierQuote).toBe('NONE')
    expect(capability.unquotedIdentifierCase).toBe('PRESERVE')
    expect(capability.features.tableDataEdit).toEqual({ supported: true, reason: null })
    expect(capability.features.ddl.supported).toBe(false)
    expect(capability.features.ddl.reason).toContain('MySQL')
    expect(capability.features.cancelQuery.supported).toBe(false)
  })

  it('ignores malformed list entries instead of opening capabilities', () => {
    const index = createDatabaseCapabilityIndex([null, 'MYSQL', {}, createUnknownDatabaseCapability('UnknownDB')])

    expect(index.size).toBe(0)
    expect(resolveDatabaseCapability(null, index).databaseType).toBe('UNKNOWN')
  })
})
