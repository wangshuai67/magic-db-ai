export const DATABASE_CAPABILITY_FEATURE_KEYS = [
  'tableDataEdit',
  'ddl',
  'explain',
  'routineExecution',
  'importData',
  'exportData',
  'systemSchemas',
  'crossDatabase',
  'transactions',
  'cancelQuery',
] as const

export type DatabaseCapabilityFeature = (typeof DATABASE_CAPABILITY_FEATURE_KEYS)[number]
export type DatabaseSchemaStrategy = 'CATALOG_ONLY' | 'CATALOG_THEN_SCHEMA' | 'SCHEMA_ONLY' | 'FLAT'
export type DatabaseDialectFamily = 'MYSQL' | 'POSTGRESQL' | 'ORACLE' | 'SQLSERVER' | 'SQLITE' | 'ANSI' | 'NOSQL' | 'GENERIC'
export type DatabaseIdentifierQuote = 'BACKTICK' | 'DOUBLE_QUOTE' | 'BRACKET' | 'NONE'
export type DatabaseIdentifierCase = 'PRESERVE' | 'LOWER' | 'UPPER'

export interface DatabaseCapabilitySupport {
  supported: boolean
  reason: string | null
}

export type DatabaseCapabilityFeatures = Record<DatabaseCapabilityFeature, DatabaseCapabilitySupport>

export interface DatabaseCapability {
  databaseType: string
  displayName: string
  knownType: boolean
  schemaStrategy: DatabaseSchemaStrategy
  dialectFamily: DatabaseDialectFamily
  identifierQuote: DatabaseIdentifierQuote
  unquotedIdentifierCase: DatabaseIdentifierCase
  features: DatabaseCapabilityFeatures
}
