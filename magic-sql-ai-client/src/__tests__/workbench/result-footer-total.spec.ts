/**
 * 结果页脚总数区改版（按钮化）。
 *
 * OutputPanel 是 5000+ 行的 SFC，挂载成本高，本仓库对它的惯例是源码断言
 * （见 result-toolbar-compact.spec.ts）。行为侧由 data-tab-pagination-total.spec.ts
 * 通过 DataTab 挂载覆盖（canCountTotal / countingTotal / totalLabelState 的接线）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')
const outputPanel = readFileSync(resolve(root, 'src/components/workbench/OutputPanel.vue'), 'utf8')

describe('结果页脚总数区按钮化', () => {
  it('总数已知才显示「共 N 条」文案，未知时不再铺文案', () => {
    // 新逻辑：文案被 isTotalKnownState 把守
    expect(outputPanel).toContain('v-if="isTotalKnownState"')
    // 旧形态：服务端分页时无条件渲染 totalRowsLabel（会显示"已加载 X 条，总数未知"）
    expect(outputPanel).not.toContain('<template v-if="resultState.serverPaginated">{{ totalRowsLabel }}</template>')
  })

  it('统计中合并为单个按钮：显示「正在统计总数…」，点击即取消', () => {
    expect(outputPanel).toContain('{{ countLabels.countingTotal }}')
    // 旧的独立「取消统计」文字按钮已移除（cancelCount 只作为 title 提示保留）
    expect(outputPanel).not.toContain('>{{ countLabels.cancelCount }}</el-button>')
  })

  it('已知/未知的判定走 isTotalKnown，不拿已加载行数冒充总数', () => {
    expect(outputPanel).toContain("isTotalKnown, paginationTotal")
    expect(outputPanel).toContain('isTotalKnown(resolvedTotalLabelState.value.totalState)')
  })
})
