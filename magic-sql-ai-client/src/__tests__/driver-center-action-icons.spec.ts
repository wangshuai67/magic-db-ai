import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const source = readFileSync(resolve(__dirname, '../views/DriverCenter.vue'), 'utf-8')

function buttonBlock(translationKey: string): string {
  const keyIndex = source.indexOf(translationKey)
  expect(keyIndex, `模板中应存在 ${translationKey}`).toBeGreaterThan(-1)
  // 向上找到包含该按钮的 <el-button 起点
  const start = source.lastIndexOf('<el-button', keyIndex)
  return source.slice(start, keyIndex + translationKey.length)
}

describe('驱动中心操作按钮图标', () => {
  it('下载驱动使用向下箭头（import）图标', () => {
    const block = buttonBlock('driverCenter.btnDownloadDriver')
    expect(block).toContain('DIcon name="import"')
    expect(block).not.toContain('DIcon name="export"')
  })

  it('上传 JAR 使用向上箭头（export）图标', () => {
    const block = buttonBlock('driverCenter.btnUploadJar')
    expect(block).toContain('DIcon name="export"')
    expect(block).not.toContain('DIcon name="import"')
  })

  it('import 图标为向下箭头，export 图标为向上箭头（防止图标文件本身弄反）', () => {
    const importSvg = readFileSync(resolve(__dirname, '../assets/icons/import.svg'), 'utf-8')
    const exportSvg = readFileSync(resolve(__dirname, '../assets/icons/export.svg'), 'utf-8')
    // import：箭头主体在上方、箭头指向底部托盘（V3→V9 下落）
    expect(importSvg).toContain('M9 3V9')
    // export：箭头主体在下方、箭头向上指出托盘（V12→V6 上升）
    expect(exportSvg).toContain('H9V12H7V6')
  })

  it('主色按钮内的图标强制继承文字色，避免蓝底配蓝图标', () => {
    expect(source).toContain('.el-button--primary :deep(.d-icon svg path) { fill: currentColor; }')
  })
})
