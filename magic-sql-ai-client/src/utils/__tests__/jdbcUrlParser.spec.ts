import { describe, it, expect } from 'vitest'
import { parseJdbcUrl, SUB_PROTOCOL_AMBIGUOUS } from '../jdbcUrlParser'

describe('parseJdbcUrl - 无效输入', () => {
  it('空串与非 URL 返回 null', () => {
    expect(parseJdbcUrl('')).toBeNull()
    expect(parseJdbcUrl('   ')).toBeNull()
    expect(parseJdbcUrl('not a url')).toBeNull()
    expect(parseJdbcUrl('http://example.com')).toBeNull()
    expect(parseJdbcUrl('jdbc:')).toBeNull()
  })

  it('未知原生 scheme 返回 null', () => {
    expect(parseJdbcUrl('ftp://host:21/x')).toBeNull()
  })
})

describe('parseJdbcUrl - MySQL 系', () => {
  it('MySQL 基础 URL', () => {
    const r = parseJdbcUrl('jdbc:mysql://192.0.2.37:3306/mydb')!
    expect(r.dbType).toBe('MySQL')
    expect(r.host).toBe('192.0.2.37')
    expect(r.port).toBe(3306)
    expect(r.databaseName).toBe('mydb')
  })

  it('MySQL 带参数，识别 user/password/ssl，其余进 extraParams', () => {
    const r = parseJdbcUrl(
      'jdbc:mysql://localhost:3306/mydb?user=root&password=p%40ss&useSSL=true&serverTimezone=Asia/Shanghai'
    )!
    expect(r.username).toBe('root')
    expect(r.password).toBe('p%40ss')
    expect(r.ssl).toBe(true)
    expect(r.extraParams).toBe('serverTimezone=Asia/Shanghai')
  })

  it('MariaDB 大小写必须与 dbType 列表一致（回归）', () => {
    // 旧实现返回 'Mariadb'，与 DB_PRESETS 的 'MariaDB' 不匹配，导致导入后类型丢失
    const r = parseJdbcUrl('jdbc:mariadb://localhost:3306/db')!
    expect(r.dbType).toBe('MariaDB')
  })

  it('无端口时 port 为 undefined', () => {
    const r = parseJdbcUrl('jdbc:mysql://localhost/mydb')!
    expect(r.host).toBe('localhost')
    expect(r.port).toBeUndefined()
  })

  it('无数据库名', () => {
    const r = parseJdbcUrl('jdbc:mysql://localhost:3306')!
    expect(r.host).toBe('localhost')
    expect(r.port).toBe(3306)
    expect(r.databaseName).toBeUndefined()
  })
})

describe('parseJdbcUrl - PostgreSQL 系', () => {
  it('PostgreSQL 与 postgres 别名', () => {
    expect(parseJdbcUrl('jdbc:postgresql://h:5432/db')!.dbType).toBe('PostgreSQL')
    expect(parseJdbcUrl('jdbc:postgres://h:5432/db')!.dbType).toBe('PostgreSQL')
  })

  it('识别 currentSchema', () => {
    const r = parseJdbcUrl('jdbc:postgresql://h:5432/db?currentSchema=myschema')!
    expect(r.schema).toBe('myschema')
  })

  it('Kingbase / GBase8a / DM / xuguDB / Apache Kylin', () => {
    expect(parseJdbcUrl('jdbc:kingbase8://h:54321/db')!.dbType).toBe('Kingbase')
    expect(parseJdbcUrl('jdbc:gbase://h:5258/db')!.dbType).toBe('GBase8a')
    expect(parseJdbcUrl('jdbc:dm://h:5236/db')!.dbType).toBe('DM')
    expect(parseJdbcUrl('jdbc:xugu://h:5138/db')!.dbType).toBe('xuguDB')
    expect(parseJdbcUrl('jdbc:kylin://h:7070/proj')!.dbType).toBe('Apache Kylin')
  })
})

