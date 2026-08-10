import { describe, it, expect } from 'vitest'
// @ts-expect-error CommonJS 模块无类型声明
import { buildBackendJvmArgs, SERIAL_GC_HEAP_CEILING_MB } from '../../electron/backendJvmArgs.cjs'

describe('buildBackendJvmArgs', () => {
  const projectDir = '/tmp/backend'

  it('总是带上 user.dir 与启动加速参数', () => {
    const args: string[] = buildBackendJvmArgs(projectDir, {})
    expect(args).toContain(`-Duser.dir=${projectDir}`)
    expect(args).toContain('-XX:TieredStopAtLevel=1')
    expect(args).toContain('-Dspring.jmx.enabled=false')
    expect(args).toContain('-Djava.awt.headless=true')
  })

  it('总是强制 file.encoding=UTF-8（中文用户名路径下避免 GBK 乱码）', () => {
    const withSettings: string[] = buildBackendJvmArgs(projectDir, { backendMaxHeapMb: 512 })
    const withoutSettings: string[] = buildBackendJvmArgs(projectDir)
    expect(withSettings).toContain('-Dfile.encoding=UTF-8')
    expect(withoutSettings).toContain('-Dfile.encoding=UTF-8')
  })

  it('未设置堆时不强制串行 GC（保留默认 G1，避免大默认堆 STW 风险）', () => {
    const args: string[] = buildBackendJvmArgs(projectDir, {})
    expect(args).not.toContain('-XX:+UseSerialGC')
    expect(args.some((a) => a.startsWith('-Xmx'))).toBe(false)
  })

  it('runtimeSettings 缺省时也不报错，且不强制串行 GC', () => {
    const args: string[] = buildBackendJvmArgs(projectDir)
    expect(args).toContain(`-Duser.dir=${projectDir}`)
    expect(args).not.toContain('-XX:+UseSerialGC')
  })

  it('显式配置小堆（<= 上限）设置 -Xmx 且用串行 GC', () => {
    const args: string[] = buildBackendJvmArgs(projectDir, { backendMaxHeapMb: 512 })
    expect(args).toContain('-Xmx512m')
    expect(args).toContain('-XX:+UseSerialGC')
  })

  it('恰好等于上限仍用串行 GC', () => {
    const args: string[] = buildBackendJvmArgs(projectDir, {
      backendMaxHeapMb: SERIAL_GC_HEAP_CEILING_MB,
    })
    expect(args).toContain(`-Xmx${SERIAL_GC_HEAP_CEILING_MB}m`)
    expect(args).toContain('-XX:+UseSerialGC')
  })

  it('大堆（> 上限）设置 -Xmx 但不强制串行 GC，交回默认 G1', () => {
    const args: string[] = buildBackendJvmArgs(projectDir, {
      backendMaxHeapMb: SERIAL_GC_HEAP_CEILING_MB + 1024,
    })
    expect(args).toContain(`-Xmx${SERIAL_GC_HEAP_CEILING_MB + 1024}m`)
    expect(args).not.toContain('-XX:+UseSerialGC')
  })

  it('-Xmx 排在 -Duser.dir 之前（保持原有顺序约定）', () => {
    const args: string[] = buildBackendJvmArgs(projectDir, { backendMaxHeapMb: 2048 })
    const xmxIdx = args.findIndex((a) => a.startsWith('-Xmx'))
    const userDirIdx = args.findIndex((a) => a.startsWith('-Duser.dir'))
    expect(xmxIdx).toBeGreaterThanOrEqual(0)
    expect(xmxIdx).toBeLessThan(userDirIdx)
  })
})
