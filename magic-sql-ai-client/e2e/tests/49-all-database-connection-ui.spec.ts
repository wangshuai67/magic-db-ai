import { expect, test, type Page, type Route } from '@playwright/test'

type DbTypeMeta = {
  name: string
  displayName: string
  driverClass: string
}

type UiExpectation = {
  name: string
  displayName: string
  category: string
  port: number
  preview: RegExp
  hostVisible?: boolean
  filePathVisible?: boolean
}

const DB_TYPES: readonly DbTypeMeta[] = [
  ['MYSQL', 'MySQL', 'com.mysql.cj.jdbc.Driver'],
  ['MARIADB', 'MariaDB', 'org.mariadb.jdbc.Driver'],
  ['POSTGRESQL', 'PostgreSQL', 'org.postgresql.Driver'],
  ['GREENPLUM', 'Greenplum', 'org.postgresql.Driver'],
  ['OPENGAUSS', 'openGauss', 'org.postgresql.Driver'],
  ['KINGBASE', 'Kingbase', 'com.kingbase8.Driver'],
  ['KINGBASE_ES', 'KingbaseES', 'com.kingbase8.Driver'],
  ['GAUSSDB', 'GaussDB', 'org.postgresql.Driver'],
  ['SUNDB', 'SUNDB', 'org.postgresql.Driver'],
  ['COCKROACHDB', 'CockroachDB', 'org.postgresql.Driver'],
  ['REDSHIFT', 'Redshift', 'com.amazon.redshift.Driver'],
  ['ORACLE', 'Oracle', 'oracle.jdbc.OracleDriver'],
  ['DM', 'DM', 'dm.jdbc.driver.DmDriver'],
  ['GBASE8A', 'GBase8a', 'com.gbase.jdbc.Driver'],
  ['GBASE8S', 'GBase8s', 'com.gbasedbt.jdbc.Driver'],
  ['DB2', 'DB2', 'com.ibm.db2.jcc.DB2Driver'],
  ['INFORMIX', 'Informix', 'com.informix.jdbc.IfxDriver'],
  ['SQLSERVER', 'SQL Server', 'com.microsoft.sqlserver.jdbc.SQLServerDriver'],
  ['SQLITE', 'SQLite', 'org.sqlite.JDBC'],
  ['H2', 'H2', 'org.h2.Driver'],
  ['HIVE', 'Hive', 'org.apache.hive.jdbc.HiveDriver'],
  ['CLICKHOUSE', 'ClickHouse', 'com.clickhouse.jdbc.ClickHouseDriver'],
  ['DORIS', 'Doris', 'com.mysql.cj.jdbc.Driver'],
  ['STARROCKS', 'StarRocks', 'com.mysql.cj.jdbc.Driver'],
  ['OCEANBASE', 'OceanBase', 'com.mysql.cj.jdbc.Driver'],
  ['OCEANBASE_ORACLE', 'OceanBase Oracle', 'oracle.jdbc.OracleDriver'],
  ['TIDB', 'TiDB', 'com.mysql.cj.jdbc.Driver'],
  ['PRESTO', 'Presto', 'io.prestosql.jdbc.PrestoDriver'],
  ['APACHE_KYLIN', 'Apache Kylin', 'org.apache.kylin.jdbc.Driver'],
  ['XUGUDB', 'xuguDB', 'com.xugu.cloudjdbc.Driver'],
  ['BIGQUERY', 'BigQuery', 'com.google.cloud.bigquery.jdbc.BigQueryDriver'],
  ['ELASTICSEARCH', 'Elasticsearch', 'org.elasticsearch.xpack.sql.jdbc.EsDriver'],
  ['TDENGINE', 'TDengine', 'com.taosdata.jdbc.rs.RestfulDriver'],
  ['MONGODB', 'MongoDB', 'com.mongodb.jdbc.MongoDriver'],
  ['MONGODB_NATIVE', 'MongoDB Native', ''],
  ['REDIS', 'Redis', ''],
  ['KAFKA', 'Kafka', ''],
  ['DUCKDB', 'DuckDB', 'org.duckdb.DuckDBDriver'],
  ['IOTDB', 'Apache IoTDB', 'org.apache.iotdb.jdbc.IoTDBDriver'],
  ['CLOUDBERRY', 'Apache Cloudberry', 'org.postgresql.Driver'],
  ['SELECTDB', 'SelectDB', 'com.mysql.cj.jdbc.Driver'],
  ['KWDB', 'KWDB', 'com.kaiwudb.Driver'],
  ['GOLDENDB', 'GoldenDB', 'com.mysql.cj.jdbc.Driver'],
  ['TDSQL', 'TDSQL', 'com.mysql.cj.jdbc.Driver'],
  ['POLARDB', 'PolarDB', 'com.mysql.cj.jdbc.Driver'],
  ['GREATSQL', 'GreatSQL', 'com.mysql.cj.jdbc.Driver'],
  ['QUESTDB', 'QuestDB', 'org.postgresql.Driver'],
  ['MANTICORE', 'Manticore Search', 'com.mysql.cj.jdbc.Driver'],
  ['TRINO', 'Trino', 'io.trino.jdbc.TrinoDriver'],
  ['SPARK', 'Apache Spark', 'org.apache.hive.jdbc.HiveDriver'],
  ['YUGABYTEDB', 'YugabyteDB', 'org.postgresql.Driver'],
  ['ALLOYDB', 'AlloyDB', 'org.postgresql.Driver'],
  ['SINGLESTORE', 'SingleStore', 'com.mysql.cj.jdbc.Driver'],
  ['SNOWFLAKE', 'Snowflake', 'net.snowflake.client.jdbc.SnowflakeDriver'],
  ['FIREBIRD', 'Firebird', 'org.firebirdsql.jdbc.FBDriver'],
  ['SYBASE', 'Sybase ASE', 'net.sourceforge.jtds.jdbc.Driver'],
  ['SAP_HANA', 'SAP HANA', 'com.sap.db.jdbc.Driver'],
  ['VERTICA', 'Vertica', 'com.vertica.jdbc.Driver'],
  ['TERADATA', 'Teradata', 'com.teradata.jdbc.TeraDriver'],
  ['EXASOL', 'Exasol', 'com.exasol.jdbc.EXADriver'],
  ['HIGHGO', 'HighGo', 'com.highgo.jdbc.Driver'],
  ['VASTBASE', 'Vastbase', 'cn.com.vastbase.Driver'],
  ['NEO4J', 'Neo4j', 'org.neo4j.jdbc.Neo4jDriver'],
  ['ORIENTDB', 'OrientDB', 'com.orientechnologies.orient.jdbc.OrientJdbcDriver'],
  ['CASSANDRA', 'Cassandra', 'com.ing.data.cassandra.jdbc.CassandraDriver'],
  ['DATABEND', 'Databend', 'com.databend.jdbc.DatabendDriver'],
  ['DATABRICKS', 'Databricks', 'com.databricks.client.jdbc.Driver'],
  ['YASHANDB', 'YashanDB', 'com.yashandb.jdbc.Driver'],
  ['IRIS', 'InterSystems IRIS', 'com.intersystems.jdbc.IRISDriver'],
  ['ACCESS', 'Microsoft Access', 'net.ucanaccess.jdbc.UcanaccessDriver'],
  ['ATHENA', 'Amazon Athena', 'com.amazon.athena.jdbc.AthenaDriver'],
  ['TIMESCALEDB', 'TimescaleDB', 'org.postgresql.Driver'],
  ['EDB', 'EDB Postgres Advanced Server', 'org.postgresql.Driver'],
  ['NEON', 'Neon', 'org.postgresql.Driver'],
  ['SUPABASE', 'Supabase', 'org.postgresql.Driver'],
  ['RISINGWAVE', 'RisingWave', 'org.postgresql.Driver'],
  ['MATERIALIZE', 'Materialize', 'org.postgresql.Driver'],
  ['CRATEDB', 'CrateDB', 'org.postgresql.Driver'],
  ['AURORA_POSTGRESQL', 'Amazon Aurora PostgreSQL', 'org.postgresql.Driver'],
  ['PERCONA', 'Percona Server for MySQL', 'com.mysql.cj.jdbc.Driver'],
  ['MATRIXONE', 'MatrixOne', 'com.mysql.cj.jdbc.Driver'],
  ['GREPTIMEDB', 'GreptimeDB', 'com.mysql.cj.jdbc.Driver'],
  ['AURORA_MYSQL', 'Amazon Aurora MySQL', 'com.mysql.cj.jdbc.Driver'],
  ['AZURE_SQL', 'Azure SQL Database', 'com.microsoft.sqlserver.jdbc.SQLServerDriver'],
  ['AZURE_SYNAPSE', 'Azure Synapse Analytics', 'com.microsoft.sqlserver.jdbc.SQLServerDriver'],
  ['BABELFISH', 'Babelfish for Aurora PostgreSQL', 'com.microsoft.sqlserver.jdbc.SQLServerDriver'],
  ['ORACLE_AUTONOMOUS', 'Oracle Autonomous Database', 'oracle.jdbc.OracleDriver'],
  ['SCYLLADB', 'ScyllaDB', 'com.ing.data.cassandra.jdbc.CassandraDriver'],
  ['KYUUBI', 'Apache Kyuubi', 'org.apache.hive.jdbc.HiveDriver'],
  ['STARBURST', 'Starburst Enterprise', 'io.trino.jdbc.TrinoDriver'],
  ['BYCONITY', 'ByConity', 'com.clickhouse.jdbc.ClickHouseDriver'],
  ['ZOOKEEPER', 'Apache ZooKeeper', ''],
  ['RABBITMQ', 'RabbitMQ', ''],
  ['ROCKETMQ', 'Apache RocketMQ', ''],
  ['PULSAR', 'Apache Pulsar', ''],
  ['QDRANT', 'Qdrant', ''],
  ['MILVUS', 'Milvus', ''],
  ['WEAVIATE', 'Weaviate', ''],
  ['CHROMA', 'ChromaDB', ''],
].map(([name, displayName, driverClass]) => ({ name, displayName, driverClass }))

