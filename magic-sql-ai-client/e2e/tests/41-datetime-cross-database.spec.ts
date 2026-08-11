/**
 * E2E 测试：日期时间类型跨数据库格式验证
 *
 * 回归目标：TemporalFormatter 修复后，MySQL Connector/J 8.x、PostgreSQL、SQL Server、
 * Oracle 驱动返回的 java.time.* 类型不应再以 ISO 8601 的 "T" 分隔符输出。
 *
 * 覆盖：
 * - DATETIME / TIMESTAMP 列以空格分隔（无 "T"、无时区后缀）
 * - DATE 列输出纯日期
 * - TIME 列输出纯时间（Oracle 无 TIME 类型，自动跳过）
 * - 小数秒精度保留（MySQL datetime(6) / PG timestamp(6) / SQL Server datetime2(6)）
 * - 时区不发生 8 小时偏移（写入值 == 读出值）
 *
 * 默认只跑 MySQL / PostgreSQL / SQLServer / Oracle 四种主流关系库，
 * 可用 E2E_DATETIME_DB_TYPES=all 或逗号分隔列表覆盖。
 */

import { test, expect, type APIRequestContext } from '../fixtures/authenticated.fixture'
import { getActiveDatabases, type DatabaseConfig } from '../config/databases'
import {
  apiCreateDataSource,
  apiDeleteDataSource,
  apiExecuteSql,
  apiGetDatabases,
  apiGetSqlSafety,
  apiUpdateSqlSafety,
  type SqlResult,
} from '../helpers/api-helpers'

const STAMP = `${Date.now()}`.slice(-8)
const TEST_TAG = `E2E_DT_${STAMP}`

const DEFAULT_TARGET_DBTYPES = ['MySQL', 'PostgreSQL', 'SQLServer', 'Oracle']
const activeDbs = getActiveDatabases()

function resolveTargetDbTypes(): string[] {
  const raw = process.env.E2E_DATETIME_DB_TYPES
  if (!raw || !raw.trim()) return DEFAULT_TARGET_DBTYPES
  const items = raw.split(',').map(s => s.trim()).filter(Boolean)
  if (items.some(s => s.toLowerCase() === 'all')) return activeDbs.map(db => db.dbType)
  return items
}

const TARGET_DBTYPES = resolveTargetDbTypes()
// 每种类型只取第一个可用配置，避免 Oracle/SQLServer 的 Clean 变体重复跑
const testDbs = TARGET_DBTYPES
  .map(type => activeDbs.find(db => db.dbType === type))
  .filter((db): db is DatabaseConfig => Boolean(db))

/** 期望的日期时间格式：yyyy-MM-dd HH:mm:ss[.f...]，不含 T / Z / 时区偏移 */
const DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}( 00:00:00)?$/
const TIME_PATTERN = /^\d{2}:\d{2}:\d{2}(\.\d+)?$/

/** 写入的基准值，用于验证读出后不发生时区偏移 */
const BASE_DATE = '2026-08-04'
const BASE_TIME = '10:30:00'
const BASE_MICROS = '123456'

interface DialectSpec {
  /** 是否支持独立 TIME 类型 */
  hasTimeType: boolean
  /** 小数秒最大位数，0 表示不支持 */
  fractionalDigits: number
  createTable(table: string): string
  insertRow(table: string): string
  dropTable(table: string): string
}

