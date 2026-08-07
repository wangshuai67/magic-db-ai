'use strict'

// 探测一个 JRE 目录的真实架构。两条路径，先便宜后可靠：
//   1. 读 `release` 文件的 OS_ARCH（JDK 官方产物都带）——纯文本，最快。
//   2. 回退到嗅探 bin/java 的 Mach-O / PE / ELF 头——release 缺失或被裁剪时兜底。
//
// 返回归一化后的 Node 口径架构（'x64' / 'arm64'），无法判定返回 null。
// 判定不出来时上层按"不匹配"处理，让构建失败，而不是赌它是对的。

const fs = require('fs')
const path = require('path')
const { normalizeJreArch, normalizeJreOs } = require('./jreLocator.cjs')

function readReleaseFile(jreDir) {
  try {
    return fs.readFileSync(path.join(jreDir, 'release'), 'utf8')
  } catch {
    return null
  }
}

function readArchFromReleaseFile(jreDir) {
  const text = readReleaseFile(jreDir)
  if (!text) return null
  const match = /^OS_ARCH="?([^"\r\n]+)"?/m.exec(text)
  return match ? normalizeJreArch(match[1]) : null
}

function readOsFromReleaseFile(jreDir) {
  const text = readReleaseFile(jreDir)
  if (!text) return null
  const match = /^OS_NAME="?([^"\r\n]+)"?/m.exec(text)
  return match ? normalizeJreOs(match[1]) : null
}

// Mach-O CPU types (mach/machine.h)
const CPU_TYPE_X86_64 = 0x01000007
const CPU_TYPE_ARM64 = 0x0100000c

function readArchFromMachO(buffer) {
  const magic = buffer.readUInt32BE(0)
  // 0xcffaedfe = MH_MAGIC_64 little-endian on disk; 0xfeedfacf big-endian read
  const isLE64 = magic === 0xcffaedfe
  const isBE64 = magic === 0xfeedfacf
  if (!isLE64 && !isBE64) {
    // Universal (fat) binary: 0xcafebabe. 含多架构，不做单一判定。
    return null
  }
  const cpuType = isLE64 ? buffer.readUInt32LE(4) : buffer.readUInt32BE(4)
  if (cpuType === CPU_TYPE_X86_64) return 'x64'
  if (cpuType === CPU_TYPE_ARM64) return 'arm64'
  return null
}

function readArchFromPe(buffer) {
  // MZ header → e_lfanew at 0x3C → 'PE\0\0' → COFF machine at +4
  if (buffer.readUInt16LE(0) !== 0x5a4d) return null
  const peOffset = buffer.readUInt32LE(0x3c)
  if (peOffset + 6 > buffer.length) return null
  if (buffer.readUInt32LE(peOffset) !== 0x00004550) return null
  const machine = buffer.readUInt16LE(peOffset + 4)
  if (machine === 0x8664) return 'x64'
  if (machine === 0xaa64) return 'arm64'
  return null
}

function readArchFromElf(buffer) {
  if (buffer.readUInt32BE(0) !== 0x7f454c46) return null
  const machine = buffer.readUInt16LE(18)
  if (machine === 0x3e) return 'x64'
  if (machine === 0xb7) return 'arm64'
  return null
}

function readArchFromBinary(jreDir) {
  for (const exeName of ['java', 'java.exe']) {
    const exePath = path.join(jreDir, 'bin', exeName)
    let fd
    try {
      fd = fs.openSync(exePath, 'r')
    } catch {
      continue
    }
    try {
      const buffer = Buffer.alloc(512)
      const bytes = fs.readSync(fd, buffer, 0, 512, 0)
      if (bytes < 64) continue
      const arch = readArchFromMachO(buffer) || readArchFromPe(buffer) || readArchFromElf(buffer)
      if (arch) return arch
    } catch {
      // 读取失败按未知处理
    } finally {
      try { fs.closeSync(fd) } catch { /* ignore */ }
    }
  }
  return null
}

function detectJreArch(jreDir) {
  return readArchFromReleaseFile(jreDir) || readArchFromBinary(jreDir)
}

// OS 判定：release 文件优先；缺失时按可执行文件格式回退推断
// （Mach-O → darwin、PE → win32、ELF → linux）。
function detectJreOs(jreDir) {
  const fromRelease = readOsFromReleaseFile(jreDir)
  if (fromRelease) return fromRelease
  return readOsFromBinaryFormat(jreDir)
}

function readOsFromBinaryFormat(jreDir) {
  for (const exeName of ['java', 'java.exe']) {
    const exePath = path.join(jreDir, 'bin', exeName)
    let fd
    try {
      fd = fs.openSync(exePath, 'r')
    } catch {
      continue
    }
    try {
      const buffer = Buffer.alloc(64)
      const bytes = fs.readSync(fd, buffer, 0, 64, 0)
      if (bytes < 8) continue
      const beMagic = buffer.readUInt32BE(0)
      if (beMagic === 0xcffaedfe || beMagic === 0xfeedfacf || beMagic === 0xcafebabe) return 'darwin'
      if (beMagic === 0x7f454c46) return 'linux'
      if (buffer.readUInt16LE(0) === 0x5a4d) return 'win32'
    } catch {
      // 读取失败按未知处理
    } finally {
      try { fs.closeSync(fd) } catch { /* ignore */ }
    }
  }
  return null
}

module.exports = {
  detectJreArch,
  detectJreOs,
  readArchFromReleaseFile,
  readOsFromReleaseFile,
  readArchFromBinary,
}
