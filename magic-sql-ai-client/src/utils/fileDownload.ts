import { getElectronDownloadResult } from './fileRequest'

export interface SaveBlobOptions {
  onSaved?: (filePath: string) => void
}

export async function saveBlob(filename: string, blob: Blob, options: SaveBlobOptions = {}) {
  const streamedResult = getElectronDownloadResult(blob)
  if (streamedResult) {
    if (streamedResult.canceled) return false
    if (!streamedResult.success) throw new Error(streamedResult.error || 'Download failed')
    if (streamedResult.filePath) options.onSaved?.(streamedResult.filePath)
    return true
  }

  const electron = (window as any).electronAPI
  if (electron?.showSaveDialog && electron?.writeFile) {
    const result = await electron.showSaveDialog({ defaultPath: filename })
    if (result.canceled || !result.filePath) return false

    const writeResult = await electron.writeFile(result.filePath, await blob.arrayBuffer())
    if (!writeResult?.success) {
      throw new Error(writeResult?.error || '文件写入失败')
    }
    options.onSaved?.(result.filePath)
    return true
  }

  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
  return true
}

export function textBlob(content: string, mime = 'text/plain') {
  return new Blob([content], { type: mime.includes('charset=') ? mime : `${mime};charset=utf-8` })
}

export async function saveText(filename: string, text: string, mime = 'text/plain', options: SaveBlobOptions = {}) {
  return saveBlob(filename, textBlob(text, mime), options)
}