const CATEGORY_BY_NAME: Readonly<Record<string, string>> = {
  MYSQL: 'relational', MARIADB: 'relational', POSTGRESQL: 'relational', GREENPLUM: 'analytics', OPENGAUSS: 'relational', KINGBASE: 'relational', KINGBASE_ES: 'relational', GAUSSDB: 'relational', SUNDB: 'relational', COCKROACHDB: 'relational', ORACLE: 'relational', DM: 'relational', GBASE8A: 'analytics', GBASE8S: 'relational', DB2: 'relational', INFORMIX: 'relational', SQLSERVER: 'relational', OCEANBASE: 'relational', OCEANBASE_ORACLE: 'relational', TIDB: 'relational', SELECTDB: 'analytics', GOLDENDB: 'relational', TDSQL: 'relational', POLARDB: 'relational', GREATSQL: 'relational', YUGABYTEDB: 'relational', ALLOYDB: 'relational', FIREBIRD: 'relational', SYBASE: 'relational', HIGHGO: 'relational', VASTBASE: 'relational', YASHANDB: 'relational', IRIS: 'relational', EDB: 'relational', NEON: 'relational', SUPABASE: 'relational', PERCONA: 'relational', AURORA_MYSQL: 'relational', AURORA_POSTGRESQL: 'relational', AZURE_SQL: 'relational', BABELFISH: 'relational', ORACLE_AUTONOMOUS: 'relational',
  REDSHIFT: 'analytics', HIVE: 'analytics', CLICKHOUSE: 'analytics', DORIS: 'analytics', STARROCKS: 'analytics', PRESTO: 'analytics', APACHE_KYLIN: 'analytics', BIGQUERY: 'analytics', CLOUDBERRY: 'analytics', MANTICORE: 'document-search', TRINO: 'analytics', SPARK: 'analytics', DATABEND: 'analytics', DATABRICKS: 'analytics', SINGLESTORE: 'analytics', SAP_HANA: 'analytics', SNOWFLAKE: 'analytics', VERTICA: 'analytics', TERADATA: 'analytics', EXASOL: 'analytics', ATHENA: 'analytics', RISINGWAVE: 'analytics', MATERIALIZE: 'analytics', CRATEDB: 'analytics', MATRIXONE: 'analytics', KYUUBI: 'analytics', STARBURST: 'analytics', BYCONITY: 'analytics', AZURE_SYNAPSE: 'analytics',
  SQLITE: 'embedded', H2: 'embedded', DUCKDB: 'embedded', ACCESS: 'embedded',
  ELASTICSEARCH: 'document-search', MONGODB: 'document-search', MONGODB_NATIVE: 'document-search', CASSANDRA: 'document-search', SCYLLADB: 'document-search',
  TDENGINE: 'timeseries', IOTDB: 'timeseries', QUESTDB: 'timeseries', TIMESCALEDB: 'timeseries', GREPTIMEDB: 'timeseries',
  KAFKA: 'mq', RABBITMQ: 'mq', ROCKETMQ: 'mq', PULSAR: 'mq',
  NEO4J: 'graph', ORIENTDB: 'graph',
  QDRANT: 'vector', MILVUS: 'vector', WEAVIATE: 'vector', CHROMA: 'vector',
  XUGUDB: 'relational', KWDB: 'timeseries', REDIS: 'other', ZOOKEEPER: 'other',
}

