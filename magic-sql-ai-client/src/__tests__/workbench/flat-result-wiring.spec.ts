import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const outputPanelSource = readFileSync(resolve(__dirname, '../../components/workbench/OutputPanel.vue'), 'utf8')

/**
 * 本用例只管「一次执行内部的多结果集页签」这一层：批量执行多条 SELECT 时，
 * 结果集要留在同一次运行里以「结果 N」切换，不能拆成多个结果运行标签。
 * 跨执行的结果运行标签（在新结果标签执行、归档、淘汰）由
 * workbench/result-runs.spec.ts 覆盖，两者是并列的两层，这里不再断言对方不存在。
 */
describe('工作台扁平结果接线', () => {
  it('输出面板仅在一次执行包含多个结果集时显示结果集页签', () => {
    expect(outputPanelSource).toContain('resultSets.value.length > 1')
    expect(outputPanelSource).toContain('结果 {{ idx + 1 }}')
  })
})
