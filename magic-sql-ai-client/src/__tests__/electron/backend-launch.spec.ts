import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const backendLaunch = require('../../../electron/backendLaunch.cjs')
const {
  MAIN_CLASS,
  parseClasspathIndex,
  buildExplodedClasspath,
  formatArgfileContent,
  inspectExplodedRuntime,
  resolveBackendLaunch,
} = backendLaunch

const tempDirs: string[] = []

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backend-launch-'))
  tempDirs.push(dir)
  return dir
}

/** 造一个可用的解包目录；libs 为 classpath.idx 里声明的相对路径。 */
function makeRuntime(libs: string[], options: { omitJars?: string[]; indexText?: string } = {}): string {
  const runtimeDir = tempDir()
  const bootInf = path.join(runtimeDir, 'BOOT-INF')
  fs.mkdirSync(path.join(bootInf, 'classes'), { recursive: true })
  fs.mkdirSync(path.join(bootInf, 'lib'), { recursive: true })
  const omit = new Set(options.omitJars ?? [])
  for (const lib of libs) {
    if (omit.has(lib)) continue
    fs.writeFileSync(path.join(runtimeDir, ...lib.split('/')), 'jar')
  }
  const indexText = options.indexText ?? libs.map((lib) => `- "${lib}"`).join('\n')
  fs.writeFileSync(path.join(bootInf, 'classpath.idx'), indexText)
  return runtimeDir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true })
  }
})

describe('parseClasspathIndex', () => {
  it('preserves the launcher order rather than sorting', () => {
    // 顺序即语义：重复类冲突（历史上的 hc.core5）由先出现者胜出，
    // 因此必须原序返回，不能排序或去重。
    const parsed = parseClasspathIndex([
      '- "BOOT-INF/lib/zzz-last.jar"',
      '- "BOOT-INF/lib/aaa-first.jar"',
    ].join('\n'))

    expect(parsed).toEqual(['BOOT-INF/lib/zzz-last.jar', 'BOOT-INF/lib/aaa-first.jar'])
  })

  it('tolerates blank lines, CRLF and unquoted entries', () => {
    const parsed = parseClasspathIndex('- "BOOT-INF/lib/a.jar"\r\n\r\n- BOOT-INF/lib/b.jar\r\n')
    expect(parsed).toEqual(['BOOT-INF/lib/a.jar', 'BOOT-INF/lib/b.jar'])
  })

  it('returns empty for absent or unusable input instead of throwing', () => {
    expect(parseClasspathIndex('')).toEqual([])
    expect(parseClasspathIndex(undefined as unknown as string)).toEqual([])
    expect(parseClasspathIndex('not an entry line')).toEqual([])
  })
})

describe('buildExplodedClasspath', () => {
  it('puts BOOT-INF/classes first so application classes and yml win over any jar', () => {
    const entries = buildExplodedClasspath('/opt/app', ['BOOT-INF/lib/a.jar'])

    expect(entries[0]).toBe(path.join('/opt/app', 'BOOT-INF', 'classes'))
    expect(entries[1]).toBe(path.join('/opt/app', 'BOOT-INF', 'lib', 'a.jar'))
  })
})

describe('formatArgfileContent', () => {
  it('doubles backslashes because they are escapes inside a JDK argfile', () => {
    // 单写的话 JVM 会把 \b、\c 当转义序列吃掉，classpath 静默变成错误路径。
    const content = formatArgfileContent(['C:\\app\\classes', 'C:\\app\\lib\\a.jar'])

    expect(content).toContain('C:\\\\app\\\\classes')
    expect(content).not.toMatch(/[^\\]\\[a-z]/)
    expect(content.startsWith('-cp "')).toBe(true)
    expect(content.endsWith('"')).toBe(true)
  })

  it('joins with the platform path delimiter', () => {
    expect(formatArgfileContent(['a', 'b'])).toBe(`-cp "a${path.delimiter}b"`)
  })
})

