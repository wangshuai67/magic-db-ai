'use strict'

const DEFAULT_RECOVERY_DELAY_MS = 250

// Renderer 退出事件到 Chromium 完成清理之间存在一个很短的窗口。
// 立即 loadFile/loadURL 可能被旧 renderer 的销毁流程取消，结果仍是白屏；
// 因此延迟一次事件循环，并显式等待加载 Promise。加载失败时交给主进程升级为 GPU 兼容模式。
function registerRendererRecovery(webContents, {
  isAlive,
  recover,
  fallback,
  log = console.error,
  delayMs = DEFAULT_RECOVERY_DELAY_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let pendingTimer = null
  let recovering = false

  const runFallback = async (error, details) => {
    if (typeof fallback !== 'function' || !isAlive()) return
    try {
      await fallback(error, details)
    } catch (fallbackError) {
      log('[Main] renderer fallback failed:', fallbackError)
    }
  }

  webContents.on('render-process-gone', (_event, details) => {
    log('[Main] render process gone:', details && details.reason, 'exitCode=', details && details.exitCode)
    if (details && details.reason === 'clean-exit') return
    if (!isAlive() || pendingTimer !== null || recovering) return

    pendingTimer = setTimer(async () => {
      pendingTimer = null
      if (!isAlive()) return

      recovering = true
      try {
        await recover(details)
      } catch (error) {
        log('[Main] renderer entry reload failed:', error)
        await runFallback(error, details)
      } finally {
        recovering = false
      }
    }, Math.max(0, delayMs))
  })

  return {
    dispose() {
      if (pendingTimer !== null) {
        clearTimer(pendingTimer)
        pendingTimer = null
      }
    },
  }
}

module.exports = { DEFAULT_RECOVERY_DELAY_MS, registerRendererRecovery }