const PORT_BY_NAME: Readonly<Record<string, number>> = {
  MYSQL: 3306, MARIADB: 3306, POSTGRESQL: 5432, GREENPLUM: 5432, OPENGAUSS: 5432, KINGBASE: 54321, KINGBASE_ES: 54321, GAUSSDB: 5432, SUNDB: 5432, COCKROACHDB: 26257, REDSHIFT: 5439, ORACLE: 1521, DM: 5236, GBASE8A: 5258, GBASE8S: 9088, DB2: 50000, INFORMIX: 9088, SQLSERVER: 1433, SQLITE: 0, H2: 9092, HIVE: 10000, CLICKHOUSE: 8123, DORIS: 9030, STARROCKS: 9030, OCEANBASE: 2881, OCEANBASE_ORACLE: 2883, TIDB: 4000, PRESTO: 8080, APACHE_KYLIN: 7070, XUGUDB: 5138, BIGQUERY: 443, ELASTICSEARCH: 9200, TDENGINE: 6041, MONGODB: 27017, MONGODB_NATIVE: 27017, REDIS: 6379, KAFKA: 9092, DUCKDB: 0, IOTDB: 6667, CLOUDBERRY: 5432, SELECTDB: 9030, KWDB: 26257, GOLDENDB: 3306, TDSQL: 3306, POLARDB: 3306, GREATSQL: 3306, QUESTDB: 8812, MANTICORE: 9306, TRINO: 8080, SPARK: 10000, YUGABYTEDB: 5433, ALLOYDB: 5432, SINGLESTORE: 3306, SNOWFLAKE: 443, FIREBIRD: 3050, SYBASE: 5000, SAP_HANA: 30015, VERTICA: 5433, TERADATA: 1025, EXASOL: 8563, HIGHGO: 5866, VASTBASE: 5866, NEO4J: 7687, ORIENTDB: 2424, CASSANDRA: 9042, DATABEND: 8000, DATABRICKS: 443, YASHANDB: 1688, IRIS: 1972, ACCESS: 0, ATHENA: 443, TIMESCALEDB: 5432, EDB: 5444, NEON: 5432, SUPABASE: 5432, RISINGWAVE: 4566, MATERIALIZE: 6875, CRATEDB: 5432, AURORA_POSTGRESQL: 5432, PERCONA: 3306, MATRIXONE: 6001, GREPTIMEDB: 4002, AURORA_MYSQL: 3306, AZURE_SQL: 1433, AZURE_SYNAPSE: 1433, BABELFISH: 1433, ORACLE_AUTONOMOUS: 1522, SCYLLADB: 9042, KYUUBI: 10009, STARBURST: 8080, BYCONITY: 8123, ZOOKEEPER: 2181, RABBITMQ: 5672, ROCKETMQ: 9876, PULSAR: 8080, QDRANT: 6333, MILVUS: 19530, WEAVIATE: 8080, CHROMA: 8000,
}

