'use strict'

// 关闭确认守卫的状态机。
// 背景：白屏/崩溃/卡死的渲染器永远不会回复 app:can-close-reply，
// 若主进程无限等待，窗口看似"关不掉"（单实例下再次启动只会聚焦同一个白窗）。
// 守卫保证：首次关闭请求转入询问；渲染器回复或超时兜底后放行关闭。
const DEFAULT_QUERY_TIMEOUT_MS = 2500

function createCloseGuard() {
  let closeConfirmed = false
  let isQueryingClose = false

  return {
    // close 事件入口：true=放行本次关闭；false=已阻止，调用方应发送 app:query-can-close
    tryClose() {
      if (closeConfirmed || isQueryingClose) return true
      isQueryingClose = true
      return false
    },
    // 渲染器回复 app:can-close-reply：返回 true 表示可以关闭（调用方应再次触发 close）
    reply(canClose) {
      isQueryingClose = false
      if (canClose) closeConfirmed = true
      return closeConfirmed
    },
    // 超时兜底：仍在等待回复则强制放行；返回 true 表示调用方应强制关闭
    timeoutExpired() {
      if (!isQueryingClose || closeConfirmed) return false
      isQueryingClose = false
      closeConfirmed = true
      return true
    },
    get isQuerying() { return isQueryingClose },
    get isConfirmed() { return closeConfirmed },
  }
}

module.exports = { createCloseGuard, DEFAULT_QUERY_TIMEOUT_MS }