const DIALECTS: Record<string, DialectSpec> = {
  MySQL: {
    hasTimeType: true,
    fractionalDigits: 6,
    createTable: t => `CREATE TABLE ${t} (
      ID INT PRIMARY KEY,
      DT DATETIME(6),
      TS TIMESTAMP(6) NULL,
      D DATE,
      T TIME
    )`,
    insertRow: t => `INSERT INTO ${t} (ID, DT, TS, D, T) VALUES
      (1, '${BASE_DATE} ${BASE_TIME}.${BASE_MICROS}', '${BASE_DATE} ${BASE_TIME}.${BASE_MICROS}', '${BASE_DATE}', '${BASE_TIME}')`,
    dropTable: t => `DROP TABLE IF EXISTS ${t}`,
  },
  MariaDB: {
    hasTimeType: true,
    fractionalDigits: 6,
    createTable: t => `CREATE TABLE ${t} (
      ID INT PRIMARY KEY,
      DT DATETIME(6),
      TS TIMESTAMP(6) NULL,
      D DATE,
      T TIME
    )`,
    insertRow: t => `INSERT INTO ${t} (ID, DT, TS, D, T) VALUES
      (1, '${BASE_DATE} ${BASE_TIME}.${BASE_MICROS}', '${BASE_DATE} ${BASE_TIME}.${BASE_MICROS}', '${BASE_DATE}', '${BASE_TIME}')`,
    dropTable: t => `DROP TABLE IF EXISTS ${t}`,
  },
  TiDB: {
    hasTimeType: true,
    fractionalDigits: 6,
    createTable: t => `CREATE TABLE ${t} (
      ID INT PRIMARY KEY,
      DT DATETIME(6),
      TS TIMESTAMP(6) NULL,
      D DATE,
      T TIME
    )`,
    insertRow: t => `INSERT INTO ${t} (ID, DT, TS, D, T) VALUES
      (1, '${BASE_DATE} ${BASE_TIME}.${BASE_MICROS}', '${BASE_DATE} ${BASE_TIME}.${BASE_MICROS}', '${BASE_DATE}', '${BASE_TIME}')`,
    dropTable: t => `DROP TABLE IF EXISTS ${t}`,
  },
  PostgreSQL: {
    hasTimeType: true,
    fractionalDigits: 6,
    createTable: t => `CREATE TABLE ${t} (
      ID INTEGER PRIMARY KEY,
      DT TIMESTAMP(6),
      TS TIMESTAMPTZ(6),
      D DATE,
      T TIME
    )`,
    insertRow: t => `INSERT INTO ${t} (ID, DT, TS, D, T) VALUES
      (1, '${BASE_DATE} ${BASE_TIME}.${BASE_MICROS}', '${BASE_DATE} ${BASE_TIME}.${BASE_MICROS}+08:00', '${BASE_DATE}', '${BASE_TIME}')`,
    dropTable: t => `DROP TABLE IF EXISTS ${t}`,
  },
  openGauss: {
    hasTimeType: true,
    fractionalDigits: 6,
    createTable: t => `CREATE TABLE ${t} (
      ID INTEGER PRIMARY KEY,
      DT TIMESTAMP(6),
      TS TIMESTAMPTZ,
      D DATE,
      T TIME
    )`,
    insertRow: t => `INSERT INTO ${t} (ID, DT, TS, D, T) VALUES
      (1, '${BASE_DATE} ${BASE_TIME}.${BASE_MICROS}', '${BASE_DATE} ${BASE_TIME}.${BASE_MICROS}+08:00', '${BASE_DATE}', '${BASE_TIME}')`,
    dropTable: t => `DROP TABLE IF EXISTS ${t}`,
  },
  SQLServer: {
    hasTimeType: true,
    fractionalDigits: 6,
    createTable: t => `CREATE TABLE ${t} (
      ID INT PRIMARY KEY,
      DT DATETIME2(6),
      TS DATETIME,
      D DATE,
      T TIME(6)
    )`,
    insertRow: t => `INSERT INTO ${t} (ID, DT, TS, D, T) VALUES
      (1, '${BASE_DATE} ${BASE_TIME}.${BASE_MICROS}', '${BASE_DATE} ${BASE_TIME}', '${BASE_DATE}', '${BASE_TIME}.${BASE_MICROS}')`,
    dropTable: t => `DROP TABLE IF EXISTS ${t}`,
  },
  Oracle: {
    // Oracle 无独立 TIME 类型；DATE 含时分秒
    hasTimeType: false,
    fractionalDigits: 6,
    createTable: t => `CREATE TABLE ${t} (
      ID NUMBER PRIMARY KEY,
      DT TIMESTAMP(6),
      TS TIMESTAMP,
      D DATE
    )`,
    insertRow: t => `INSERT INTO ${t} (ID, DT, TS, D) VALUES
      (1, TIMESTAMP '${BASE_DATE} ${BASE_TIME}.${BASE_MICROS}', TIMESTAMP '${BASE_DATE} ${BASE_TIME}', DATE '${BASE_DATE}')`,
    dropTable: t => `DROP TABLE ${t}`,
  },
  ClickHouse: {
    hasTimeType: false,
    fractionalDigits: 6,
    createTable: t => `CREATE TABLE ${t} (
      ID UInt32,
      DT DateTime64(6),
      TS DateTime,
      D Date
    ) ENGINE = MergeTree ORDER BY ID`,
    insertRow: t => `INSERT INTO ${t} (ID, DT, TS, D) VALUES
      (1, '${BASE_DATE} ${BASE_TIME}.${BASE_MICROS}', '${BASE_DATE} ${BASE_TIME}', '${BASE_DATE}')`,
    dropTable: t => `DROP TABLE IF EXISTS ${t}`,
  },
  SQLite: {
    // SQLite 无原生时间类型，存文本，不参与格式化路径
    hasTimeType: true,
    fractionalDigits: 0,
    createTable: t => `CREATE TABLE ${t} (
      ID INTEGER PRIMARY KEY,
      DT TEXT,
      TS TEXT,
      D TEXT,
      T TEXT
    )`,
    insertRow: t => `INSERT INTO ${t} (ID, DT, TS, D, T) VALUES
      (1, '${BASE_DATE} ${BASE_TIME}', '${BASE_DATE} ${BASE_TIME}', '${BASE_DATE}', '${BASE_TIME}')`,
    dropTable: t => `DROP TABLE IF EXISTS ${t}`,
  },
}