const PREVIEW_BY_NAME: Readonly<Record<string, RegExp>> = {
  MYSQL: /^jdbc:mysql:\/\//, MARIADB: /^jdbc:mariadb:\/\//, POSTGRESQL: /^jdbc:postgresql:\/\//, GREENPLUM: /^jdbc:postgresql:\/\//, OPENGAUSS: /^jdbc:postgresql:\/\//, KINGBASE: /^jdbc:kingbase8:\/\//, KINGBASE_ES: /^jdbc:kingbase8:\/\//, GAUSSDB: /^jdbc:postgresql:\/\//, SUNDB: /^jdbc:postgresql:\/\//, COCKROACHDB: /^jdbc:postgresql:\/\//, REDSHIFT: /^jdbc:redshift:\/\//, ORACLE: /^jdbc:oracle:/, DM: /^jdbc:dm:\/\//, GBASE8A: /^jdbc:gbase:\/\//, GBASE8S: /^jdbc:gbasedbt-sqli:\/\//, DB2: /^jdbc:db2:\/\//, INFORMIX: /^jdbc:informix-sqli:\/\//, SQLSERVER: /^jdbc:sqlserver:\/\//, SQLITE: /^jdbc:sqlite:/, H2: /^jdbc:h2:/, HIVE: /^jdbc:hive2:\/\//, CLICKHOUSE: /^jdbc:clickhouse:\/\//, DORIS: /^jdbc:mysql:\/\//, STARROCKS: /^jdbc:mysql:\/\//, OCEANBASE: /^jdbc:mysql:\/\//, OCEANBASE_ORACLE: /^jdbc:oracle:/, TIDB: /^jdbc:mysql:\/\//, PRESTO: /^jdbc:presto:\/\//, APACHE_KYLIN: /^jdbc:kylin:\/\//, XUGUDB: /^jdbc:xugu:\/\//, BIGQUERY: /^jdbc:bigquery:/, ELASTICSEARCH: /^jdbc:es:\/\//, TDENGINE: /^jdbc:TAOS-RS:\/\//, MONGODB: /^jdbc:mongodb:\/\//, MONGODB_NATIVE: /^mongodb:\/\//, REDIS: /^redis:\/\//, KAFKA: /^kafka:\/\//, DUCKDB: /^jdbc:duckdb:/, IOTDB: /^jdbc:iotdb:\/\//, CLOUDBERRY: /^jdbc:postgresql:\/\//, SELECTDB: /^jdbc:mysql:\/\//, KWDB: /^jdbc:kaiwudb:\/\//, GOLDENDB: /^jdbc:mysql:\/\//, TDSQL: /^jdbc:mysql:\/\//, POLARDB: /^jdbc:mysql:\/\//, GREATSQL: /^jdbc:mysql:\/\//, QUESTDB: /^jdbc:postgresql:\/\//, MANTICORE: /^jdbc:mysql:\/\//, TRINO: /^jdbc:trino:\/\//, SPARK: /^jdbc:hive2:\/\//, YUGABYTEDB: /^jdbc:postgresql:\/\//, ALLOYDB: /^jdbc:postgresql:\/\//, SINGLESTORE: /^jdbc:mysql:\/\//, SNOWFLAKE: /^jdbc:snowflake:\/\//, FIREBIRD: /^jdbc:firebirdsql:\/\//, SYBASE: /^jdbc:jtds:sybase:\/\//, SAP_HANA: /^jdbc:sap:\/\//, VERTICA: /^jdbc:vertica:\/\//, TERADATA: /^jdbc:teradata:\/\//, EXASOL: /^jdbc:exa:/, HIGHGO: /^jdbc:postgresql:\/\//, VASTBASE: /^jdbc:postgresql:\/\//, NEO4J: /^jdbc:neo4j:\/\//, ORIENTDB: /^jdbc:orient:remote:/, CASSANDRA: /^jdbc:cassandra:\/\//, DATABEND: /^jdbc:databend:\/\//, DATABRICKS: /^jdbc:databricks:\/\/.*;httpPath=\//, YASHANDB: /^jdbc:yasdb:\/\//, IRIS: /^jdbc:IRIS:\/\//, ACCESS: /^jdbc:ucanaccess:\/\//, ATHENA: /^jdbc:athena:\/\//, TIMESCALEDB: /^jdbc:postgresql:\/\//, EDB: /^jdbc:postgresql:\/\//, NEON: /^jdbc:postgresql:\/\//, SUPABASE: /^jdbc:postgresql:\/\//, RISINGWAVE: /^jdbc:postgresql:\/\//, MATERIALIZE: /^jdbc:postgresql:\/\//, CRATEDB: /^jdbc:postgresql:\/\//, AURORA_POSTGRESQL: /^jdbc:postgresql:\/\//, PERCONA: /^jdbc:mysql:\/\//, MATRIXONE: /^jdbc:mysql:\/\//, GREPTIMEDB: /^jdbc:mysql:\/\//, AURORA_MYSQL: /^jdbc:mysql:\/\//, AZURE_SQL: /^jdbc:sqlserver:\/\//, AZURE_SYNAPSE: /^jdbc:sqlserver:\/\//, BABELFISH: /^jdbc:sqlserver:\/\//, ORACLE_AUTONOMOUS: /^jdbc:oracle:/, SCYLLADB: /^jdbc:cassandra:\/\//, KYUUBI: /^jdbc:hive2:\/\//, STARBURST: /^jdbc:trino:\/\//, BYCONITY: /^jdbc:clickhouse:\/\//, ZOOKEEPER: /^zookeeper:\/\//, RABBITMQ: /^amqp:\/\//, ROCKETMQ: /^rocketmq:\/\//, PULSAR: /^http:\/\//, QDRANT: /^http:\/\//, MILVUS: /^milvus:\/\//, WEAVIATE: /^http:\/\//, CHROMA: /^http:\/\//,
}

