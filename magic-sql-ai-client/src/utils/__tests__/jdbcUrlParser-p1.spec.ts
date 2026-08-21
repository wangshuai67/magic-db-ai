import { describe, expect, it } from 'vitest'
import { parseJdbcUrl } from '../jdbcUrlParser'

describe('parseJdbcUrl - P1 database matrix', () => {
  it.each([
    ['jdbc:iotdb://iotdb.example:6667/root.sg', 'Apache IoTDB', 'iotdb.example', 6667, 'root.sg'],
    ['jdbc:kaiwudb://kwdb.example:26257/defaultdb', 'KWDB', 'kwdb.example', 26257, 'defaultdb'],
  ])('parses dedicated protocol URL %s', (url, dbType, host, port, databaseName) => {
    expect(parseJdbcUrl(url)).toMatchObject({ dbType, host, port, databaseName })
  })

  it('keeps Trino separate from Presto and parses catalog/schema', () => {
    expect(parseJdbcUrl('jdbc:trino://trino.example:8080/hive/default')).toMatchObject({
      dbType: 'Trino',
      host: 'trino.example',
      port: 8080,
      databaseName: 'hive',
      schema: 'default',
    })
  })

  it('parses PostgreSQL-compatible URLs and exposes Cloudberry and QuestDB choices', () => {
    const parsed = parseJdbcUrl('jdbc:postgresql://pg.example:8812/qdb')
    expect(parsed).toMatchObject({
      dbType: 'PostgreSQL',
      host: 'pg.example',
      port: 8812,
      databaseName: 'qdb',
    })
    expect(parsed?.ambiguousDbTypes).toEqual(expect.arrayContaining([
      'Apache Cloudberry', 'QuestDB',
    ]))
  })

  it('exposes every MySQL-compatible P1 database choice', () => {
    const parsed = parseJdbcUrl('jdbc:mysql://mysql.example:9306/search')
    expect(parsed).toMatchObject({
      dbType: 'MySQL',
      host: 'mysql.example',
      port: 9306,
      databaseName: 'search',
    })
    expect(parsed?.ambiguousDbTypes).toEqual(expect.arrayContaining([
      'SelectDB', 'GoldenDB', 'TDSQL', 'PolarDB', 'GreatSQL', 'Manticore Search',
    ]))
  })

  it('exposes Apache Spark for the shared HiveServer2 protocol', () => {
    expect(parseJdbcUrl('jdbc:hive2://spark.example:10000/default')).toMatchObject({
      dbType: 'Hive',
      host: 'spark.example',
      port: 10000,
      databaseName: 'default',
      // hive2 是共用协议，后续接入的引擎（如 Apache Kyuubi）会继续加进候选，
      // 这里只断言 Spark 在列，不锁整个数组
      ambiguousDbTypes: expect.arrayContaining(['Hive', 'Apache Spark']),
    })
  })

  it('parses Spark Hive session SSL without contaminating the database path', () => {
    expect(parseJdbcUrl('jdbc:hive2://spark.example:10000/default;ssl=true?transportMode=http')).toMatchObject({
      dbType: 'Hive',
      host: 'spark.example',
      port: 10000,
      databaseName: 'default',
      ssl: true,
      extraParams: 'transportMode=http',
      ambiguousDbTypes: expect.arrayContaining(['Hive', 'Apache Spark']),
    })
  })

  it('retains existing Oracle ambiguity candidates', () => {
    // 同上：jdbc:oracle:thin:@ 也被 Oracle Autonomous Database 共用，
    // 断言存量候选没被新增项挤掉即可
    expect(parseJdbcUrl('jdbc:oracle:thin:@h:1521:orcl')?.ambiguousDbTypes).toEqual(
      expect.arrayContaining(['Oracle', 'OceanBase Oracle']),
    )
  })

  it('rejects unknown JDBC schemes instead of silently treating them as MySQL', () => {
    expect(parseJdbcUrl('jdbc:futuredb://future.example:15432/app')).toBeNull()
  })
})
