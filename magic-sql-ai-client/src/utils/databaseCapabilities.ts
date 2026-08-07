import {
  DATABASE_CAPABILITY_FEATURE_KEYS,
  type DatabaseCapability,
  type DatabaseCapabilityFeature,
  type DatabaseCapabilityFeatures,
  type DatabaseCapabilitySupport,
  type DatabaseDialectFamily,
  type DatabaseIdentifierCase,
  type DatabaseIdentifierQuote,
  type DatabaseSchemaStrategy,
} from '../types/databaseCapability'

const SCHEMA_STRATEGIES: readonly DatabaseSchemaStrategy[] = ['CATALOG_ONLY', 'CATALOG_THEN_SCHEMA', 'SCHEMA_ONLY', 'FLAT']
const DIALECT_FAMILIES: readonly DatabaseDialectFamily[] = ['MYSQL', 'POSTGRESQL', 'ORACLE', 'SQLSERVER', 'SQLITE', 'ANSI', 'NOSQL', 'GENERIC']
const IDENTIFIER_QUOTES: readonly DatabaseIdentifierQuote[] = ['BACKTICK', 'DOUBLE_QUOTE', 'BRACKET', 'NONE']
const IDENTIFIER_CASES: readonly DatabaseIdentifierCase[] = ['PRESERVE', 'LOWER', 'UPPER']

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonBlankString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && allowed.includes(value as T) ? value as T : fallback
}

function databaseTypeKey(value: unknown): string {
  return nonBlankString(value)?.toUpperCase() ?? ''
}

function unsupported(reason: string): DatabaseCapabilitySupport {
  return { supported: false, reason }
}

function unknownFeatures(reason: string): DatabaseCapabilityFeatures {
  return Object.fromEntries(
    DATABASE_CAPABILITY_FEATURE_KEYS.map((key) => [key, unsupported(reason)]),
  ) as DatabaseCapabilityFeatures
}

export function createUnknownDatabaseCapability(requestedType?: string | null): DatabaseCapability {
  const displayName = nonBlankString(requestedType) ?? 'Unknown'
  const reason = `Unknown database type '${displayName}'; capability disabled by default.`
  return {
    databaseType: databaseTypeKey(displayName) || 'UNKNOWN',
    displayName,
    knownType: false,
    schemaStrategy: 'FLAT',
    dialectFamily: 'GENERIC',
    identifierQuote: 'NONE',
    unquotedIdentifierCase: 'PRESERVE',
    features: unknownFeatures(reason),
  }
}

function normalizeSupport(value: unknown, fallbackReason: string): DatabaseCapabilitySupport {
  if (!isRecord(value) || value.supported !== true) {
    return unsupported(nonBlankString(isRecord(value) ? value.reason : undefined) ?? fallbackReason)
  }
  return { supported: true, reason: null }
}

export function normalizeDatabaseCapability(value: unknown, requestedType?: string | null): DatabaseCapability {
  if (!isRecord(value) || value.knownType !== true) {
    return createUnknownDatabaseCapability(requestedType ?? nonBlankString(isRecord(value) ? value.databaseType : undefined))
  }

  const databaseType = databaseTypeKey(value.databaseType)
  const displayName = nonBlankString(value.displayName)
  if (!databaseType || !displayName) {
    return createUnknownDatabaseCapability(requestedType)
  }

  const fallbackReason = `${displayName} capability is unavailable in the received manifest.`
  const sourceFeatures = isRecord(value.features) ? value.features : {}
  const features = Object.fromEntries(
    DATABASE_CAPABILITY_FEATURE_KEYS.map((key) => [key, normalizeSupport(sourceFeatures[key], fallbackReason)]),
  ) as DatabaseCapabilityFeatures

  return {
    databaseType,
    displayName,
    knownType: true,
    schemaStrategy: enumValue(value.schemaStrategy, SCHEMA_STRATEGIES, 'FLAT'),
    dialectFamily: enumValue(value.dialectFamily, DIALECT_FAMILIES, 'GENERIC'),
    identifierQuote: enumValue(value.identifierQuote, IDENTIFIER_QUOTES, 'NONE'),
    unquotedIdentifierCase: enumValue(value.unquotedIdentifierCase, IDENTIFIER_CASES, 'PRESERVE'),
    features,
  }
}

export function createDatabaseCapabilityIndex(payload: unknown): ReadonlyMap<string, DatabaseCapability> {
  const index = new Map<string, DatabaseCapability>()
  if (!Array.isArray(payload)) return index

  for (const item of payload) {
    const capability = normalizeDatabaseCapability(item)
    if (!capability.knownType) continue
    index.set(databaseTypeKey(capability.databaseType), capability)
    index.set(databaseTypeKey(capability.displayName), capability)
  }
  return index
}

export function resolveDatabaseCapability(
  dbType: string | null | undefined,
  index: ReadonlyMap<string, DatabaseCapability>,
): DatabaseCapability {
  const key = databaseTypeKey(dbType)
  return (key && index.get(key)) || createUnknownDatabaseCapability(dbType)
}

export function supportsDatabaseCapability(
  capability: DatabaseCapability,
  feature: DatabaseCapabilityFeature,
): boolean {
  return capability.knownType && capability.features[feature].supported
}

export function databaseCapabilityReason(
  capability: DatabaseCapability,
  feature: DatabaseCapabilityFeature,
): string | null {
  return supportsDatabaseCapability(capability, feature) ? null : capability.features[feature].reason
}
