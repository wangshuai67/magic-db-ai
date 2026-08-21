'use strict'
const { contextBridge, ipcRenderer } = require('electron')

const rendererLifecycleStartedAt = Date.now()
function reportLifecycle(stage, detail = {}) {
  try {
    ipcRenderer.send('diag:renderer-lifecycle', {
      stage,
      at: new Date().toISOString(),
      elapsedMs: Date.now() - rendererLifecycleStartedAt,
      href: typeof location !== 'undefined' ? location.href : '',
      detail,
    })
  } catch {
    // Diagnostics must never break preload execution.
  }
}

reportLifecycle('preload-start', { versions: process.versions })
window.addEventListener('DOMContentLoaded', () => reportLifecycle('preload-dom-content-loaded'), { once: true })
window.addEventListener('load', () => reportLifecycle('preload-window-load'), { once: true })

contextBridge.exposeInMainWorld('electronAPI', {
  onQueryCanClose: (callback) => ipcRenderer.on('app:query-can-close', callback),
  replyCanClose: (canClose) => ipcRenderer.send('app:can-close-reply', canClose),
  platform: process.platform,
  getBackendStatus: () => ipcRenderer.invoke('backend:status'),
  getBackendPort: () => ipcRenderer.invoke('backend:port'),
  restartBackend: () => ipcRenderer.invoke('backend:restart'),
  getRuntimeSettings: () => ipcRenderer.invoke('runtime:get-settings'),
  saveRuntimeSettings: (settings) => ipcRenderer.invoke('runtime:save-settings', settings),
  showSaveDialog: (options) => ipcRenderer.invoke('dialog:showSave', options),
  writeFile: (filePath, arrayBuffer) => ipcRenderer.invoke('file:write', filePath, arrayBuffer),
  downloadFile: (options) => ipcRenderer.invoke('file:download', options),
  cancelDownload: (downloadId) => ipcRenderer.invoke('file:cancelDownload', downloadId),
  selectSqlDirectory: () => ipcRenderer.invoke('sql-files:select-directory'),
  scanSqlDirectory: (rootPath) => ipcRenderer.invoke('sql-files:scan', rootPath),
  readSqlFile: (rootPath, relativePath, maxBytes) => ipcRenderer.invoke('sql-files:read', rootPath, relativePath, maxBytes),
  writeSqlFile: (rootPath, relativePath, content) => ipcRenderer.invoke('sql-files:write', rootPath, relativePath, content),
  onDownloadProgress: (callback) => {
    const listener = (event, payload) => callback(payload)
    ipcRenderer.on('file:download-progress', listener)
    return () => ipcRenderer.removeListener('file:download-progress', listener)
  },
  // 诊断：上报渲染层结构化错误（含 Vue 组件栈），并导出诊断包。
  // 用 send 而非 invoke——上报是单向的，不该让错误处理路径等待主进程回包。
  reportError: (payload) => ipcRenderer.send('diag:renderer-error', payload),
  reportLifecycle: (stage, detail) => reportLifecycle(stage, detail),
  exportDiagnosticBundle: () => ipcRenderer.invoke('diag:export-bundle'),
  // 外部链接：调用系统默认浏览器打开，避免窗口内弹出空白页。
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  // MCP：只暴露这两个只读通道。渲染层不需要（也不应能）读 endpoint 文件或 spawn bridge。
  getMcpRuntimeInfo: () => ipcRenderer.invoke('mcp:get-runtime-info'),
  runMcpDiagnostics: () => ipcRenderer.invoke('mcp:diagnose'),
  previewMcpClientConnect: (payload) => ipcRenderer.invoke('mcp:preview-connect', payload),
  connectMcpClient: (payload) => ipcRenderer.invoke('mcp:connect-client', payload),
})
