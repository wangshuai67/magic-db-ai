import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { DataSource } from './api-helpers'

export type TestServerInventoryEntry = DataSource & {
  driverKey?: string
  environment?: string
  serviceSource?: 'permanent' | 'isolated-test'
  ownership?: 'TEST_OWNED'
  writeFixture?: boolean
}

type InventoryDocument = {
  inventoryMode?: unknown
  databases?: unknown
  nativeServices?: unknown
}

type ParseInventoryOptions = {
  allowUnresolvedRuntimeReferences?: boolean
}

type LoadInventoryOptions = ParseInventoryOptions & {
  configPath?: string
  environment?: NodeJS.ProcessEnv
}

type IdentityOptions = {
  includeName?: boolean
}

type FindWritableEntryOptions = IdentityOptions & {
  name?: string
  dbType?: string
  databaseName?: string
  dataSource?: DataSource
}

const DEFAULT_CONFIG_PATH = resolve(
  process.cwd(),
  '../config/datasources.test-server.json',
)
// 仓库内唯一权威明文凭据（实验环境经负责人批准入库），与 databases.ts 的加载链同源。
const DEFAULT_SERVER_ENV_PATH = resolve(
  process.cwd(),
  '../config/e2e.env',
)
const ENV_REFERENCE = /\$\{([A-Z_][A-Z0-9_]*)\}/g

function loadServerEnvironment(environment: NodeJS.ProcessEnv): void {
  const configPath = environment.MAGIC_TEST_CONFIG_FILE
    || (existsSync(DEFAULT_SERVER_ENV_PATH) ? DEFAULT_SERVER_ENV_PATH : undefined)
  if (!configPath || !existsSync(configPath)) return

  const source = readFileSync(configPath, 'utf8')
  for (const line of source.split(/\r?\n/)) {
    const normalized = line.trim()
    if (!normalized || normalized.startsWith('#')) continue
    const separator = normalized.indexOf('=')
    if (separator < 1) continue
    const key = normalized.slice(0, separator).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || environment[key] !== undefined) continue
    let value = normalized.slice(separator + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    environment[key] = value
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function resolveRuntimeReferences(
  value: unknown,
  environment: NodeJS.ProcessEnv,
  missingVariables: Set<string>,
): unknown {
  if (typeof value === 'string') {
    return value.replace(ENV_REFERENCE, (reference, variableName: string) => {
      const resolvedValue = environment[variableName]
      if (resolvedValue === undefined) {
        missingVariables.add(variableName)
        return reference
      }
      return resolvedValue
    })
  }
  if (Array.isArray(value)) {
    return value.map(item => resolveRuntimeReferences(item, environment, missingVariables))
  }
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        resolveRuntimeReferences(item, environment, missingVariables),
      ]),
    )
  }
  return value
}

function validateDatabaseEntry(value: unknown, index: number): asserts value is TestServerInventoryEntry {
  if (!isRecord(value)) {
    throw new Error(`测试服务器 databases[${index}] 必须是对象`)
  }
  if (typeof value.name !== 'string' || typeof value.dbType !== 'string') {
    throw new Error(`测试服务器 databases[${index}] 缺少 name 或 dbType`)
  }
  if (typeof value.host !== 'string' || typeof value.port !== 'number' || !Number.isFinite(value.port)) {
    throw new Error(`测试服务器 databases[${index}] 缺少有效 host 或 port`)
  }
  if (typeof value.databaseName !== 'string') {
    throw new Error(`测试服务器 databases[${index}] 缺少 databaseName`)
  }
  if (value.serviceSource !== undefined && !['permanent', 'isolated-test'].includes(String(value.serviceSource))) {
    throw new Error(`测试服务器 databases[${index}] 的 serviceSource 仅允许 permanent 或 isolated-test`)
  }
  if (value.ownership !== undefined && value.ownership !== 'TEST_OWNED') {
    throw new Error(`测试服务器 databases[${index}] 的 ownership 仅允许 TEST_OWNED`)
  }
  if (value.writeFixture !== undefined && typeof value.writeFixture !== 'boolean') {
    throw new Error(`测试服务器 databases[${index}] 的 writeFixture 必须是 boolean`)
  }
  if (value.writeFixture === true && (
    value.serviceSource !== 'isolated-test' || value.ownership !== 'TEST_OWNED'
  )) {
    throw new Error(
      `测试服务器 databases[${index}] 的 writeFixture=true 必须同时声明 serviceSource=isolated-test 和 ownership=TEST_OWNED`,
    )
  }
}