describe('inspectExplodedRuntime', () => {
  it('accepts a complete runtime and reports the dependency count', () => {
    const runtimeDir = makeRuntime(['BOOT-INF/lib/a.jar', 'BOOT-INF/lib/b.jar'])

    const result = inspectExplodedRuntime(runtimeDir)

    expect(result.usable).toBe(true)
    expect(result.libCount).toBe(2)
    expect(result.classpath).toHaveLength(3)
  })

  it('rejects a runtime missing some jars instead of building a partial classpath', () => {
    // 关键回归：目录在、jar 少几个是最危险的形态——带着残缺 classpath 启动
    // 会变成难查的 NoClassDefFoundError，必须在这里就判死并回退。
    const runtimeDir = makeRuntime(
      ['BOOT-INF/lib/a.jar', 'BOOT-INF/lib/b.jar'],
      { omitJars: ['BOOT-INF/lib/b.jar'] }
    )

    const result = inspectExplodedRuntime(runtimeDir)

    expect(result.usable).toBe(false)
    expect(result.missingCount).toBe(1)
    expect(result.reason).toContain('b.jar')
    expect(result).not.toHaveProperty('classpath')
  })

  it.each([
    ['missing classes dir', (dir: string) => fs.rmSync(path.join(dir, 'BOOT-INF', 'classes'), { recursive: true }), 'BOOT-INF/classes'],
    ['missing index', (dir: string) => fs.rmSync(path.join(dir, 'BOOT-INF', 'classpath.idx')), 'classpath.idx'],
  ])('rejects a runtime with a %s', (_label, damage, expectedReason) => {
    const runtimeDir = makeRuntime(['BOOT-INF/lib/a.jar'])
    damage(runtimeDir)

    const result = inspectExplodedRuntime(runtimeDir)

    expect(result.usable).toBe(false)
    expect(result.reason).toContain(expectedReason)
  })

  it('rejects an unparsable index', () => {
    const runtimeDir = makeRuntime(['BOOT-INF/lib/a.jar'], { indexText: 'garbage\n' })

    expect(inspectExplodedRuntime(runtimeDir).usable).toBe(false)
  })

  it('rejects an unconfigured runtime dir without touching the filesystem', () => {
    expect(inspectExplodedRuntime(null).usable).toBe(false)
    expect(inspectExplodedRuntime('').usable).toBe(false)
  })
})

describe('resolveBackendLaunch', () => {
  function makeJar(): string {
    const dir = tempDir()
    const jarPath = path.join(dir, 'app.jar')
    fs.writeFileSync(jarPath, 'jar')
    return jarPath
  }

  it('prefers the exploded runtime and emits an argfile with the main class', () => {
    const runtimeDir = makeRuntime(['BOOT-INF/lib/a.jar'])
    const argfilePath = path.join(tempDir(), 'cp.args')

    const launch = resolveBackendLaunch({ runtimeDir, jarPath: makeJar(), argfilePath })

    expect(launch.mode).toBe('exploded')
    // @argfile 必须在主类之前，且不能出现 -jar（否则 classpath 被忽略）。
    expect(launch.args).toEqual([`@${argfilePath}`, MAIN_CLASS])
    expect(launch.args).not.toContain('-jar')
    expect(launch.argfile.path).toBe(argfilePath)
    expect(launch.argfile.content).toContain('-cp "')
    expect(launch.fallbackReason).toBeNull()
  })

  it('falls back to -jar with a reason when the exploded runtime is incomplete', () => {
    // 坏构建要降级成"慢但能用"，而不是起不来。
    const runtimeDir = makeRuntime(['BOOT-INF/lib/a.jar'], { omitJars: ['BOOT-INF/lib/a.jar'] })
    const jarPath = makeJar()

    const launch = resolveBackendLaunch({ runtimeDir, jarPath, argfilePath: path.join(tempDir(), 'cp.args') })

    expect(launch.mode).toBe('jar')
    expect(launch.args).toEqual(['-jar', jarPath])
    expect(launch.argfile).toBeNull()
    expect(launch.fallbackReason).toContain('a.jar')
  })

  it('uses -jar in development where there is no exploded runtime', () => {
    const jarPath = makeJar()

    const launch = resolveBackendLaunch({ runtimeDir: null, jarPath, argfilePath: null })

    expect(launch.mode).toBe('jar')
    expect(launch.fallbackReason).toBeNull()
  })

  it('honours preferExploded=false even when the runtime is usable', () => {
    const runtimeDir = makeRuntime(['BOOT-INF/lib/a.jar'])
    const jarPath = makeJar()

    const launch = resolveBackendLaunch({
      runtimeDir, jarPath, argfilePath: path.join(tempDir(), 'cp.args'), preferExploded: false,
    })

    expect(launch.mode).toBe('jar')
  })

  it('throws a diagnosable error naming both failures when neither artifact is usable', () => {
    const runtimeDir = makeRuntime(['BOOT-INF/lib/a.jar'], { omitJars: ['BOOT-INF/lib/a.jar'] })
    const missingJar = path.join(tempDir(), 'absent.jar')

    expect(() => resolveBackendLaunch({
      runtimeDir, jarPath: missingJar, argfilePath: path.join(tempDir(), 'cp.args'),
    })).toThrow(/解包目录不可用.*absent\.jar/s)
  })

  it('refuses exploded mode without an argfile path rather than silently dropping the classpath', () => {
    const runtimeDir = makeRuntime(['BOOT-INF/lib/a.jar'])

    expect(() => resolveBackendLaunch({ runtimeDir, jarPath: makeJar(), argfilePath: null }))
      .toThrow(/argfilePath/)
  })
})
