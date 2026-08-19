import { describe, expect, it } from 'vitest'
import { resolveDatabasePresentation } from '../catalog/databasePresentation'
import { getDbObjectCapabilities } from '../utils/dbObjectCapabilities'
import {
  getSchemaStrategy,
  needsDatabaseSelector,
  needsSchemaSelector,
} from '../utils/dbSchemaStrategy'
import { getStandardDbType, isDbType } from '../utils/dbTypeNormalizer'
import { parseJdbcUrl } from '../utils/jdbcUrlParser'

const GRAPH_DATABASES = [
  {
    enumName: 'NEO4J',
    displayName: 'Neo4j',
    iconKey: 'neo4j',
    aliases: ['NEO4J', 'Neo4j', 'neo4j-jdbc'],
    url: 'jdbc:neo4j://host:7687/neo4j',
    parsed: {
      dbType: 'Neo4j',
      host: 'host',
      port: 7687,
      databaseName: 'neo4j',
    },
  },
  {
    enumName: 'ORIENTDB',
    displayName: 'OrientDB',
    iconKey: 'orientdb',
    aliases: ['ORIENTDB', 'OrientDB', 'orient', 'orientdb-jdbc'],
    url: 'jdbc:orient:remote:host:2424/demodb',
    parsed: {
      dbType: 'OrientDB',
      host: 'host',
      port: 2424,
      databaseName: 'demodb',
    },
  },
] as const

describe('graph database frontend infrastructure', () => {
  it.each(GRAPH_DATABASES)(
    'uses the shared presentation and stable DbIcon iconKey for $enumName',
    ({ enumName, displayName, iconKey }) => {
      expect(resolveDatabasePresentation(enumName)).toMatchObject({
        dbType: enumName,
        iconKey,
      })
      expect(resolveDatabasePresentation(displayName).iconKey).toBe(iconKey)
    },
  )

  it.each(GRAPH_DATABASES)(
    'normalizes enum, display and driver aliases for $enumName',
    ({ enumName, aliases }) => {
      for (const alias of aliases) {
        expect(getStandardDbType(alias), alias).toBe(enumName)
        expect(isDbType(alias, enumName), alias).toBe(true)
      }
    },
  )

  it.each(GRAPH_DATABASES)(
    'parses the URL emitted by the connection builder for $enumName',
    ({ url, parsed }) => {
      expect(parseJdbcUrl(url)).toEqual(parsed)
    },
  )

  it.each(GRAPH_DATABASES)(
    'keeps backend catalog hierarchy but exposes no SQL object or DDL capability for $enumName',
    ({ enumName, displayName }) => {
      for (const dbType of [enumName, displayName]) {
        expect(getSchemaStrategy(dbType)).toBe('CATALOG_ONLY')
        expect(needsDatabaseSelector(dbType)).toBe(true)
        expect(needsSchemaSelector(dbType)).toBe(false)

        const capabilities = getDbObjectCapabilities(dbType)
        expect(Object.values(capabilities.folders).every(supported => !supported)).toBe(true)
        for (const actions of Object.values(capabilities.actions)) {
          expect(Object.values(actions).some(supported => supported === true)).toBe(false)
        }
      }
    },
  )
})
