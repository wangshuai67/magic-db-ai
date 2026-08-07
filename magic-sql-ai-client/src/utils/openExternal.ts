/**
 * 打开外部链接。
 *
 * Electron 环境下通过 preload 暴露的 `electronAPI.openExternal` 调用主进程的
 * `shell.openExternal`，在系统默认浏览器打开；避免 `window.open` 在 Electron
 * 中弹出空白子窗口的问题。
 *
 * 非 Electron 环境（Web / 开发代理）回退到 `window.open`。
 */
export async function openExternal(url: string): Promise<void> {
  const electronAPI = (typeof window !== 'undefined'
    ? (window as unknown as { electronAPI?: { openExternal?: (url: string) => Promise<unknown> } }).electronAPI
    : undefined)

  if (electronAPI && typeof electronAPI.openExternal === 'function') {
    await electronAPI.openExternal(url)
    return
  }

  window.open(url, '_blank', 'noopener,noreferrer')
}
