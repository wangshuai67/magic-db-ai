'use strict'

// 极简 ZIP 写入器（仅 deflate + store），零第三方依赖。
//
// 为什么自己写：asar 里已排除 node_modules（渲染层由 Vite 打包，主进程只用内置模块），
// 因此主进程拿不到 fflate / jszip。诊断包需要在主进程生成，故用 zlib.deflateRawSync
// 手写 ZIP 容器。只实现导出诊断包所需的最小子集，不做通用库。
//
// 格式参考 PKWARE APPNOTE 6.3.x：
//   [local file header + data] * N + [central directory] * N + [EOCD]
// 仅使用 version=2.0 / method=8(deflate) 或 0(store)，无加密、无 zip64、无数据描述符。
// 单文件与总体积都远小于 4GB（日志上限几 MB），因此不需要 zip64。

const zlib = require('zlib')
const crc32Table = buildCrc32Table()

function buildCrc32Table() {
  const table = new Int32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c
  }
  return table
}

function crc32(buffer) {
  let crc = -1
  for (let i = 0; i < buffer.length; i += 1) {
    crc = (crc >>> 8) ^ crc32Table[(crc ^ buffer[i]) & 0xff]
  }
  return (crc ^ -1) >>> 0
}

// ZIP 使用 MS-DOS 时间格式（1980 起，2 秒精度）。
function toDosDateTime(date) {
  const year = Math.max(1980, date.getFullYear())
  const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() / 2) & 0x1f)
  const dos = (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f)
  return { time, date: dos }
}

// entries: [{ name, data: Buffer|string }]
function createZip(entries, { now = () => new Date() } = {}) {
  const { time: dosTime, date: dosDate } = toDosDateTime(now())
  const chunks = []
  const central = []
  let offset = 0

  for (const entry of entries) {
    const nameBuffer = Buffer.from(entry.name, 'utf8')
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8')
    const compressed = zlib.deflateRawSync(raw, { level: 9 })
    // 压缩反而变大时退回 store，避免小文本文件膨胀。
    const useDeflate = compressed.length < raw.length
    const payload = useDeflate ? compressed : raw
    const method = useDeflate ? 8 : 0
    const sum = crc32(raw)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)          // version needed
    localHeader.writeUInt16LE(0x0800, 6)     // flags: bit 11 = UTF-8 file name
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(sum, 14)
    localHeader.writeUInt32LE(payload.length, 18)
    localHeader.writeUInt32LE(raw.length, 22)
    localHeader.writeUInt16LE(nameBuffer.length, 26)
    localHeader.writeUInt16LE(0, 28)         // extra field length

    chunks.push(localHeader, nameBuffer, payload)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)       // version made by
    centralHeader.writeUInt16LE(20, 6)       // version needed
    centralHeader.writeUInt16LE(0x0800, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(dosTime, 12)
    centralHeader.writeUInt16LE(dosDate, 14)
    centralHeader.writeUInt32LE(sum, 16)
    centralHeader.writeUInt32LE(payload.length, 20)
    centralHeader.writeUInt32LE(raw.length, 24)
    centralHeader.writeUInt16LE(nameBuffer.length, 28)
    centralHeader.writeUInt16LE(0, 30)       // extra
    centralHeader.writeUInt16LE(0, 32)       // comment
    centralHeader.writeUInt16LE(0, 34)       // disk number
    centralHeader.writeUInt16LE(0, 36)       // internal attrs
    centralHeader.writeUInt32LE(0, 38)       // external attrs
    centralHeader.writeUInt32LE(offset, 42)  // relative offset of local header

    central.push(centralHeader, nameBuffer)
    offset += localHeader.length + nameBuffer.length + payload.length
  }

  const centralBuffer = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)                   // disk number
  eocd.writeUInt16LE(0, 6)                   // central dir start disk
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuffer.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)                  // comment length

  return Buffer.concat([...chunks, centralBuffer, eocd])
}

module.exports = { createZip, crc32 }
