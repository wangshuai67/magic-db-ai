import { describe, expect, it } from 'vitest'

// @ts-expect-error - CJS Electron 主进程模块，无类型声明
import { resolveJreDecision, normalizeJreArch, normalizeJreOs, formatJreDecisionError } from '../../../electron/jreLocator.cjs'

const candidate = (overrides: Record<string, unknown> = {}) => ({
  name: 'jre-arm64',
  dir: '/repo/jre-arm64',
  exists: true,
  arch: 'aarch64',
  os: 'Darwin',
  ...overrides,
})

describe('normalizeJreArch', () => {
  it('maps JRE release OS_ARCH values onto Node arch names', () => {
    expect(normalizeJreArch('x86_64')).toBe('x64')
    expect(normalizeJreArch('amd64')).toBe('x64')
    expect(normalizeJreArch('aarch64')).toBe('arm64')
    expect(normalizeJreArch('ARM64')).toBe('arm64')
    expect(normalizeJreArch('  x64 ')).toBe('x64')
  })

  it('returns null for unknown or empty values rather than guessing', () => {
    expect(normalizeJreArch('sparcv9')).toBeNull()
    expect(normalizeJreArch('')).toBeNull()
    expect(normalizeJreArch(null)).toBeNull()
  })
})

describe('normalizeJreOs', () => {
  it('maps OS_NAME values onto Node platform names', () => {
    expect(normalizeJreOs('Darwin')).toBe('darwin')
    expect(normalizeJreOs('Windows')).toBe('win32')
    expect(normalizeJreOs('Linux')).toBe('linux')
  })
})

describe('resolveJreDecision', () => {
  it('accepts a matching arch and os', () => {
    const decision = resolveJreDecision({
      targetPlatform: 'darwin',
      targetArch: 'arm64',
      expectedName: 'jre-arm64',
      candidate: candidate(),
      expectedOs: 'darwin',
    })
    expect(decision.status).toBe('ok')
    expect(decision.arch).toBe('arm64')
    expect(decision.os).toBe('darwin')
  })

  it('reports missing when the arch-specific directory is absent', () => {
    const decision = resolveJreDecision({
      targetPlatform: 'darwin',
      targetArch: 'arm64',
      expectedName: 'jre-arm64',
      candidate: candidate({ exists: false }),
      expectedOs: 'darwin',
    })
    expect(decision.status).toBe('missing')
    expect(decision.expectedName).toBe('jre-arm64')
  })

  // 这是历史事故的回归测试：x86_64 的 JRE 被打进 arm64 安装包，
  // 构建期无提示，用户侧 spawn 报 errno -86。
  it('rejects an x64 JRE staged for an arm64 build', () => {
    const decision = resolveJreDecision({
      targetPlatform: 'darwin',
      targetArch: 'arm64',
      expectedName: 'jre-arm64',
      candidate: candidate({ arch: 'x86_64' }),
      expectedOs: 'darwin',
    })
    expect(decision.status).toBe('arch-mismatch')
    expect(decision.actualArch).toBe('x64')
    expect(decision.targetArch).toBe('arm64')
  })

  it('rejects rather than gambles when the arch cannot be detected', () => {
    const decision = resolveJreDecision({
      targetPlatform: 'darwin',
      targetArch: 'arm64',
      expectedName: 'jre-arm64',
      candidate: candidate({ arch: null }),
      expectedOs: 'darwin',
    })
    expect(decision.status).toBe('arch-unknown')
  })

  // 交叉构建陷阱：架构对得上，但 JRE 是宿主平台的。
  it('rejects a darwin JRE when building for linux even if the arch matches', () => {
    const decision = resolveJreDecision({
      targetPlatform: 'linux',
      targetArch: 'x64',
      expectedName: 'jre-x64',
      candidate: candidate({ name: 'jre-x64', arch: 'x86_64', os: 'Darwin' }),
      expectedOs: 'linux',
    })
    expect(decision.status).toBe('os-mismatch')
    expect(decision.actualOs).toBe('darwin')
    expect(decision.expectedOs).toBe('linux')
  })

  it('does not block when os information is unavailable on either side', () => {
    const decision = resolveJreDecision({
      targetPlatform: 'darwin',
      targetArch: 'arm64',
      expectedName: 'jre-arm64',
      candidate: candidate({ os: null }),
      expectedOs: 'darwin',
    })
    expect(decision.status).toBe('ok')
  })
})

describe('formatJreDecisionError', () => {
  it('names the exact directory and the command to run when missing', () => {
    const message = formatJreDecisionError(
      { status: 'missing', expectedName: 'jre-arm64', targetArch: 'arm64' },
      'darwin',
    )
    expect(message).toContain('jre-arm64/')
    // 报错必须给出可直接执行的命令，而不是让人自己去查怎么准备 JRE。
    // 架构裸写：PowerShell 会吞掉独立的 "--"，`-- --arch arm64` 到 npm 手里
    // 变成 npm 自己的配置，脚本收不到，于是静默退回当前架构。
    expect(message).toContain('npm run jre:fetch -- arm64')
  })

  it('explains the runtime symptom for an arch mismatch', () => {
    const message = formatJreDecisionError(
      { status: 'arch-mismatch', expectedName: 'jre-arm64', targetArch: 'arm64', actualArch: 'x64' },
      'darwin',
    )
    expect(message).toContain('EBADARCH')
    expect(message).toContain('-86')
  })
})
