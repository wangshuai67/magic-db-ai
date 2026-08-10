import { afterEach, describe, expect, it, vi } from 'vitest'
import { saveBlob, textBlob } from './fileDownload'

describe('fileDownload', () => {
  afterEach(() => {
    delete (window as any).electronAPI
    vi.restoreAllMocks()
  })

  it('writes through Electron and reports the saved path', async () => {
    const onSaved = vi.fn()
    const writeFile = vi.fn().mockResolvedValue({ success: true })
    ;(window as any).electronAPI = {
      showSaveDialog: vi.fn().mockResolvedValue({ canceled: false, filePath: 'C:\\tmp\\data.csv' }),
      writeFile
    }

    await expect(saveBlob('data.csv', textBlob('a,b', 'text/csv'), { onSaved })).resolves.toBe(true)
    expect(writeFile).toHaveBeenCalledOnce()
    expect(onSaved).toHaveBeenCalledWith('C:\\tmp\\data.csv')
  })

  it('does not write when the Electron save dialog is canceled', async () => {
    const writeFile = vi.fn()
    ;(window as any).electronAPI = {
      showSaveDialog: vi.fn().mockResolvedValue({ canceled: true }),
      writeFile
    }

    await expect(saveBlob('data.csv', textBlob('a,b'))).resolves.toBe(false)
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('throws when Electron cannot write the selected file', async () => {
    ;(window as any).electronAPI = {
      showSaveDialog: vi.fn().mockResolvedValue({ canceled: false, filePath: 'C:\\tmp\\data.csv' }),
      writeFile: vi.fn().mockResolvedValue({ success: false, error: 'disk full' })
    }

    await expect(saveBlob('data.csv', textBlob('a,b'))).rejects.toThrow('disk full')
  })

  it('accepts a streamed Electron download result without writing again', async () => {
    const onSaved = vi.fn()
    const showSaveDialog = vi.fn()
    const writeFile = vi.fn()
    const blob = new Blob([]) as any
    Object.defineProperty(blob, '__magicElectronDownloadResult', {
      value: { success: true, filePath: 'C:\\tmp\\large-backup.sql' }
    })
    ;(window as any).electronAPI = { showSaveDialog, writeFile }

    await expect(saveBlob('large-backup.sql', blob, { onSaved })).resolves.toBe(true)
    expect(showSaveDialog).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()
    expect(onSaved).toHaveBeenCalledWith('C:\\tmp\\large-backup.sql')
  })

  it('returns false for a canceled streamed Electron download', async () => {
    const blob = new Blob([]) as any
    Object.defineProperty(blob, '__magicElectronDownloadResult', {
      value: { success: false, canceled: true }
    })

    await expect(saveBlob('large-backup.sql', blob)).resolves.toBe(false)
  })

  it('uses an anchor download in the browser', async () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    await expect(saveBlob('data.csv', textBlob('a,b'))).resolves.toBe(true)
    expect(createObjectURL).toHaveBeenCalledOnce()
    expect(click).toHaveBeenCalledOnce()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test')
  })
})
