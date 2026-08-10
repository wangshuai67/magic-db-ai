import { describe, expect, it } from 'vitest'

// @ts-expect-error - CJS Electron 主进程模块，无类型声明
import { resolveJavaDecision } from '../../../electron/javaResolver.cjs'

const packaged = (overrides: Record<string, unknown> = {}) => ({
  isDev: false,
  bundledJavaPath: '/app/Contents/Resources/jre/bin/java',
  expectedBundledJavaPath: '/app/Contents/Resources/jre/bin/java',
  bundledJreDir: '/app/Contents/Resources/jre',
  bundledJavaArch: 'arm64',
  processArch: 'arm64',
  ...overrides,
})

describe('resolveJavaDecision arch verification', () => {
  it('accepts a bundled JRE matching the host arch', () => {
    const decision = resolveJavaDecision(packaged())
    expect(decision.source).toBe('bundled')
    expect(decision.javaPath).toBe('/app/Contents/Resources/jre/bin/java')
  })

  // 回归：架构错配时 spawn 抛 errno -86，Node 报成 "Unknown system error -86"。
  // 预检必须先拦下来，换成能读懂的错误。
  it('refuses to spawn an x64 JRE on an arm64 host', () => {
    const decision = resolveJavaDecision(packaged({ bundledJavaArch: 'x64', processArch: 'arm64' }))
    expect(decision.source).toBe('arch-mismatch')
    expect(decision.javaPath).toBeNull()
    expect(decision.error.code).toBe('BUNDLED_JAVA_ARCH_MISMATCH')
    expect(decision.error.bundledJavaArch).toBe('x64')
    expect(decision.error.processArch).toBe('arm64')
  })

  it('refuses an arm64 JRE on an x64 host', () => {
    const decision = resolveJavaDecision(packaged({ bundledJavaArch: 'arm64', processArch: 'x64' }))
    expect(decision.source).toBe('arch-mismatch')
  })

  // 运行时保持宽松：探测能力不足不该误杀一个可能正常的 JRE，
  // 构建期的 stage-jre 已经把"架构未知"挡住了。
  it('does not block startup when the bundled arch cannot be detected', () => {
    const decision = resolveJavaDecision(packaged({ bundledJavaArch: null }))
    expect(decision.source).toBe('bundled')
  })

  it('still reports missing before considering arch', () => {
    const decision = resolveJavaDecision(packaged({ bundledJavaPath: null, bundledJavaArch: 'x64' }))
    expect(decision.source).toBe('missing')
    expect(decision.error.code).toBe('BUNDLED_JAVA_MISSING')
  })

  it('never applies arch checks in dev mode (system java from PATH)', () => {
    const decision = resolveJavaDecision(packaged({ isDev: true, bundledJavaArch: 'x64', processArch: 'arm64' }))
    expect(decision.source).toBe('system')
    expect(decision.javaPath).toBe('java')
  })
})
