import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')
const outputPanel = readFileSync(resolve(root, 'src/components/workbench/OutputPanel.vue'), 'utf8')
const metaTab = readFileSync(resolve(root, 'src/components/workbench/tabs/MetaTab.vue'), 'utf8')

describe('元数据结果表格高度布局', () => {
  it('元数据标签以只读、仅数据模式复用结果面板', () => {
    expect(metaTab).toMatch(/<OutputPanel[\s\S]*?:data-only="true"[\s\S]*?:read-only="true"/)
  })

  it('数据页和结构页在工具栏隐藏时切换为无工具栏布局', () => {
    expect(outputPanel).toMatch(
      /<el-tab-pane v-if="showDataTab"[^>]*>[\s\S]{0,160}<div class="result-data-wrap" :class="\{ 'without-toolbar': !showDataToolbar \}"/
    )
    expect(outputPanel).toMatch(
      /<el-tab-pane v-if="showStructureTab"[^>]*>[\s\S]{0,160}<div class="result-data-wrap" :class="\{ 'without-toolbar': !showStructureToolbar \}"/
    )
  })

  it('默认三行布局保留工具栏和分页栏，无工具栏时表格占满剩余高度', () => {
    expect(outputPanel).toMatch(
      /\.result-data-wrap \{[^}]*grid-template-rows:\s*auto minmax\(0, 1fr\) auto;/
    )
    expect(outputPanel).toMatch(
      /\.result-data-wrap\.without-toolbar \{[^}]*grid-template-rows:\s*minmax\(0, 1fr\) auto;/
    )
  })
})
