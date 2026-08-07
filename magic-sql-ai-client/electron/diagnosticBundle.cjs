'use strict'

// 诊断包组装：把定位问题所需的一切收敛成一个 zip，用户点一下就能回传。
//
// 动机：出问题时让用户自己去 ~/.magic-sql-ai/logs（macOS 下还是隐藏目录）
// 挑文件、说清楚版本和架构，成功率很低。历史上 mac 的白屏 / 崩溃反馈
// 就是因为拿不到 renderer 侧记录与启动诊断而无法定位。
//
// 只收集诊断必需项，全部经 redact 脱敏；不含数据源密码、AI Key、用户数据库数据。
// 每个日志只取**尾部**（最近的内容才有诊断价值），避免长期运行的大日志
// 产生几十 MB 的包发不出去。

const fs = require('fs')
const path = require('path')
const { redact } = require('./redact.cjs')
const { createZip } = require('./zipWriter.cjs')

const PER_FILE_TAIL_BYTES = 2 * 1024 * 1024

// 读取文件尾部若干字节。整读再切会把大文件全部载入内存，故用 fd + 定位读取。
function readTail(filePath, maxBytes = PER_FILE_TAIL_BYTES) {
  let fd
  try {
    const size = fs.statSync(filePath).size
    const start = Math.max(0, size - maxBytes)
    const length = size - start
    if (length <= 0) return { text: '', truncatedFrom: null }
    fd = fs.openSync(filePath, 'r')
    const buffer = Buffer.alloc(length)
    fs.readSync(fd, buffer, 0, length, start)
    return {
      text: buffer.toString('utf8'),
      truncatedFrom: start > 0 ? size : null,
    }
  } catch (e) {
    return { text: `<读取失败: ${e.message}>`, truncatedFrom: null }
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd) } catch { /* ignore */ } }
  }
}

// 候选日志：存在则收，不存在跳过（不同平台/版本文件名可能不全）。
const LOG_FILE_NAMES = [
  'electron-main.log',
  'electron-main.log.1',
  'renderer.log',
  'renderer.log.1',
  'backend-boot.log',
  'backend.log',
  // 后端 WARN 及以上的汇总（logback-spring.xml 的 ERROR_FILE）。体量远小于
  // backend.log 且信息密度高，排障时优先看这个。
  'error.log',
  'chromium.log',
  'chromium.log.1',
  'crash-evidence.log',
  'crash-evidence.log.1',
  'system-diagnostics.json',
  'windows-native-diagnostics.txt',
]

function buildManifest({ diagnostics, logDir, collected, now }) {
  const lines = [
    'MagicDB Studio 诊断包',
    `生成时间: ${new Date(now).toISOString()}`,
    '',
    '本包内容已脱敏：不含数据源密码、AI API Key、连接串口令、Cookie。',
    '不含用户数据库中的业务数据。',
    '',
    '--- 环境 ---',
  ]

  for (const [key, value] of Object.entries(diagnostics || {})) {
    let rendered
    try {
      rendered = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
    } catch {
      rendered = String(value)
    }
    lines.push(`${key}: ${redact(rendered)}`)
  }

  lines.push('', '--- 收录文件 ---')
  for (const item of collected) {
    lines.push(`${item.name}  (${(item.bytes / 1024).toFixed(1)} KB${item.truncatedFrom ? `, 已截断，原文件 ${(item.truncatedFrom / 1024 / 1024).toFixed(1)} MB，仅保留尾部` : ''})`)
  }
  if (!collected.length) lines.push('（无日志文件）')

  return lines.join('\n')
}

// 返回 { buffer, entries, fileName }
function buildDiagnosticBundle({ logDir, diagnostics, now = Date.now(), extraFiles = [] }) {
  const collected = []
  const entries = []

  for (const name of LOG_FILE_NAMES) {
    const filePath = path.join(logDir, name)
    if (!fs.existsSync(filePath)) continue
    const { text, truncatedFrom } = readTail(filePath)
    const redacted = redact(text)
    entries.push({ name: `logs/${name}`, data: redacted })
    collected.push({ name: `logs/${name}`, bytes: Buffer.byteLength(redacted, 'utf8'), truncatedFrom })
  }

  for (const extra of extraFiles) {
    const data = redact(String(extra.data == null ? '' : extra.data))
    entries.push({ name: extra.name, data })
    collected.push({ name: extra.name, bytes: Buffer.byteLength(data, 'utf8'), truncatedFrom: null })
  }

  // manifest 放在最前，支持人员解压后第一眼看到环境与收录清单。
  const manifest = buildManifest({ diagnostics, logDir, collected, now })
  entries.unshift({ name: 'README.txt', data: manifest })

  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-')
  const version = (diagnostics && diagnostics.appVersion) || 'unknown'

  return {
    buffer: createZip(entries, { now: () => new Date(now) }),
    entries: entries.map((e) => e.name),
    fileName: `magicdb-diagnostics-v${version}-${stamp}.zip`,
  }
}

module.exports = { buildDiagnosticBundle, readTail, LOG_FILE_NAMES, PER_FILE_TAIL_BYTES }
