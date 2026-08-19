'use strict'

// 日志脱敏（主进程侧，纯函数，便于单测）。
//
// 为什么主进程也需要一份：渲染进程的 console 与未捕获异常现在会转发到主日志，
// 这些内容里可能夹带数据源密码、AI API Key、连接串口令、Cookie。日志文件会被
// 用户直接回传给支持人员，落盘前必须脱敏。
//
// 与 src/utils/appError.ts 的 sanitizeDiagnosticText 规则保持一致——那份服务于
// 渲染进程"复制诊断信息"，这份服务于落盘。两份规则由
// src/__tests__/electron/redact-parity.spec.ts 用同一组样本交叉断言，防止漂移。
//
// 原则：只脱敏敏感"值"，保留字段名与非敏感上下文（主机名/端口/表名），
// 否则日志失去定位价值。

const SENSITIVE_KEYS =
  'password|passwd|pwd|token|access[_-]?token|refresh[_-]?token|api[_-]?key|apikey|secret|authorization|auth|cookie|set-cookie|session[_-]?id|oauthaccesstoken|oauthrefreshtoken|oauthclientsecret|oauthpvtkey'

// 单次脱敏处理的输入上限。超长输入直接截断——脱敏是同步操作，跑在主进程上，
// 不能因为一条巨大的日志行（如整条大 SQL 或序列化后的结果集）阻塞事件循环。
const MAX_REDACT_CHARS = 20000

function redact(text) {
  if (!text) return text
  let out = String(text)
  if (out.length > MAX_REDACT_CHARS) {
    out = `${out.slice(0, MAX_REDACT_CHARS)}…(截断，原长 ${out.length})`
  }

  // 顺序有讲究：Bearer / Basic 必须在 key=value 之前。
  // 否则 `Authorization: Bearer <jwt>` 会先被规则 2 命中，
  // 只把 "Bearer" 这个词替成 ***，真正的 token 反而原样留在日志里。
  // 1) Bearer / Basic token
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._\-+/=]+/gi, '$1 ***')

  // 2) 连接串口令：scheme://user:PASSWORD@host → scheme://user:***@host
  //    scheme 长度必须有上界（{1,15}）。用 * 时正则会从每个字符位置起
  //    重新贪婪扫到串尾再回退找 "://"，在长行上退化成 O(n²)：
  //    实测 5 万字符耗时 3.5 秒，足以卡死主进程。
  out = out.replace(/\b([a-z][a-z0-9+.-]{0,15}:\/\/[^\s:/@]+:)([^\s@]+)(@)/gi, '$1***$3')

  // 3) key=value / "key":"value"（值可能是 a=b 链，如 Cookie=JSESSIONID=x）
  out = out.replace(
    new RegExp(`\\b(${SENSITIVE_KEYS})\\b("?\\s*[:=]\\s*)("?)([^\\s",;}]+(?:=[^\\s",;}]+)*)`, 'gi'),
    (_m, key, sep, quote) => `${key}${sep}${quote}***`,
  )

  // 4) 裸 AI Key（sk-...）——渲染日志里可能直接打印 key 本身，
  //    此时没有字段名可依附，规则 3 抓不到。
  out = out.replace(/\bsk-[A-Za-z0-9_-]{16,}/g, 'sk-***')

  return out
}

module.exports = { redact, SENSITIVE_KEYS, MAX_REDACT_CHARS }
