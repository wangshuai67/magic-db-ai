import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveText } from '../utils/fileDownload'

describe('saveText 统一落盘封装', () => {
  beforeEach(() => {
    delete (window as any).electronAPI
  })

  afterEach(() => {
    delete (window as any).electronAPI
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('Electron 分支：走 showSaveDialog + writeFile 并确认真实落盘', async () => {
    const showSaveDialog = vi.fn().mockResolvedValue({ canceled: false, filePath: 'D:/out/schema_diff_a_to_b.sql' })
    const writeFile = vi.fn().mockResolvedValue({ success: true })
    ;(window as any).electronAPI = { showSaveDialog, writeFile }
    const onSaved = vi.fn()

    const saved = await saveText('schema_diff_a_to_b.sql', 'ALTER TABLE t ADD COLUMN c INT;', 'text/sql', { onSaved })

    expect(saved).toBe(true)
    expect(showSaveDialog).toHaveBeenCalledWith({ defaultPath: 'schema_diff_a_to_b.sql' })
    expect(writeFile).toHaveBeenCalledTimes(1)
    const [filePath, buffer] = writeFile.mock.calls[0]
    expect(filePath).toBe('D:/out/schema_diff_a_to_b.sql')
    expect(Buffer.from(buffer).toString('utf-8')).toBe('ALTER TABLE t ADD COLUMN c INT;')
    expect(onSaved).toHaveBeenCalledWith('D:/out/schema_diff_a_to_b.sql')
  })

  it('Electron 分支：用户取消保存对话框时返回 false 且不写文件', async () => {
    const showSaveDialog = vi.fn().mockResolvedValue({ canceled: true })
    const writeFile = vi.fn()
    ;(window as any).electronAPI = { showSaveDialog, writeFile }
    const onSaved = vi.fn()

    const saved = await saveText('a.sql', 'select 1', 'text/sql', { onSaved })

    expect(saved).toBe(false)
    expect(writeFile).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('Electron 分支：写入失败时抛出可诊断错误', async () => {
    const showSaveDialog = vi.fn().mockResolvedValue({ canceled: false, filePath: 'D:/out/a.sql' })
    const writeFile = vi.fn().mockResolvedValue({ success: false, error: '磁盘已满' })
    ;(window as any).electronAPI = { showSaveDialog, writeFile }

    await expect(saveText('a.sql', 'select 1', 'text/sql')).rejects.toThrow('磁盘已满')
  })

  it('无 Electron 分支：回退 blob URL + a.click，行为不回退', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:mock-url')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }))
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    const saved = await saveText('ddl-change-history.md', '# 标题', 'text/markdown')

    expect(saved).toBe(true)
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    const blob = createObjectURL.mock.calls[0][0] as Blob
    expect(blob.type).toBe('text/markdown;charset=utf-8')
    expect(await blob.text()).toBe('# 标题')
    expect(clickSpy).toHaveBeenCalledTimes(1)
  })

  it('mime 未带 charset 时自动补 utf-8', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:mock-url')
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }))
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    await saveText('a.json', '{}', 'application/json')

    const blob = createObjectURL.mock.calls[0][0] as Blob
    expect(blob.type).toBe('application/json;charset=utf-8')
  })
})

describe('手写下载点已统一走封装（源码抽查）', () => {
  const srcRoot = resolve(__dirname, '..')

  function readSource(rel: string) {
    return readFileSync(resolve(srcRoot, rel), 'utf-8')
  }

  const textCases: { file: string; filenameHint: string }[] = [
    { file: 'views/SchemaCompare.vue', filenameHint: 'schema_diff_' },
    { file: 'views/SchemaChangeHistory.vue', filenameHint: 'ddl-change-history' },
    { file: 'views/ToolsPage.vue', filenameHint: '_ddl.sql' },
    { file: 'components/tools/ToolLauncherDialog.vue', filenameHint: '_ddl.sql' },
    { file: 'components/tools/DataDictionary.vue', filenameHint: 'saveText' },
    { file: 'components/tools/ErModeling.vue', filenameHint: '_er_forward.sql' },
  ]

  for (const { file, filenameHint } of textCases) {
    it(`${file} 调用 saveText 且不再手写 createObjectURL`, () => {
      const source = readSource(file)
      expect(source).toContain('saveText')
      expect(source).not.toContain('URL.createObjectURL')
      expect(source).toContain(filenameHint)
    })
  }

  it('ErDiagram.vue 调用 saveBlob 且不再用 a.click 直接下载', () => {
    const source = readSource('components/workbench/ErDiagram.vue')
    expect(source).toContain('saveBlob')
    expect(source).not.toContain('URL.createObjectURL')
    expect(source).not.toContain('a.click()')
    expect(source).toContain('er_${props.database')
  })
})
