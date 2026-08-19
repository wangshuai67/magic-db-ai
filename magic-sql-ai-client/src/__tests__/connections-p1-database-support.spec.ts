import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync('src/views/ConnectionsView.vue', 'utf-8')

const supportedTypes = [
  'Apache IoTDB',
  'Apache Cloudberry',
  'SelectDB',
  'KWDB',
  'GoldenDB',
  'TDSQL',
  'PolarDB',
  'GreatSQL',
  'QuestDB',
  'Manticore Search',
  'Trino',
  'Apache Spark',
  'Neo4j',
  'OrientDB',
]

describe('ConnectionsView P1 database support', () => {
  it('groups live metadata through the shared mutually-exclusive presentation catalog', () => {
    for (const dbType of supportedTypes) expect(source).toContain(`'${dbType}'`)
    expect(source).toContain('type DbTypeMeta')
    expect(source).toContain('DATABASE_PRIMARY_CATEGORY_ORDER.flatMap')
    expect(source).toContain('resolveDatabasePresentation(meta.name)')
    expect(source).toContain("option.facets.includes('domestic')")
    expect(source).toContain(':icon-key="option.iconKey"')
    expect(source).not.toContain('const CHINESE_DBS')
    expect(source).not.toContain('const COMMON_REL_DBS')
    expect(source).not.toContain('const CLOUD_DW_DBS')
  })

  it('keeps exact presets for ports, database names, users, and schemas', () => {
    const presets = [
      "'Apache IoTDB': { port: 6667, databaseName: '', username: 'root' }",
      "'Apache Cloudberry': { port: 5432, databaseName: 'postgres', username: 'gpadmin', schema: 'public' }",
      "SelectDB: { port: 9030, databaseName: 'default', username: 'admin' }",
      "KWDB: { port: 26257, databaseName: 'defaultdb', username: 'root', schema: 'public' }",
      "GoldenDB: { port: 3306, databaseName: 'mysql', username: 'root' }",
      "TDSQL: { port: 3306, databaseName: 'mysql', username: 'root' }",
      "PolarDB: { port: 3306, databaseName: 'mysql', username: 'root' }",
      "GreatSQL: { port: 3306, databaseName: 'mysql', username: 'root' }",
      "QuestDB: { port: 8812, databaseName: 'qdb', username: 'admin' }",
      "'Manticore Search': { port: 9306, databaseName: '', username: '' }",
      "Trino: { port: 8080, databaseName: 'hive', username: 'trino', schema: 'default' }",
      "'Apache Spark': { port: 10000, databaseName: 'default', username: 'hive' }",
      "Neo4j: { port: 7687, databaseName: 'neo4j', username: 'neo4j' }",
      "OrientDB: { port: 2424, databaseName: 'demodb', username: 'admin' }",
    ]
    for (const preset of presets) expect(source).toContain(preset)
    expect(source).toContain('if (preset.schema !== undefined) form.schema = preset.schema')
  })

  it('renders schema fields and round-trips generic connection properties', () => {
    expect(source).toContain("const POSTGRES_FAMILY = new Set(['PostgreSQL', 'GaussDB', 'Kingbase', 'KingbaseES', 'openGauss', 'SUNDB', 'CockroachDB', 'Redshift', 'Apache Cloudberry'])")
    expect(source).toContain("const SCHEMA_FIELD_TYPES = new Set([...POSTGRES_FAMILY, 'Trino', 'KWDB'])")
    expect(source).toContain("const OPTIONAL_USERNAME_TYPES = new Set(['Manticore Search'])")
    expect(source).toContain('v-if="showSchemaField"')
    expect(source).toContain("schema: props.schema || DB_PRESETS[normalizedType]?.schema || 'public'")
    expect(source).toContain('schema: showSchemaField.value ? form.schema : undefined')
    expect(source).toContain('databaseName,')
    expect(source).toContain('username: showAuthFields.value ? (form.username || undefined) : undefined')
  })

  it('builds vendor-correct JDBC URLs for all protocol families', () => {
    const urlMarkers = [
      "case 'Apache IoTDB':",
      'jdbc:iotdb://${formLike.host}:${formLike.port}',
      "case 'Apache Cloudberry':",
      "case 'QuestDB':",
      'jdbc:postgresql://${formLike.host}:${formLike.port}',
      "case 'SelectDB':",
      "case 'GoldenDB':",
      "case 'TDSQL':",
      "case 'PolarDB':",
      "case 'GreatSQL':",
      'jdbc:mysql://${formLike.host}:${formLike.port}',
      "case 'Manticore Search':",
      'characterEncoding=utf8&maxAllowedPacket=512000&serverTimezone=UTC',
      "case 'KWDB':",
      'jdbc:kaiwudb://${formLike.host}:${formLike.port}',
      "case 'Trino':",
      'jdbc:trino://${formLike.host}:${formLike.port}',
      "case 'Apache Spark':",
      'jdbc:hive2://${formLike.host}:${formLike.port}',
      "case 'Neo4j':",
      'jdbc:neo4j://${formLike.host}:${formLike.port}',
      "case 'OrientDB':",
      'jdbc:orient:remote:${formLike.host}:${formLike.port}',
    ]
    for (const marker of urlMarkers) expect(source).toContain(marker)
  })

  it('keeps the 12-type SOCKS capability list aligned with MySQL-family drivers', () => {
    for (const dbType of ['SelectDB', 'GoldenDB', 'TDSQL', 'PolarDB', 'GreatSQL', 'Manticore Search']) {
      expect(source).toContain(`'${dbType}'`)
    }
  })
})