function tableNameFor(dbType: string): string {
  const name = `E2E_DT_${STAMP}`
  return dbType === 'Oracle' ? name.slice(0, 30) : name
}

function schemaFor(dbType: string): string | undefined {
  return dbType === 'PostgreSQL' || dbType === 'openGauss' ? 'public' : undefined
}

/**
 * 解析实际可用的目标库名。
 *
 * Oracle 的 databaseName 配的是服务名（XE），不是 schema；直接透传会得到
 * ORA-01435「用户不存在」。这里沿用 09-multi-db-objects 的口径，从元数据里
 * 取真实 schema。其余库直接用配置值。
 */
async function resolveTargetDatabase(
  request: APIRequestContext,
  dsId: number,
  db: DatabaseConfig,
): Promise<string> {
  if (db.dbType !== 'Oracle') return db.databaseName

  const schemas = await apiGetDatabases(request, dsId).catch(() => [] as string[])
  if (!Array.isArray(schemas) || schemas.length === 0) {
    throw new Error(`[Oracle] 无法枚举 schema，无法定位建表目标`)
  }
  const wanted = (db.username || '').toUpperCase()
  return (
    schemas.find(s => s.toUpperCase() === wanted) ||
    schemas.find(s => s.toUpperCase() === 'SYSTEM') ||
    schemas[0]
  )
}

/** 列名大小写在各库不一致（Oracle 全大写、PG 全小写），统一成大写键 */
function upperKeys(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k.toUpperCase(), v]))
}

interface Fixture {
  dsId: number
  databaseName: string
  schemaName?: string
  tableName: string
  spec: DialectSpec
}

/**
 * 建连接 + 建表 + 插一行。SQL 安全守卫默认拦 DDL，这里临时关掉，
 * 并在 teardown 恢复原值。
 */
