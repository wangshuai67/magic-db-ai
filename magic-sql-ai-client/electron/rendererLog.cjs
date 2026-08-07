'use strict'

// 渲染进程日志落盘。
//
// 为什么必须存在：生产版 devTools 已关闭（webPreferences.devTools = isDev），
// 用户遇到白屏 / 崩溃 / 报错时，渲染进程的 console 与未捕获异常**没有任何去处**——
// 既看不到也不落盘，支持人员只能靠猜。这是历史上白屏类反馈无法定位的直接原因。
//
// 三个设计决定：
//   1. 独立文件（renderer.log），不写进 electron-main.log。
//      全量 console 在 SQL 工作台高频操作下量很大，混写会把启动诊断
//      （只有几十行、却最关键）冲出 10MB 轮转窗口。
//   2. 落盘前脱敏（redact.cjs）。日志会被用户直接回传。
//   3. 突发去重：同一条消息连续重复只写一行 + 计数，避免 watcher / 定时器
//      里的循环报错在几秒内刷满整个轮转窗口，把有用的上文冲掉。

const fs = require('fs')
const path = require('path')
const { redact } = require('./redact.cjs')

const MAX_BYTES = 5 * 1024 * 1024
const MAX_LINE_CHARS = 8000
// 连续重复窗口：超出即合并计数。选 2s 是因为渲染层的循环报错通常在
// 一个事件循环批次内爆发，2s 足以合并，又不会把真正周期性的问题吞掉。
const DEDUP_WINDOW_MS = 2000

function createRendererLogger({ logDir, fileName = 'renderer.log', now = () => Date.now() } = {}) {
  const logPath = path.join(logDir, fileName)
  const backupPath = `${logPath}.1`

  let lastKey = null
  let lastAt = 0
  let repeatCount = 0

  function rotateIfNeeded(incomingBytes) {
    try {
      const size = fs.existsSync(logPath) ? fs.statSync(logPath).size : 0
      if (size + incomingBytes <= MAX_BYTES) return
      try { fs.rmSync(backupPath, { force: true }) } catch { /* ignore */ }
      try { fs.renameSync(logPath, backupPath) } catch { /* ignore */ }
    } catch {
      // 轮转失败绝不能阻断日志写入或应用运行
    }
  }

  function writeLine(line) {
    try {
      rotateIfNeeded(Buffer.byteLength(line, 'utf8'))
      fs.appendFileSync(logPath, line, 'utf8')
    } catch {
      // 日志写入失败绝不能影响应用
    }
  }

  // 把上一条被压制的重复刷出去，避免计数悬空丢失。
  function flushPendingRepeat() {
    if (repeatCount > 0 && lastKey) {
      writeLine(`[${new Date(lastAt).toISOString()}] [REPEAT] 上一条重复 ${repeatCount} 次\n`)
    }
    repeatCount = 0
  }

  function append(record = {}) {
    const level = String(record.level || 'LOG').toUpperCase()
    const source = record.source ? `[${record.source}] ` : ''
    let message = redact(String(record.message == null ? '' : record.message))
    if (message.length > MAX_LINE_CHARS) {
      message = `${message.slice(0, MAX_LINE_CHARS)}…(截断，原长 ${message.length})`
    }

    const key = `${level}|${source}|${message}`
    const at = now()

    if (key === lastKey && at - lastAt < DEDUP_WINDOW_MS) {
      repeatCount += 1
      lastAt = at
      return
    }

    flushPendingRepeat()
    lastKey = key
    lastAt = at

    const location = record.location ? ` (${redact(String(record.location))})` : ''
    const stack = record.stack ? `\n${redact(String(record.stack))}` : ''
    writeLine(`[${new Date(at).toISOString()}] [${level}] ${source}${message}${location}${stack}\n`)
  }

  // 会话分隔：多次启动的日志混在一条文件里无法区分是哪一次运行出的问题。
  function appendSessionHeader(info = {}) {
    flushPendingRepeat()
    lastKey = null
    const lines = [
      '',
      '='.repeat(72),
      `会话开始 ${new Date(now()).toISOString()}`,
      ...Object.entries(info).map(([k, v]) => `  ${k}: ${redact(String(v))}`),
      '='.repeat(72),
      '',
    ]
    writeLine(`${lines.join('\n')}\n`)
  }

  return { append, appendSessionHeader, logPath, flushPendingRepeat }
}

module.exports = { createRendererLogger, MAX_BYTES, DEDUP_WINDOW_MS }