describe('parseJdbcUrl - Oracle', () => {
  it('service name 形式', () => {
    const r = parseJdbcUrl('jdbc:oracle:thin:@//198.51.100.10:1521/ORCLPDB')!
    expect(r.dbType).toBe('Oracle')
    expect(r.host).toBe('198.51.100.10')
    expect(r.port).toBe(1521)
    expect(r.serviceName).toBe('ORCLPDB')
    expect(r.oracleDriver).toBe('thin')
  })

  it('SID 形式', () => {
    const r = parseJdbcUrl('jdbc:oracle:thin:@198.51.100.10:1521:orcl')!
    expect(r.host).toBe('198.51.100.10')
    expect(r.port).toBe(1521)
    expect(r.sid).toBe('orcl')
    expect(r.serviceName).toBeUndefined()
  })

  it('oci 驱动', () => {
    const r = parseJdbcUrl('jdbc:oracle:oci:@//h:1521/svc')!
    expect(r.oracleDriver).toBe('oci')
  })

  it('仅 host:port', () => {
    const r = parseJdbcUrl('jdbc:oracle:thin:@h:1521')!
    expect(r.host).toBe('h')
    expect(r.port).toBe(1521)
    expect(r.sid).toBeUndefined()
  })
})

describe('parseJdbcUrl - SQL Server', () => {
  it('标准形式解析 databaseName 与 encrypt', () => {
    const r = parseJdbcUrl('jdbc:sqlserver://203.0.113.11:1433;databaseName=master;encrypt=true')!
    expect(r.dbType).toBe('SQL Server')
    expect(r.host).toBe('203.0.113.11')
    expect(r.port).toBe(1433)
    expect(r.databaseName).toBe('master')
    expect(r.ssl).toBe(true)
  })

  it('命名实例（回归：旧实现把实例名并进 host）', () => {
    const r = parseJdbcUrl('jdbc:sqlserver://myhost\\SQLEXPRESS:1433;databaseName=db')!
    expect(r.host).toBe('myhost')
    expect(r.instanceName).toBe('SQLEXPRESS')
    expect(r.port).toBe(1433)
    expect(r.databaseName).toBe('db')
  })

  it('未识别的分号参数保留在 extraParams', () => {
    const r = parseJdbcUrl('jdbc:sqlserver://h:1433;databaseName=db;trustServerCertificate=true')!
    expect(r.extraParams).toBe('trustServerCertificate=true')
  })

  it('jtds 别名', () => {
    expect(parseJdbcUrl('jdbc:jtds:sqlserver://h:1433/db')!.dbType).toBe('SQL Server')
  })
})

describe('parseJdbcUrl - 文件型数据库', () => {
  it('SQLite', () => {
    const r = parseJdbcUrl('jdbc:sqlite:/data/app.db')!
    expect(r.dbType).toBe('SQLite')
    expect(r.filePath).toBe('/data/app.db')
  })

  it('DuckDB', () => {
    const r = parseJdbcUrl('jdbc:duckdb:C:/tmp/my.duckdb')!
    expect(r.dbType).toBe('DuckDB')
    expect(r.filePath).toBe('C:/tmp/my.duckdb')
  })
})

describe('parseJdbcUrl - H2 三种模式', () => {
  it('server 模式', () => {
    const r = parseJdbcUrl('jdbc:h2:tcp://localhost:9092/~/test')!
    expect(r.dbType).toBe('H2')
    expect(r.h2Mode).toBe('server')
    expect(r.host).toBe('localhost')
    expect(r.port).toBe(9092)
    expect(r.databaseName).toBe('~/test')
  })

  it('memory 模式（回归：旧实现落到 filePath）', () => {
    const r = parseJdbcUrl('jdbc:h2:mem:testdb;DB_CLOSE_DELAY=-1')!
    expect(r.h2Mode).toBe('memory')
    expect(r.databaseName).toBe('testdb')
    expect(r.extraParams).toBe('DB_CLOSE_DELAY=-1')
    expect(r.filePath).toBeUndefined()
  })

  it('file 模式', () => {
    const r = parseJdbcUrl('jdbc:h2:file:./data/mydb')!
    expect(r.h2Mode).toBe('file')
    expect(r.filePath).toBe('./data/mydb')
  })

  it('ssl server 模式', () => {
    const r = parseJdbcUrl('jdbc:h2:ssl://h:9092/db')!
    expect(r.h2Mode).toBe('server')
    expect(r.ssl).toBe(true)
  })
})

describe('parseJdbcUrl - ClickHouse', () => {
  it('解析 protocol 参数', () => {
    const r = parseJdbcUrl('jdbc:clickhouse://192.0.2.232:8123/default?protocol=http&ssl=false')!
    expect(r.dbType).toBe('ClickHouse')
    expect(r.databaseName).toBe('default')
    expect(r.clickhouseProtocol).toBe('http')
    expect(r.ssl).toBe(false)
  })

  it('ch 别名', () => {
    expect(parseJdbcUrl('jdbc:ch://h:8123/default')!.dbType).toBe('ClickHouse')
  })
})

