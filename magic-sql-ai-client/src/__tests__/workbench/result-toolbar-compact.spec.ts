import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')
const outputPanel = readFileSync(resolve(root, 'src/components/workbench/OutputPanel.vue'), 'utf8')

describe('结果工具栏紧凑布局', () => {
  it('导入/导出/对比改为图标按钮，不再占用文字按钮宽度', () => {
    // 导入：图标按钮 + tooltip + aria-label
    expect(outputPanel).toContain('content="导入数据（Excel / CSV）"')
    expect(outputPanel).toMatch(/<el-button class="wb-icon-btn c-blue" :icon="Upload"[^>]*aria-label="导入"[^>]*@click="openImportPicker"/)
    // 导出：下拉触发器改为纯图标
    expect(outputPanel).toMatch(/<el-button class="wb-icon-btn c-green" :icon="Download"[^>]*aria-label="导出"/)
    // 对比：保留 tooltip，按钮本身不再带文字
    expect(outputPanel).toMatch(/content="对比选中行"[\s\S]{0,200}class="wb-icon-btn c-blue"[\s\S]{0,300}aria-label="对比"[\s\S]{0,200}openRowCompare/)
  })

  it('旧的文字按钮已移除，避免工具栏横向溢出', () => {
    expect(outputPanel).not.toContain('@click="openImportPicker">导入</el-button>')
    expect(outputPanel).not.toContain('class="wb-mini-btn c-green" :icon="Download"')
    expect(outputPanel).not.toMatch(/@click="openRowCompare"\s*>\s*对比/)
  })

  it('AI 问数与 DDL 保留文字入口', () => {
    expect(outputPanel).toContain('<span>AI 问数</span>')
    expect(outputPanel).toMatch(/class="wb-mini-btn c-slate"[^>]*>DDL<\/el-button>/)
  })

  it('当前页搜索框可弹性收缩且有最小宽度，不会被挤没', () => {
    expect(outputPanel).toMatch(/\.result-filter \{[^}]*width:\s*200px/)
    expect(outputPanel).toMatch(/\.result-filter \{[^}]*flex:\s*0 1 auto/)
    expect(outputPanel).toMatch(/\.result-filter \{[^}]*min-width:\s*120px/)
  })
})
