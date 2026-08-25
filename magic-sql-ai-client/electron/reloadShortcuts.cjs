'use strict'

// 刷新类快捷键判定。独立成纯函数以便单测覆盖。
//
// 背景：打包版 Vue 使用 history 路由 + loadFile，任何"原生刷新"都会让
// Chromium 去请求不存在的 dist/<route>，整窗白屏。因此所有刷新快捷键
// 都必须由主进程拦截并改走 loadMainWindowContent() 重载应用入口。
// 此前只拦了普通 Ctrl/Cmd+R，强制刷新（Ctrl+Shift+R）、F5 系列是旁路
// （见 docs/electron-desktop-real-world-risk-audit-2026-07-21.md 4.1）。
//
// 注意必须排除 Alt：Windows 上 AltGr 会被报成 Ctrl+Alt，
// 不排除会把部分键盘布局的正常输入误判成刷新快捷键。
function isReloadShortcut(input) {
  if (!input || input.type !== 'keyDown') return false
  if (input.alt) return false
  const key = String(input.key || '').toLowerCase()
  // F5 / Shift+F5 / Ctrl+F5
  if (key === 'f5') return true
  // Ctrl/Cmd+R 与 Ctrl/Cmd+Shift+R（强制刷新）
  if (key === 'r' && (input.control || input.meta)) return true
  return false
}

module.exports = { isReloadShortcut }