export function canWriteTestServerFixture(entry: TestServerInventoryEntry): boolean {
  return entry.serviceSource === 'isolated-test'
    && entry.ownership === 'TEST_OWNED'
    && entry.writeFixture === true
}

export function matchesTestServerDataSourceIdentity(
  entry: TestServerInventoryEntry,
  dataSource: DataSource,
  options: IdentityOptions = {},
): boolean {
  const matchesExpected = (expected: string | undefined, actual: string | undefined) => (
    expected === undefined || expected === (actual ?? '')
  )
  return (!options.includeName || entry.name === dataSource.name)
    && entry.dbType.toUpperCase() === dataSource.dbType.toUpperCase()
    && entry.host === dataSource.host
    && entry.port === dataSource.port
    && entry.databaseName === dataSource.databaseName
    && matchesExpected(entry.username, dataSource.username)
    && matchesExpected(entry.url, dataSource.url)
    && matchesExpected(entry.driverClass, dataSource.driverClass)
    && matchesExpected(entry.properties, dataSource.properties)
}

export function findWritableTestServerEntry(
  entries: TestServerInventoryEntry[],
  options: FindWritableEntryOptions = {},
): TestServerInventoryEntry | undefined {
  const candidates = entries.filter(entry => (
    canWriteTestServerFixture(entry)
    && (!options.name || entry.name === options.name)
    && (!options.dbType || entry.dbType.toUpperCase() === options.dbType.toUpperCase())
    && (!options.databaseName || entry.databaseName === options.databaseName)
    && (!options.dataSource || matchesTestServerDataSourceIdentity(entry, options.dataSource, options))
  ))
  if (candidates.length > 1) {
    throw new Error(`严格清单中的可写目标必须唯一，实际匹配 ${candidates.length} 条`)
  }
  return candidates[0]
}

export function findWritablePersistedDataSource(
  entries: TestServerInventoryEntry[],
  dataSources: DataSource[],
  options: Omit<FindWritableEntryOptions, 'dataSource'> = {},
): DataSource | undefined {
  const entry = findWritableTestServerEntry(entries, options)
  if (!entry) return undefined
  const candidates = dataSources.filter(dataSource => (
    dataSource.id !== undefined
    && matchesTestServerDataSourceIdentity(entry, dataSource, { includeName: true })
  ))
  if (candidates.length > 1) {
    throw new Error(`严格清单中的持久化可写目标必须唯一，实际匹配 ${candidates.length} 条`)
  }
  return candidates[0]
}

export function parseTestServerInventory(
  source: string,
  environment: NodeJS.ProcessEnv = process.env,
  options: ParseInventoryOptions = {},
): TestServerInventoryEntry[] {
  let document: InventoryDocument
  try {
    document = JSON.parse(source) as InventoryDocument
  } catch {
    throw new Error('测试服务器数据源配置不是有效 JSON')
  }

  if (!isRecord(document) || document.inventoryMode !== 'strict') {
    throw new Error('测试服务器数据源配置必须显式声明 inventoryMode=strict')
  }
  if (!Array.isArray(document.databases) || document.databases.length === 0) {
    throw new Error('测试服务器数据源配置缺少 databases 数组')
  }

  const missingVariables = new Set<string>()
  const entries = document.databases.map(entry => (
    resolveRuntimeReferences(entry, environment, missingVariables)
  ))

  if (missingVariables.size > 0 && !options.allowUnresolvedRuntimeReferences) {
    throw new Error(
      `测试服务器数据源配置缺少运行时环境变量：${[...missingVariables].sort().join(', ')}`,
    )
  }

  const validated = entries.map((entry, index) => {
    validateDatabaseEntry(entry, index)
    return entry
  })
  const names = new Set<string>()
  for (const entry of validated) {
    if (names.has(entry.name)) {
      throw new Error(`测试服务器 databases 存在重复 name：${entry.name}`)
    }
    names.add(entry.name)
  }
  return validated
}

export async function loadTestServerInventory(
  options: LoadInventoryOptions = {},
): Promise<TestServerInventoryEntry[]> {
  const environment = options.environment ?? process.env
  loadServerEnvironment(environment)
  const configPath = options.configPath ?? (
    existsSync(DEFAULT_CONFIG_PATH)
      ? DEFAULT_CONFIG_PATH
      : resolve(process.cwd(), 'config/datasources.test-server.json')
  )
  const source = await readFile(configPath, 'utf8')
  return parseTestServerInventory(source, environment, {
    allowUnresolvedRuntimeReferences: options.allowUnresolvedRuntimeReferences,
  })
}
