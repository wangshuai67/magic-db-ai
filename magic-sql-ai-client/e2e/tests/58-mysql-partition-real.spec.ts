import { expect, test } from '../fixtures/authenticated.fixture'
import {
  apiExecuteSelect,
  apiExecuteSql,
  apiGetDataSourceList,
  type DataSource,
} from '../helpers/api-helpers'

const API = process.env.TEST_BASE_URL || 'http://localhost:18080'
const ENABLED = /^(1|true|yes|on)$/i.test(process.env.ENABLE_REAL_DB_TESTS?.trim() || '')
const DATASOURCE_NAME = 'test-server-percona'

test.skip(!ENABLED, '真实 DB 测试需显式开启')
test.describe.configure({ mode: 'serial' })

test('MySQL 兼容数据库分区表真实闭环', async ({ request }) => {
  test.setTimeout(120_000)
  const dataSources = await apiGetDataSourceList(request)
  const dataSource = dataSources.find((item: DataSource) => item.name === DATASOURCE_NAME)
  expect(dataSource?.id, '需要严格清单中的可写 Percona 数据源').toBeTruthy()

  const id = dataSource!.id!
  const database = dataSource!.databaseName
  const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
  const table = `mdb_partition_${suffix}`
  const p0 = `p0_${suffix}`
  const pmax = `pmax_${suffix}`
  const quote = (value: string) => `\`${value}\``
  const runSql = (sql: string) => apiExecuteSql(request, { dataSourceId: id, databaseName: database, sql })
  const select = (sql: string) => apiExecuteSelect(request, { dataSourceId: id, databaseName: database, sql, maxRows: 20 })
  const firstNumber = (result: any) => Number(Object.values(result.data?.[0] || {})[0])

  try {
    const create = await runSql(
      `CREATE TABLE ${quote(table)} (id INT NOT NULL, marker VARCHAR(96) NOT NULL, PRIMARY KEY (id)) `
      + `ENGINE=InnoDB PARTITION BY RANGE (id) `
      + `(PARTITION ${quote(p0)} VALUES LESS THAN (10), PARTITION ${quote(pmax)} VALUES LESS THAN MAXVALUE)`,
    )
    expect(create.success, create.message).toBe(true)

    const insert = await runSql(
      `INSERT INTO ${quote(table)} (id, marker) VALUES (1, 'partition-low'), (11, 'partition-high')`,
    )
    expect(insert.success, insert.message).toBe(true)

    const catalog = await select(
      `SELECT COUNT(DISTINCT partition_name) AS partition_count `
      + `FROM information_schema.partitions WHERE table_schema='${database}' `
      + `AND table_name='${table}' AND partition_name IN ('${p0}', '${pmax}')`,
    )
    expect(catalog.success, catalog.message).toBe(true)
    expect(firstNumber(catalog)).toBe(2)

    const response = await request.get(`${API}/api/mysql/partitions`, {
      params: { dataSourceId: id, databaseName: database, tableName: table },
    })
    const body = await response.json() as { code: number; message: string; data: Array<{ partitionName: string; method: string | null }> }
    expect(response.ok(), body.message).toBe(true)
    expect(body.code, body.message).toBe(200)
    expect(body.data.map(item => item.partitionName)).toEqual([p0, pmax])
    expect(body.data.every(item => item.method === 'RANGE')).toBe(true)

    const low = await select(`SELECT COUNT(*) AS row_count FROM ${quote(table)} PARTITION (${quote(p0)})`)
    const high = await select(`SELECT COUNT(*) AS row_count FROM ${quote(table)} PARTITION (${quote(pmax)})`)
    expect(low.success, low.message).toBe(true)
    expect(high.success, high.message).toBe(true)
    expect(firstNumber(low)).toBe(1)
    expect(firstNumber(high)).toBe(1)
  } finally {
    const drop = await runSql(`DROP TABLE IF EXISTS ${quote(table)}`)
    expect(drop.success, drop.message).toBe(true)
    const residue = await select(
      `SELECT COUNT(*) AS residue FROM information_schema.tables `
      + `WHERE table_schema='${database}' AND table_name='${table}'`,
    )
    expect(residue.success, residue.message).toBe(true)
    expect(firstNumber(residue)).toBe(0)
  }
})
