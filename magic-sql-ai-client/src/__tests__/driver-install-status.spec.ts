import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DriverInfo } from '../api/driver'

/**
 * useDriverInstallStatus 的针对性测试：
 * 覆盖「选定数据库类型 → 驱动安装状态」的判定链路，
 * 以及连接测试失败信息中驱动缺失类错误的识别。
 */

const getDriverListMock = vi.fn()
const getDbTypesMock = vi.fn()

vi.mock('../api/driver', () => ({
  getDriverList: (...args: unknown[]) => getDriverListMock(...args)
}))
vi.mock('../api/datasource', () => ({
  getDbTypes: (...args: unknown[]) => getDbTypesMock(...args)
}))

function makeDriver(partial: Partial<DriverInfo>): DriverInfo {
  return {
    id: 'hive',
    name: 'Hive',
    description: '',
    category: 'analytic',
    driverClass: 'org.apache.hive.jdbc.HiveDriver',
    sampleUrl: '',
    defaultPort: 10000,
    defaultDatabase: '',
    defaultUser: '',
    webUrl: '',
    icon: '',
    embedded: false,
    promoted: false,
    custom: false,
    libraries: [],
    connectionProperties: {},
    ...partial
  } as DriverInfo
}

function lib(status: 'installed' | 'available' | 'missing') {
  return { name: 'hive-jdbc.jar', type: 'jar' as const, version: '1.0', size: '1MB', status }
}

async function loadModule() {
  return import('../composables/useDriverInstallStatus')
}

beforeEach(() => {
  vi.resetModules()
  getDriverListMock.mockReset()
  getDbTypesMock.mockReset()
  getDbTypesMock.mockResolvedValue([
    { name: 'HIVE', displayName: 'Hive', driverClass: 'org.apache.hive.jdbc.HiveDriver' },
    { name: 'SPARK', displayName: 'Apache Spark', driverClass: 'org.apache.hive.jdbc.HiveDriver' },
    { name: 'MYSQL', displayName: 'MySQL', driverClass: 'com.mysql.cj.jdbc.Driver' },
    { name: 'MANTICORE', displayName: 'Manticore Search', driverClass: 'com.mysql.cj.jdbc.Driver' },
    { name: 'SCYLLADB', displayName: 'ScyllaDB', driverClass: 'com.ing.data.cassandra.jdbc.CassandraDriver' },
    { name: 'KAFKA', displayName: 'Kafka', driverClass: '' }
  ])
})

describe('findMissingDriverForDbType', () => {
  it('驱动库文件缺失时返回该驱动（Hive 未安装场景）', async () => {
    getDriverListMock.mockResolvedValue([makeDriver({ libraries: [lib('missing')] })])
    const mod = await loadModule()
    const missing = await mod.findMissingDriverForDbType('Hive')
    expect(missing?.id).toBe('hive')
  })

  it('只信任后端 availability，空 libraries 不再猜测为内置', async () => {
    getDriverListMock.mockResolvedValue([
      makeDriver({ id: 'hive', availability: 'INSTALLED', libraries: [lib('installed')] }),
      makeDriver({
        id: 'mysql', name: 'MySQL', driverClass: 'com.mysql.cj.jdbc.Driver',
        availability: 'UNKNOWN', libraries: []
      })
    ])
    const mod = await loadModule()
    expect(await mod.findMissingDriverForDbType('Hive')).toBeNull()
    expect((await mod.findMissingDriverForDbType('MySQL'))?.id).toBe('mysql')
  })

  it('bundled 的 BUILT_IN 显式状态视为内置可用', async () => {
    getDriverListMock.mockResolvedValue([
      makeDriver({
        id: 'mysql', name: 'MySQL', driverClass: 'com.mysql.cj.jdbc.Driver',
        distribution: 'BUNDLED', runtimeKind: 'JDBC', availability: 'BUILT_IN', libraries: []
      })
    ])
    const mod = await loadModule()
    expect(await mod.findMissingDriverForDbType('MySQL')).toBeNull()
  })

  it('后端 INSTALLED 状态（运行时已可用）不视为缺失', async () => {
    getDriverListMock.mockResolvedValue([makeDriver({ availability: 'INSTALLED', libraries: [lib('available')] })])
    const mod = await loadModule()
    expect(await mod.findMissingDriverForDbType('Hive')).toBeNull()
  })

  it('非 JDBC 类型（无对应驱动）返回 null，不触发告警', async () => {
    getDriverListMock.mockResolvedValue([makeDriver({})])
    const mod = await loadModule()
    expect(await mod.findMissingDriverForDbType('Kafka')).toBeNull()
  })

  it('已禁用的驱动不参与匹配', async () => {
    getDriverListMock.mockResolvedValue([makeDriver({ disabled: true, libraries: [lib('missing')] })])
    const mod = await loadModule()
    expect(await mod.findMissingDriverForDbType('Hive')).toBeNull()
  })
})