async function setupFixture(request: APIRequestContext, db: DatabaseConfig): Promise<Fixture> {
  const spec = DIALECTS[db.dbType]
  if (!spec) throw new Error(`未定义 ${db.dbType} 的时间类型方言`)

  const dsId = await apiCreateDataSource(request, {
    name: `${TEST_TAG}_${db.dbType}`,
    dbType: db.dbType,
    host: db.host,
    port: db.port,
    databaseName: db.databaseName,
    username: db.username,
    password: db.password,
    url: db.url,
    driverClass: db.driverClass,
    properties: db.properties,
  })

  const tableName = tableNameFor(db.dbType)
  const schemaName = schemaFor(db.dbType)
  const databaseName = await resolveTargetDatabase(request, dsId, db)
  const base = { dataSourceId: dsId, databaseName, schemaName }

  // 先清残留表（可能上次异常退出留下），失败忽略
  await apiExecuteSql(request, { ...base, sql: spec.dropTable(tableName) }).catch(() => undefined)

  const createRes = await apiExecuteSql(request, { ...base, sql: spec.createTable(tableName) })
  expect(createRes.success, `[${db.dbType}] 建表失败：${createRes.message || '未知错误'}`).toBe(true)

  const insertRes = await apiExecuteSql(request, { ...base, sql: spec.insertRow(tableName) })
  expect(insertRes.success, `[${db.dbType}] 插入失败：${insertRes.message || '未知错误'}`).toBe(true)

  return { dsId, databaseName, schemaName, tableName, spec }
}

async function teardownFixture(request: APIRequestContext, fx: Fixture | undefined) {
  if (!fx) return
  try {
    await apiExecuteSql(request, {
      dataSourceId: fx.dsId,
      databaseName: fx.databaseName,
      schemaName: fx.schemaName,
      sql: fx.spec.dropTable(fx.tableName),
    })
  } catch {
    // 清理失败不掩盖用例本身的断言错误
  }
  await apiDeleteDataSource(request, fx.dsId).catch(() => undefined)
}

async function queryRow(request: APIRequestContext, fx: Fixture): Promise<Record<string, unknown>> {
  const res: SqlResult = await apiExecuteSql(request, {
    dataSourceId: fx.dsId,
    databaseName: fx.databaseName,
    schemaName: fx.schemaName,
    sql: `SELECT * FROM ${fx.tableName}`,
  })
  expect(res.success, `查询失败：${res.message || '未知错误'}`).toBe(true)
  expect(res.data.length, '应返回已插入的一行').toBeGreaterThan(0)
  return upperKeys(res.data[0])
}

// 纯 API 用例，不碰浏览器；只在 chromium 项目跑一次，避免对真实库重复建表/删表
test.skip(({ browserName }) => browserName !== 'chromium', '纯 API 用例，仅在 chromium 项目执行')

// SQL 安全守卫在整个文件期间关闭（DDL + INSERT 需要），afterAll 恢复原值
let savedSafety: { guardEnabled: boolean; readOnlyDefault: boolean } | null = null

test.beforeAll(async ({ request, browserName }) => {
  if (browserName !== 'chromium') return
  savedSafety = await apiGetSqlSafety(request)
  if (savedSafety.guardEnabled || savedSafety.readOnlyDefault) {
    await apiUpdateSqlSafety(request, { guardEnabled: false, readOnlyDefault: false })
  }
})

test.afterAll(async ({ request }) => {
  if (savedSafety) {
    await apiUpdateSqlSafety(request, savedSafety).catch(() => undefined)
    savedSafety = null
  }
})

test.describe('日期时间跨数据库 - 未启用的类型', () => {
  for (const db of activeDbs.filter(d => !TARGET_DBTYPES.includes(d.dbType))) {
    test.skip(`[${db.dbType}] 未纳入本次目标（用 E2E_DATETIME_DB_TYPES=all 开启）`, () => {})
  }
})