const FILE_TYPES = new Set(['SQLITE', 'DUCKDB', 'ACCESS'])
const HOSTLESS_TYPES = new Set(['BIGQUERY', 'KAFKA', 'PULSAR', 'ZOOKEEPER', 'RABBITMQ', 'ROCKETMQ', ...FILE_TYPES])

const MATRIX: readonly UiExpectation[] = DB_TYPES.map(type => ({
  name: type.name,
  displayName: type.displayName,
  category: CATEGORY_BY_NAME[type.name],
  port: PORT_BY_NAME[type.name],
  preview: PREVIEW_BY_NAME[type.name],
  hostVisible: !HOSTLESS_TYPES.has(type.name),
  filePathVisible: FILE_TYPES.has(type.name),
}))

function envelope(data: unknown, code = 200, message = 'success') {
  return { code, message, data, success: code === 200, timestamp: 1787184000000, traceId: 'all-db-ui-e2e' }
}

async function json(route: Route, data: unknown) {
  await route.fulfill({
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(envelope(data)),
  })
}

async function mockApi(page: Page, unexpected: string[]) {
  await page.addInitScript(() => {
    sessionStorage.setItem('session.localUnlocked', '1')
    localStorage.setItem('magicdb.release.lastCheckAt', String(Date.now()))
  })

  await page.route(/^https?:\/\/[^/]+\/api(?:\/|$)/, async route => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const key = `${method} ${url.pathname}${url.search}`

    if (key === 'GET /api/users/bootstrap') return json(route, { initialized: true, hasPassword: true, username: 'matrix-e2e', displayName: 'Matrix E2E', workspace: { id: 1, name: '本地工作区', type: 'local', memberCount: 1 } })
    if (key === 'GET /api/users/me') return json(route, { user: { id: 1, tenantId: 1, username: 'matrix-e2e', displayName: 'Matrix E2E', role: 'owner', hasPassword: true }, workspace: { id: 1, name: '本地工作区', type: 'local', memberCount: 1 } })
    if ((method === 'GET' || method === 'PUT') && url.pathname === '/api/settings' && (url.search === '?key=global' || url.search === '?key=shortcuts')) return json(route, '{}')
    if (key === 'GET /api/db-types/capabilities') return json(route, [])
    if (key === 'GET /api/datasource/list') return json(route, [])
    if (key === 'GET /api/db-types') return json(route, DB_TYPES)
    if (key === 'GET /api/drivers') {
      return json(route, DB_TYPES.map(type => ({
        id: type.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        name: type.displayName,
        disabled: false,
        availability: 'BUILT_IN',
        distribution: 'BUNDLED',
        runtimeKind: type.driverClass ? 'JDBC' : 'NATIVE',
        registryManaged: true,
        driverClass: type.driverClass,
        libraries: [],
      })))
    }
    if (method === 'GET' && (
      url.pathname === '/api/plugins/tools/catalog'
      || url.pathname === '/api/ssh-profiles'
      || url.pathname === '/api/notifications'
      || url.pathname === '/api/import/tasks'
      || url.pathname === '/api/drivers/download-tasks'
    )) return json(route, [])
    if (key === 'GET /api/system/instance') return json(route, { instanceId: 'all-db-ui-e2e', mode: 'local' })

    unexpected.push(key)
    await route.fulfill({ status: 501, contentType: 'application/json', body: JSON.stringify(envelope(null, 501, `未声明的 99 类型 UI API：${key}`)) })
  })
}

