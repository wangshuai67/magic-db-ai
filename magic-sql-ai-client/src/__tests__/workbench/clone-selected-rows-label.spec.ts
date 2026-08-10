import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../..')
const read = (relativePath: string) => readFileSync(resolve(root, relativePath), 'utf8')

describe('数据表格克隆行文案', () => {
  it('工具栏将选中行操作明确标记为克隆', () => {
    const outputPanel = read('src/components/workbench/OutputPanel.vue')

    expect(outputPanel).toContain('<el-tooltip content="克隆选中行" placement="top">')
    expect(outputPanel).not.toContain('<el-tooltip content="复制选中行" placement="top">')
  })

  it('数据表右键菜单和克隆成功提示使用一致文案', () => {
    const dataTab = read('src/components/workbench/tabs/DataTab.vue')
    const workbench = read('src/views/WorkbenchView.vue')

    expect(dataTab).toContain("{ label: '克隆行', action: 'duplicate-row' }")
    expect(dataTab).toContain('ElMessage.success(`已克隆 ${rows.length} 行，请编辑后提交`)')
    expect(workbench).toContain('ElMessage.success(`已克隆 ${rows.length} 行，请编辑后提交`)')
    expect(dataTab).not.toContain("{ label: '复制行', action: 'duplicate-row' }")
  })
})
