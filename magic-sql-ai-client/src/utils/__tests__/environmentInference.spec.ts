import { describe, it, expect } from 'vitest'
import {
  inferEnvironmentFromName,
  normalizeEnvironment,
  resolveEnvironment,
  ENVIRONMENT_OPTIONS
} from '../environmentInference'

describe('inferEnvironmentFromName', () => {
  it('识别生产环境', () => {
    expect(inferEnvironmentFromName('生产库')).toBe('PROD')
    expect(inferEnvironmentFromName('订单-生产')).toBe('PROD')
    expect(inferEnvironmentFromName('prod-mysql')).toBe('PROD')
    expect(inferEnvironmentFromName('PRODUCTION')).toBe('PROD')
    expect(inferEnvironmentFromName('线上主站')).toBe('PROD')
    expect(inferEnvironmentFromName('正式环境')).toBe('PROD')
    expect(inferEnvironmentFromName('live-cluster')).toBe('PROD')
  })

  it('预发/类生产不能误判为生产', () => {
    expect(inferEnvironmentFromName('预发布')).toBe('STAGING')
    expect(inferEnvironmentFromName('准生产')).toBe('STAGING')
    expect(inferEnvironmentFromName('类生产环境')).toBe('STAGING')
    expect(inferEnvironmentFromName('pre-prod')).toBe('STAGING')
    expect(inferEnvironmentFromName('preprod-01')).toBe('STAGING')
    expect(inferEnvironmentFromName('staging')).toBe('STAGING')
    expect(inferEnvironmentFromName('灰度集群')).toBe('STAGING')
  })

  it('识别 UAT 与 SIT', () => {
    expect(inferEnvironmentFromName('uat-db')).toBe('UAT')
    expect(inferEnvironmentFromName('验收环境')).toBe('UAT')
    expect(inferEnvironmentFromName('sit-01')).toBe('SIT')
    expect(inferEnvironmentFromName('集成测试环境')).toBe('SIT')
  })

  it('识别开发环境', () => {
    expect(inferEnvironmentFromName('开发库')).toBe('DEV')
    expect(inferEnvironmentFromName('dev-mysql')).toBe('DEV')
    expect(inferEnvironmentFromName('本地 H2')).toBe('DEV')
    expect(inferEnvironmentFromName('沙箱')).toBe('DEV')
    expect(inferEnvironmentFromName('localhost')).toBe('DEV')
    expect(inferEnvironmentFromName('sandbox-pg')).toBe('DEV')
  })

  it('识别测试环境', () => {
    expect(inferEnvironmentFromName('测试库')).toBe('TEST')
    expect(inferEnvironmentFromName('test-mysql')).toBe('TEST')
    expect(inferEnvironmentFromName('QA 环境')).toBe('TEST')
  })

  it('主从角色词在无显式环境词时判为生产', () => {
    expect(inferEnvironmentFromName('订单主库')).toBe('PROD')
    expect(inferEnvironmentFromName('order-master')).toBe('PROD')
    expect(inferEnvironmentFromName('order-primary')).toBe('PROD')
    expect(inferEnvironmentFromName('用户从库')).toBe('PROD')
    expect(inferEnvironmentFromName('user-replica')).toBe('PROD')
    expect(inferEnvironmentFromName('user-slave-2')).toBe('PROD')
    expect(inferEnvironmentFromName('只读库')).toBe('PROD')
    expect(inferEnvironmentFromName('备库-02')).toBe('PROD')
    expect(inferEnvironmentFromName('standby-node')).toBe('PROD')
  })

  it('显式环境词优先于角色词', () => {
    // 关键回归：测试环境的主库不能被判成生产
    expect(inferEnvironmentFromName('测试主库')).toBe('TEST')
    expect(inferEnvironmentFromName('dev-master')).toBe('DEV')
    expect(inferEnvironmentFromName('uat-replica')).toBe('UAT')
    expect(inferEnvironmentFromName('staging-slave')).toBe('STAGING')
    expect(inferEnvironmentFromName('test-primary-01')).toBe('TEST')
  })

  it('识别数据仓库/分析库', () => {
    expect(inferEnvironmentFromName('数据仓库')).toBe('STAGING')
    expect(inferEnvironmentFromName('数仓')).toBe('STAGING')
    expect(inferEnvironmentFromName('分析库')).toBe('STAGING')
    expect(inferEnvironmentFromName('ods-layer')).toBe('STAGING')
    expect(inferEnvironmentFromName('warehouse')).toBe('STAGING')
  })

  it('无法判定时回退到 TEST', () => {
    expect(inferEnvironmentFromName('')).toBe('TEST')
    expect(inferEnvironmentFromName('   ')).toBe('TEST')
    expect(inferEnvironmentFromName('mysql-01')).toBe('TEST')
    expect(inferEnvironmentFromName('随便起的名字')).toBe('TEST')
    // @ts-expect-error 校验非字符串入参不抛异常
    expect(inferEnvironmentFromName(null)).toBe('TEST')
    // @ts-expect-error 校验非字符串入参不抛异常
    expect(inferEnvironmentFromName(undefined)).toBe('TEST')
  })

  it('英文缩写使用词边界，避免子串误命中', () => {
    // "produce" 含 prod 子串，但按词边界不应命中 PROD
    expect(inferEnvironmentFromName('produce_report')).toBe('TEST')
    // "device" 含 dev 子串
    expect(inferEnvironmentFromName('device_registry')).toBe('TEST')
    // "latest" 含 test 子串
    expect(inferEnvironmentFromName('latest_snapshot')).toBe('TEST')
  })
})

describe('normalizeEnvironment', () => {
  it('接受合法值并统一为大写', () => {
    expect(normalizeEnvironment('prod')).toBe('PROD')
    expect(normalizeEnvironment('PROD')).toBe('PROD')
    expect(normalizeEnvironment(' staging ')).toBe('STAGING')
    for (const env of ENVIRONMENT_OPTIONS) {
      expect(normalizeEnvironment(env)).toBe(env)
    }
  })

  it('非法值返回 undefined', () => {
    expect(normalizeEnvironment('')).toBeUndefined()
    expect(normalizeEnvironment(null)).toBeUndefined()
    expect(normalizeEnvironment(undefined)).toBeUndefined()
    expect(normalizeEnvironment('PRODUCTION')).toBeUndefined()
    expect(normalizeEnvironment(123)).toBeUndefined()
  })
})

describe('resolveEnvironment', () => {
  it('优先使用显式字段', () => {
    expect(resolveEnvironment('DEV', '生产库')).toBe('DEV')
    expect(resolveEnvironment('prod', '测试库')).toBe('PROD')
  })

  it('显式字段缺失或非法时回退到名称推断', () => {
    expect(resolveEnvironment(null, '生产库')).toBe('PROD')
    expect(resolveEnvironment('', 'dev-mysql')).toBe('DEV')
    expect(resolveEnvironment('BOGUS', '测试主库')).toBe('TEST')
  })
})