async function openDialog(page: Page) {
  await page.goto('/connections')
  await page.getByRole('button', { name: '新建连接', exact: true }).first().click()
  const dialog = page.locator('.conn-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.db-types-count')).toHaveText('99')
  return dialog
}

test('逐一选择 99 种数据库并核对分类、默认端口、核心字段和连接预览', async ({ page }) => {
  const unexpected: string[] = []
  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  page.on('pageerror', error => pageErrors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push(message.text())
  })
  await mockApi(page, unexpected)
  const dialog = await openDialog(page)

  expect(DB_TYPES).toHaveLength(99)
  expect(new Set(DB_TYPES.map(type => type.name)).size).toBe(99)
  const missingMatrix = MATRIX.filter(item => !item.category || !item.preview || !Number.isFinite(item.port))
  expect(missingMatrix, 'audit matrix entries without a declared expectation').toEqual([])

  for (const expected of MATRIX) {
    const selector = dialog.locator(`[data-db-type-name="${expected.name}"]`)
    await expect(selector, `${expected.name} selector`).toHaveCount(1)
    await expect(selector.locator('xpath=ancestor::section[1]'), `${expected.name} category`).toHaveAttribute('data-category', expected.category)
    const list = dialog.locator('.db-type-groups')
    await list.evaluate((element, name) => {
      const target = element.querySelector(`[data-db-type-name="${name}"]`)
      target?.scrollIntoView({ block: 'center' })
    }, expected.name)
    await selector.evaluate(element => (element as HTMLButtonElement).click())
    await expect(dialog.locator('.dlg-hd-sub'), `${expected.name} current type`).toContainText(expected.displayName)
    await expect(dialog.locator('.jdbc-input input'), `${expected.name} preview`).toHaveValue(expected.preview)

    const host = dialog.locator('.el-form-item').filter({ hasText: '主机' }).first()
    await expect(host, `${expected.name} host visibility`)[expected.hostVisible ? 'toBeVisible' : 'toBeHidden']()
    const filePath = dialog.locator('.el-form-item').filter({ hasText: '文件路径' }).first()
    await expect(filePath, `${expected.name} file path visibility`)[expected.filePathVisible ? 'toBeVisible' : 'toBeHidden']()

    if (expected.hostVisible) {
      await expect(dialog.locator('.inline-two-port input'), `${expected.name} port`).toHaveValue(String(expected.port))
    }
  }

  expect(unexpected).toEqual([])
  expect(pageErrors).toEqual([])
  expect(consoleErrors).toEqual([])
})

