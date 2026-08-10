import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

// @ts-expect-error - CJS Electron 主进程模块，无类型声明
import { detectJreArch, detectJreOs } from '../../../electron/jreArch.cjs'

const tempDirs: string[] = []

function makeJreDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'jre-arch-test-'))
  tempDirs.push(dir)
  mkdirSync(join(dir, 'bin'), { recursive: true })
  return dir
}

function writeRelease(dir: string, contents: string) {
  writeFileSync(join(dir, 'release'), contents, 'utf8')
}

// 构造 64 位 Mach-O 头（磁盘上小端 0xcffaedfe，后接 cputype）
function writeMachO(dir: string, cpuType: number) {
  const buffer = Buffer.alloc(128)
  buffer.writeUInt32BE(0xcffaedfe, 0)
  buffer.writeUInt32LE(cpuType, 4)
  writeFileSync(join(dir, 'bin', 'java'), buffer)
}

function writeElf(dir: string, machine: number) {
  const buffer = Buffer.alloc(128)
  buffer.writeUInt32BE(0x7f454c46, 0)
  buffer.writeUInt16LE(machine, 18)
  writeFileSync(join(dir, 'bin', 'java'), buffer)
}

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('detectJreArch', () => {
  it('reads OS_ARCH from the release file', () => {
    const dir = makeJreDir()
    writeRelease(dir, 'JAVA_VERSION="17.0.11"\nOS_ARCH="aarch64"\nOS_NAME="Darwin"\n')
    expect(detectJreArch(dir)).toBe('arm64')
    expect(detectJreOs(dir)).toBe('darwin')
  })

  it('recognises x86_64 from the release file', () => {
    const dir = makeJreDir()
    writeRelease(dir, 'OS_ARCH="x86_64"\nOS_NAME="Darwin"\n')
    expect(detectJreArch(dir)).toBe('x64')
  })

  // release 文件缺失（被裁剪的 JRE）时回退嗅探 Mach-O 头
  it('falls back to sniffing the Mach-O header for arm64', () => {
    const dir = makeJreDir()
    writeMachO(dir, 0x0100000c) // CPU_TYPE_ARM64
    expect(detectJreArch(dir)).toBe('arm64')
    expect(detectJreOs(dir)).toBe('darwin')
  })

  it('falls back to sniffing the Mach-O header for x86_64', () => {
    const dir = makeJreDir()
    writeMachO(dir, 0x01000007) // CPU_TYPE_X86_64
    expect(detectJreArch(dir)).toBe('x64')
  })

  it('detects linux ELF binaries', () => {
    const dir = makeJreDir()
    writeElf(dir, 0x3e) // EM_X86_64
    expect(detectJreArch(dir)).toBe('x64')
    expect(detectJreOs(dir)).toBe('linux')
  })

  it('returns null when nothing is detectable', () => {
    const dir = makeJreDir()
    expect(detectJreArch(dir)).toBeNull()
  })

  it('prefers the release file over the binary when both exist', () => {
    const dir = makeJreDir()
    writeRelease(dir, 'OS_ARCH="aarch64"\n')
    writeMachO(dir, 0x01000007)
    expect(detectJreArch(dir)).toBe('arm64')
  })
})