describe('parseJdbcUrl - Informix 系', () => {
  it('GBase8s 带 INFORMIXSERVER', () => {
    const r = parseJdbcUrl('jdbc:gbasedbt-sqli://h:9088/mydb:INFORMIXSERVER=myserver')!
    expect(r.dbType).toBe('GBase8s')
    expect(r.host).toBe('h')
    expect(r.port).toBe(9088)
    expect(r.databaseName).toBe('mydb')
    expect(r.extraParams).toBe('INFORMIXSERVER=myserver')
  })

  it('Informix', () => {
    const r = parseJdbcUrl('jdbc:informix-sqli://h:9088/mydb:INFORMIXSERVER=ol_srv')!
    expect(r.dbType).toBe('Informix')
    expect(r.databaseName).toBe('mydb')
  })
})

describe('parseJdbcUrl - MongoDB', () => {
  it('JDBC 形式识别 authSource', () => {
    const r = parseJdbcUrl('jdbc:mongodb://h:27017/mydb?authSource=admin')!
    expect(r.dbType).toBe('MongoDB')
    expect(r.databaseName).toBe('mydb')
    expect(r.authDatabase).toBe('admin')
  })

  it('原生 mongodb:// 判为 MongoDB Native', () => {
    const r = parseJdbcUrl('mongodb://h:27017/mydb?authSource=admin')!
    expect(r.dbType).toBe('MongoDB Native')
  })

  it('原生形式解析 userinfo', () => {
    const r = parseJdbcUrl('mongodb://root:secret@h:27017/mydb')!
    expect(r.username).toBe('root')
    expect(r.password).toBe('secret')
    expect(r.host).toBe('h')
    expect(r.port).toBe(27017)
    expect(r.databaseName).toBe('mydb')
  })

  it('mongodb+srv 标记 srv=true', () => {
    const r = parseJdbcUrl('mongodb+srv://cluster0.example.com/mydb')!
    expect(r.extraParams).toContain('srv=true')
  })
})

describe('parseJdbcUrl - Redis 三种模式', () => {
  it('standalone 解析 db 序号', () => {
    const r = parseJdbcUrl('redis://127.0.0.1:6379/3')!
    expect(r.dbType).toBe('Redis')
    expect(r.redisMode).toBe('standalone')
    expect(r.host).toBe('127.0.0.1')
    expect(r.port).toBe(6379)
    expect(r.redisDatabase).toBe(3)
  })

  it('sentinel 解析 master 与节点列表', () => {
    const r = parseJdbcUrl('redis-sentinel://mymaster@h1:26379,h2:26379?db=1')!
    expect(r.redisMode).toBe('sentinel')
    expect(r.redisSentinelMaster).toBe('mymaster')
    expect(r.redisSentinelNodes).toBe('h1:26379,h2:26379')
    expect(r.redisDatabase).toBe(1)
  })

  it('cluster 解析节点列表', () => {
    const r = parseJdbcUrl('redis-cluster://h1:7000,h2:7001?db=0')!
    expect(r.redisMode).toBe('cluster')
    expect(r.redisClusterNodes).toBe('h1:7000,h2:7001')
    expect(r.host).toBe('h1')
    expect(r.port).toBe(7000)
  })
})