describe('findDriverForDbType 的匹配优先级', () => {
  it('/db-types 无该类型时按规范化名称兜底匹配驱动 key', async () => {
    getDriverListMock.mockResolvedValue([
      makeDriver({ id: 'sql-server', name: 'SQL Server', driverClass: 'com.microsoft.sqlserver.jdbc.SQLServerDriver' })
    ])
    const mod = await loadModule()
    const found = await mod.findDriverForDbType('SQL Server')
    expect(found?.id).toBe('sql-server')
  })

  it('共享 driverClass 时优先选择 /db-types.name 对应的精确 driver key', async () => {
    getDriverListMock.mockResolvedValue([
      makeDriver({ id: 'mysql', name: 'MySQL', driverClass: 'com.mysql.cj.jdbc.Driver', promoted: true, libraries: [lib('available')] }),
      makeDriver({ id: 'manticore', name: 'Manticore Search', driverClass: 'com.mysql.cj.jdbc.Driver', libraries: [lib('missing')] })
    ])
    const mod = await loadModule()
    expect((await mod.findDriverForDbType('Manticore Search'))?.id).toBe('manticore')
    expect((await mod.findMissingDriverForDbType('MANTICORE'))?.id).toBe('manticore')
  })

  it('ScyllaDB 使用已安装的 Cassandra 共享驱动状态', async () => {
    getDriverListMock.mockResolvedValue([
      makeDriver({
        id: 'cassandra',
        name: 'Cassandra',
        driverClass: 'com.ing.data.cassandra.jdbc.CassandraDriver',
        availability: 'INSTALLED',
        libraries: [lib('installed')]
      }),
      makeDriver({
        id: 'scylladb',
        name: 'ScyllaDB',
        driverClass: 'com.ing.data.cassandra.jdbc.CassandraDriver',
        availability: 'UNKNOWN',
        libraries: [lib('missing')]
      })
    ])
    const mod = await loadModule()
    expect((await mod.findDriverForDbType('SCYLLADB'))?.id).toBe('cassandra')
    expect((await mod.findDriverForDbType('ScyllaDB'))?.id).toBe('cassandra')
    expect(await mod.findMissingDriverForDbType('SCYLLADB')).toBeNull()
  })

  it('精确 driver key 缺失时才按共享 driverClass 兼容回退', async () => {
    getDriverListMock.mockResolvedValue([
      makeDriver({ id: 'hive-copy', custom: true, libraries: [lib('missing')] }),
      makeDriver({ id: 'hive', promoted: true, libraries: [lib('missing')] })
    ])
    const mod = await loadModule()
    const found = await mod.findDriverForDbType('Apache Spark')
    expect(found?.id).toBe('hive')
  })
})

describe('isDriverMissingError', () => {
  it('错误文本包含该类型 driverClass 时判定为驱动缺失', async () => {
    getDriverListMock.mockResolvedValue([])
    const mod = await loadModule()
    expect(await mod.isDriverMissingError('Hive', '连接测试失败: org.apache.hive.jdbc.HiveDriver')).toBe(true)
  })

  it('ClassNotFoundException / 驱动不存在 等明确信号直接判定', async () => {
    getDriverListMock.mockResolvedValue([])
    const mod = await loadModule()
    expect(await mod.isDriverMissingError('Hive', 'java.lang.ClassNotFoundException: foo.Bar')).toBe(true)
    expect(await mod.isDriverMissingError('Hive', '驱动不存在或已禁用: hive')).toBe(true)
  })

  it('网络等其他错误不误判', async () => {
    getDriverListMock.mockResolvedValue([])
    const mod = await loadModule()
    expect(await mod.isDriverMissingError('Hive', 'Connection refused: connect')).toBe(false)
    expect(await mod.isDriverMissingError('Hive', '')).toBe(false)
    expect(await mod.isDriverMissingError('Hive', undefined)).toBe(false)
  })
})

describe('驱动列表缓存', () => {
  it('多次检查只拉取一次，invalidate 后重新拉取', async () => {
    getDriverListMock.mockResolvedValue([makeDriver({ libraries: [lib('missing')] })])
    const mod = await loadModule()
    await mod.findMissingDriverForDbType('Hive')
    await mod.findMissingDriverForDbType('Hive')
    expect(getDriverListMock).toHaveBeenCalledTimes(1)
    mod.invalidateDriverStatusCache()
    await mod.findMissingDriverForDbType('Hive')
    expect(getDriverListMock).toHaveBeenCalledTimes(2)
  })
})
