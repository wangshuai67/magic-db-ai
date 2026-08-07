'use strict'
const crypto = require('crypto')

// 启动令牌：解决端口探测（findAvailablePort 释放临时监听）到 Spring Boot 真正 bind
// 之间的竞争窗口——健康检查只校验接口返回结构，可能误命中该窗口内抢占端口的其他进程。
// 每次 Electron 启动生成一次性高熵令牌，通过 JVM 系统属性传给本次子进程，
// 健康检查必须校验响应中的令牌与本次启动一致，才能认定这是我刚启动的那个后端。
function generateStartupToken() {
  return crypto.randomBytes(16).toString('hex')
}

// expectedToken 为空（如开发模式复用已运行的手动后端，不强制归属校验）时始终放行。
function matchesStartupToken(responseData, expectedToken) {
  if (!expectedToken) return true
  return Boolean(responseData && responseData.startupToken === expectedToken)
}

module.exports = { generateStartupToken, matchesStartupToken }
