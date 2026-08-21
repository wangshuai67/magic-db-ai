import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import JSZip from 'jszip'
import { afterEach, describe, expect, it } from 'vitest'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const bootJarExplode = require('../../../electron/bootJarExplode.cjs')
const { shouldExtractEntry, resolveEntryTarget, explodeBootJar } = bootJarExplode

const tempDirs: string[] = []

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boot-explode-'))
  tempDirs.push(dir)
  return dir
}

/** 造一个最小 Spring Boot fat jar 结构的 zip。 */
async function makeFatJar(extra: Record<string, string> = {}): Promise<string> {
  const zip = new JSZip()
  zip.file('BOOT-INF/classpath.idx', '- "BOOT-INF/lib/spring-core.jar"\n')
  zip.file('BOOT-INF/classes/com/magicsqlai/MagicSqlAiServerApplication.class', 'CAFEBABE')
  zip.file('BOOT-INF/classes/application.yml', 'server:\n  port: 18080\n')
  zip.file('BOOT-INF/lib/spring-core.jar', 'jar-bytes')
  zip.file('org/springframework/boot/loader/launch/JarLauncher.class', 'LAUNCHER')
  zip.file('META-INF/MANIFEST.MF', 'Main-Class: JarLauncher\n')
  for (const [name, content] of Object.entries(extra)) zip.file(name, content)

  const jarPath = path.join(tempDir(), 'app.jar')
  fs.writeFileSync(jarPath, await zip.generateAsync({ type: 'nodebuffer' }))
  return jarPath
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true })
  }
})

describe('shouldExtractEntry', () => {
  it.each([
    'BOOT-INF/classpath.idx',
    'BOOT-INF/classes/application.yml',
    'BOOT-INF/classes/com/magicsqlai/Foo.class',
    'BOOT-INF/lib/spring-core.jar',
  ])('extracts %s', (name) => {
    expect(shouldExtractEntry(name)).toBe(true)
  })

  it.each([
    // 摊平启动绕过 launcher，不需要它，白占体积。
    'org/springframework/boot/loader/launch/JarLauncher.class',
    'META-INF/MANIFEST.MF',
    // 目录条目本身不是文件。
    'BOOT-INF/classes/',
    // lib 下的非 jar 不进 classpath。
    'BOOT-INF/lib/notes.txt',
  ])('skips %s', (name) => {
    expect(shouldExtractEntry(name)).toBe(false)
  })

  it('rejects malformed input instead of throwing', () => {
    expect(shouldExtractEntry('')).toBe(false)
    expect(shouldExtractEntry(undefined as unknown as string)).toBe(false)
  })
})

describe('resolveEntryTarget', () => {
  it('blocks zip-slip escapes rather than writing outside the output dir', () => {
    const outDir = tempDir()

    expect(resolveEntryTarget(outDir, '../evil.class')).toBeNull()
    expect(resolveEntryTarget(outDir, 'BOOT-INF/../../evil.class')).toBeNull()
  })

  it('resolves ordinary nested entries under the output dir', () => {
    const outDir = tempDir()

    const target = resolveEntryTarget(outDir, 'BOOT-INF/lib/a.jar')

    expect(target).toBe(path.join(outDir, 'BOOT-INF', 'lib', 'a.jar'))
  })
})

describe('explodeBootJar', () => {
  it('extracts exactly the flat-classpath set and omits the launcher', async () => {
    const jarPath = await makeFatJar()
    const outDir = path.join(tempDir(), 'runtime')

    const result = await explodeBootJar({ jarPath, outDir, JSZip })

    expect(result.libCount).toBe(1)
    expect(fs.existsSync(path.join(outDir, 'BOOT-INF/classpath.idx'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'BOOT-INF/lib/spring-core.jar'))).toBe(true)
    expect(fs.existsSync(path.join(outDir, 'BOOT-INF/classes/application.yml'))).toBe(true)
    // launcher 与 MANIFEST 刻意不解。
    expect(fs.existsSync(path.join(outDir, 'org'))).toBe(false)
    expect(fs.existsSync(path.join(outDir, 'META-INF'))).toBe(false)
  })

  it('preserves file contents byte-for-byte', async () => {
    const jarPath = await makeFatJar()
    const outDir = path.join(tempDir(), 'runtime')

    await explodeBootJar({ jarPath, outDir, JSZip })

    expect(fs.readFileSync(path.join(outDir, 'BOOT-INF/lib/spring-core.jar'), 'utf8')).toBe('jar-bytes')
  })

  it('clears stale output so an old version cannot shadow the new classes', async () => {
    // 关键回归：残留旧 jar 会让摊平 classpath 同时存在新旧同名类，
    // 表现为难查的 NoClassDefFoundError 或行为回退到旧代码。
    const outDir = path.join(tempDir(), 'runtime')
    fs.mkdirSync(path.join(outDir, 'BOOT-INF/lib'), { recursive: true })
    fs.writeFileSync(path.join(outDir, 'BOOT-INF/lib/stale-old-version.jar'), 'stale')

    await explodeBootJar({ jarPath: await makeFatJar(), outDir, JSZip })

    expect(fs.existsSync(path.join(outDir, 'BOOT-INF/lib/stale-old-version.jar'))).toBe(false)
  })

  it('fails loudly when the jar is absent', async () => {
    await expect(explodeBootJar({
      jarPath: path.join(tempDir(), 'absent.jar'), outDir: tempDir(), JSZip,
    })).rejects.toThrow(/不存在/)
  })

  it('fails when the archive is not a Spring Boot fat jar', async () => {
    const zip = new JSZip()
    zip.file('README.txt', 'not a fat jar')
    const jarPath = path.join(tempDir(), 'plain.jar')
    fs.writeFileSync(jarPath, await zip.generateAsync({ type: 'nodebuffer' }))

    await expect(explodeBootJar({ jarPath, outDir: tempDir(), JSZip }))
      .rejects.toThrow(/BOOT-INF/)
  })

  it('fails when classpath.idx is missing, since that silently disables the optimization', async () => {
    const zip = new JSZip()
    zip.file('BOOT-INF/classes/com/magicsqlai/Foo.class', 'CAFEBABE')
    zip.file('BOOT-INF/lib/a.jar', 'jar')
    const jarPath = path.join(tempDir(), 'no-index.jar')
    fs.writeFileSync(jarPath, await zip.generateAsync({ type: 'nodebuffer' }))

    await expect(explodeBootJar({ jarPath, outDir: path.join(tempDir(), 'runtime'), JSZip }))
      .rejects.toThrow(/classpath\.idx/)
  })
})