describe('parseJdbcUrl - Kafka / BigQuery / Presto', () => {
  it('Kafka bootstrap servers', () => {
    const r = parseJdbcUrl('kafka://b1:9092,b2:9092')!
    expect(r.dbType).toBe('Kafka')
    expect(r.kafkaBootstrapServers).toBe('b1:9092,b2:9092')
    expect(r.host).toBe('b1')
    expect(r.port).toBe(9092)
  })

  it('BigQuery ProjectId 与 DefaultDataset', () => {
    const r = parseJdbcUrl(
      'jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=my-proj;DefaultDataset=ds1'
    )!
    expect(r.dbType).toBe('BigQuery')
    expect(r.databaseName).toBe('my-proj')
    expect(r.bigQueryDataset).toBe('ds1')
  })

  it('BigQuery 大小写不敏感地解析 ADC 认证', () => {
    const r = parseJdbcUrl(
      'jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;projectid=adc-proj;defaultdataset=analytics;oauthtype=3'
    )!
    expect(r.databaseName).toBe('adc-proj')
    expect(r.bigQueryDataset).toBe('analytics')
    expect(r.bigQueryAuthMode).toBe('adc')
    expect(r.extraParams).toBeUndefined()
  })

  it('BigQuery 解析 service account Windows 私钥路径，不误判为 raw key', () => {
    const r = parseJdbcUrl(
      'jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=svc-proj;OAuthType=0;OAuthPvtKeyPath=C:\\keys\\service-account.json'
    )!
    expect(r.bigQueryAuthMode).toBe('service-account')
    expect(r.bigQueryServiceAccountKeyPath).toBe('C:\\keys\\service-account.json')
    expect(r.extraParams).toBeUndefined()
  })

  it('BigQuery 未知属性按原顺序保留到 extraParams', () => {
    const r = parseJdbcUrl(
      'jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=my-proj;CustomFlag=one;MixedCase=value;NoValue'
    )!
    expect(r.databaseName).toBe('my-proj')
    expect(r.extraParams).toBe('CustomFlag=one;MixedCase=value;NoValue')
  })

  it('BigQuery 兼容旧 endpoint 后的分号属性', () => {
    const r = parseJdbcUrl(
      'jdbc:bigquery://https://www.googleapis.com:443;ProjectId=legacy-proj;DefaultDataset=legacy_ds;OAuthType=3'
    )!
    expect(r.databaseName).toBe('legacy-proj')
    expect(r.bigQueryDataset).toBe('legacy_ds')
    expect(r.bigQueryAuthMode).toBe('adc')
  })

  it('Presto catalog/schema', () => {
    const r = parseJdbcUrl('jdbc:presto://h:8080/hive/default')!
    expect(r.dbType).toBe('Presto')
    expect(r.databaseName).toBe('hive')
    expect(r.schema).toBe('default')
  })

  it('Trino 使用独立数据库类型', () => {
    expect(parseJdbcUrl('jdbc:trino://h:8080/hive')!.dbType).toBe('Trino')
  })
})

describe('parseJdbcUrl - 其它类型', () => {
  it('Hive / DB2 / Redshift / TDengine / Elasticsearch', () => {
    expect(parseJdbcUrl('jdbc:hive2://h:10000/default')!.dbType).toBe('Hive')
    expect(parseJdbcUrl('jdbc:db2://h:50000/sample')!.dbType).toBe('DB2')
    expect(parseJdbcUrl('jdbc:redshift://h:5439/dev')!.dbType).toBe('Redshift')
    expect(parseJdbcUrl('jdbc:TAOS-RS://h:6041/log')!.dbType).toBe('TDengine')
    expect(parseJdbcUrl('jdbc:es://h:9200')!.dbType).toBe('Elasticsearch')
  })

  it('未知 jdbc 子协议直接拒绝，禁止上层按默认数据库保存', () => {
    expect(parseJdbcUrl('jdbc:unknowndb://h:1234/db')).toBeNull()
  })
})

describe('parseJdbcUrl - IPv6', () => {
  it('通用 URL 支持 IPv6 字面量（回归：旧实现 host 正则拒绝冒号）', () => {
    const r = parseJdbcUrl('jdbc:mysql://[2001:db8::1]:3306/mydb')!
    expect(r.host).toBe('[2001:db8::1]')
    expect(r.port).toBe(3306)
    expect(r.databaseName).toBe('mydb')
  })

  it('PostgreSQL IPv6 回环', () => {
    const r = parseJdbcUrl('jdbc:postgresql://[::1]:5432/postgres')!
    expect(r.host).toBe('[::1]')
    expect(r.port).toBe(5432)
  })

  it('Oracle service 形式支持 IPv6', () => {
    const r = parseJdbcUrl('jdbc:oracle:thin:@//[2001:db8::1]:1521/ORCL')!
    expect(r.host).toBe('[2001:db8::1]')
    expect(r.serviceName).toBe('ORCL')
  })

  it('Oracle SID 形式支持 IPv6', () => {
    const r = parseJdbcUrl('jdbc:oracle:thin:@[::1]:1521:orcl')!
    expect(r.host).toBe('[::1]')
    expect(r.sid).toBe('orcl')
  })
})

describe('SUB_PROTOCOL_AMBIGUOUS', () => {
  it('记录共用子协议的候选类型', () => {
    expect(SUB_PROTOCOL_AMBIGUOUS.mysql).toContain('TiDB')
    expect(SUB_PROTOCOL_AMBIGUOUS.mysql).toContain('StarRocks')
    expect(SUB_PROTOCOL_AMBIGUOUS.postgresql).toContain('openGauss')
    expect(SUB_PROTOCOL_AMBIGUOUS.oracle).toContain('OceanBase Oracle')
  })
})
