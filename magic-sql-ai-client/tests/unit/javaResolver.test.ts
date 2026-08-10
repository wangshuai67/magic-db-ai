import { describe, it, expect } from 'vitest'
// @ts-expect-error CommonJS 模块无类型声明
import { resolveJavaDecision } from '../../electron/javaResolver.cjs'

describe('resolveJavaDecision', () => {
  it('开发模式：返回系统 java（允许系统 PATH）', () => {
    const decision = resolveJavaDecision({
      isDev: true,
      bundledJavaPath: null,
      expectedBundledJavaPath: null,
      bundledJreDir: null,
    })
    expect(decision.source).toBe('system')
    expect(decision.javaPath).toBe('java')
  })

  it('开发模式：即使存在内嵌 java 也走系统 java', () => {
    const decision = resolveJavaDecision({
      isDev: true,
      bundledJavaPath: '/opt/app/jre/bin/java',
      expectedBundledJavaPath: '/opt/app/jre/bin/java',
      bundledJreDir: '/opt/app/jre',
    })
    expect(decision.source).toBe('system')
    expect(decision.javaPath).toBe('java')
  })

  it('打包模式：找到内嵌 java → 使用内嵌路径', () => {
    const bundled = '/opt/app/resources/jre/bin/java'
    const decision = resolveJavaDecision({
      isDev: false,
      bundledJavaPath: bundled,
      expectedBundledJavaPath: bundled,
      bundledJreDir: '/opt/app/resources/jre',
    })
    expect(decision.source).toBe('bundled')
    expect(decision.javaPath).toBe(bundled)
  })

  it('打包模式：内嵌 java 缺失 → 明确失败，绝不回退系统 java', () => {
    const decision = resolveJavaDecision({
      isDev: false,
      bundledJavaPath: null,
      expectedBundledJavaPath: '/opt/app/resources/jre/bin/java',
      bundledJreDir: '/opt/app/resources/jre',
    })
    expect(decision.source).toBe('missing')
    expect(decision.javaPath).toBeNull()
    // 关键断言：不得静默回退为 'java'
    expect(decision.javaPath).not.toBe('java')
    expect(decision.error).toBeDefined()
    expect(decision.error.code).toBe('BUNDLED_JAVA_MISSING')
    expect(decision.error.jreDir).toBe('/opt/app/resources/jre')
    expect(decision.error.expectedJavaPath).toBe('/opt/app/resources/jre/bin/java')
  })

  it('打包模式缺失时携带的诊断路径可为 null（不抛出）', () => {
    const decision = resolveJavaDecision({
      isDev: false,
      bundledJavaPath: null,
      expectedBundledJavaPath: null,
      bundledJreDir: null,
    })
    expect(decision.source).toBe('missing')
    expect(decision.error.jreDir).toBeNull()
    expect(decision.error.expectedJavaPath).toBeNull()
  })
})