test.describe('连接对话框响应式布局', () => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 760, height: 700 }]) {
    test(`${viewport.width}x${viewport.height} 下正文可滚动且底部操作可见`, async ({ page }) => {
      const unexpected: string[] = []
      await page.setViewportSize(viewport)
      await mockApi(page, unexpected)
      const dialog = await openDialog(page)
      await dialog.locator('[data-db-type-name="RABBITMQ"]').click()

      const dialogBox = await dialog.boundingBox()
      const footerBox = await dialog.locator('.dlg-footer').boundingBox()
      expect(dialogBox).not.toBeNull()
      expect(footerBox).not.toBeNull()
      expect(dialogBox!.x).toBeGreaterThanOrEqual(0)
      expect(dialogBox!.x + dialogBox!.width).toBeLessThanOrEqual(viewport.width)
      expect(footerBox!.y + footerBox!.height).toBeLessThanOrEqual(viewport.height)
      await expect(dialog.getByRole('button', { name: '测试连接', exact: true })).toBeVisible()
      await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeVisible()

      const body = dialog.locator('.dialog-body')
      const bodyOverflow = await body.evaluate(element => getComputedStyle(element).overflowY)
      if (viewport.width <= 820) expect(['auto', 'scroll']).toContain(bodyOverflow)
      expect(unexpected).toEqual([])
    })
  }
})