test.describe('日期时间跨数据库 - 显示格式', () => {
  testDbs.forEach(db => {
    test(`[${db.dbType}] DATETIME/TIMESTAMP 无 T 分隔符且无时区后缀`, async ({ request }) => {
      let fx: Fixture | undefined
      try {
        fx = await setupFixture(request, db)
        const row = await queryRow(request, fx)

        for (const col of ['DT', 'TS']) {
          const value = row[col]
          if (value === null || value === undefined) continue
          expect(typeof value, `[${db.dbType}] ${col} 应为字符串`).toBe('string')
          const str = value as string
          expect(str, `[${db.dbType}] ${col} 不应含 ISO 8601 的 T 分隔符：${str}`).not.toContain('T')
          expect(str, `[${db.dbType}] ${col} 不应含 Z 后缀：${str}`).not.toContain('Z')
          expect(str, `[${db.dbType}] ${col} 不应含时区偏移：${str}`).not.toMatch(/[+-]\d{2}:?\d{2}$/)
          expect(str, `[${db.dbType}] ${col} 应为 yyyy-MM-dd HH:mm:ss[.f]：${str}`).toMatch(DATETIME_PATTERN)
        }
      } finally {
        await teardownFixture(request, fx)
      }
    })

    test(`[${db.dbType}] DATE 列输出纯日期`, async ({ request }) => {
      let fx: Fixture | undefined
      try {
        fx = await setupFixture(request, db)
        const row = await queryRow(request, fx)
        const value = row.D
        if (value === null || value === undefined) {
          test.skip(true, `[${db.dbType}] 无 DATE 列数据`)
          return
        }
        const str = String(value)
        expect(str, `[${db.dbType}] DATE 不应含 T：${str}`).not.toContain('T')
        expect(str, `[${db.dbType}] DATE 格式异常：${str}`).toMatch(DATE_PATTERN)
      } finally {
        await teardownFixture(request, fx)
      }
    })

    test(`[${db.dbType}] TIME 列输出纯时间`, async ({ request }) => {
      const spec = DIALECTS[db.dbType]
      if (!spec?.hasTimeType) {
        test.skip(true, `[${db.dbType}] 无独立 TIME 类型`)
        return
      }
      let fx: Fixture | undefined
      try {
        fx = await setupFixture(request, db)
        const row = await queryRow(request, fx)
        const value = row.T
        if (value === null || value === undefined) {
          test.skip(true, `[${db.dbType}] 无 TIME 列数据`)
          return
        }
        const str = String(value)
        expect(str, `[${db.dbType}] TIME 不应含 T 分隔符或日期部分：${str}`).toMatch(TIME_PATTERN)
      } finally {
        await teardownFixture(request, fx)
      }
    })
  })
})

test.describe('日期时间跨数据库 - 精度与时区', () => {
  testDbs.forEach(db => {
    test(`[${db.dbType}] 小数秒精度保留`, async ({ request }) => {
      const spec = DIALECTS[db.dbType]
      if (!spec || spec.fractionalDigits === 0) {
        test.skip(true, `[${db.dbType}] 不支持小数秒`)
        return
      }
      let fx: Fixture | undefined
      try {
        fx = await setupFixture(request, db)
        const row = await queryRow(request, fx)
        const dt = row.DT
        expect(dt, `[${db.dbType}] DT 列应有值`).toBeTruthy()
        const str = String(dt)
        expect(str, `[${db.dbType}] datetime(6) 应保留小数秒：${str}`).toContain('.')
        const fraction = str.split('.')[1] ?? ''
        expect(fraction.length, `[${db.dbType}] 小数秒至少 3 位（毫秒）：${str}`).toBeGreaterThanOrEqual(3)
        expect(fraction, `[${db.dbType}] 小数秒应为纯数字：${str}`).toMatch(/^\d+$/)
        // 尾零被裁剪，所以按前缀比对而非全等
        expect(
          BASE_MICROS.startsWith(fraction.replace(/0+$/, '')),
          `[${db.dbType}] 小数秒应源自写入值 .${BASE_MICROS}，实际 .${fraction}`,
        ).toBe(true)
      } finally {
        await teardownFixture(request, fx)
      }
    })

    test(`[${db.dbType}] 无时区偏移（写入值 == 读出值）`, async ({ request }) => {
      let fx: Fixture | undefined
      try {
        fx = await setupFixture(request, db)
        const row = await queryRow(request, fx)
        const dt = String(row.DT ?? '')
        expect(dt, `[${db.dbType}] DT 列应有值`).toBeTruthy()
        // 日期与时分秒必须与写入完全一致，任何时区换算都会在这里暴露
        expect(dt.startsWith(`${BASE_DATE} ${BASE_TIME}`),
          `[${db.dbType}] 期望以 "${BASE_DATE} ${BASE_TIME}" 开头（无时区换算），实际 ${dt}`).toBe(true)
      } finally {
        await teardownFixture(request, fx)
      }
    })
  })
})
