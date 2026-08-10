import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * 供应商编辑弹窗的高度约束回归。
 *
 * 历史上踩过三个坑，都在这里锁住：
 * 1. 弹窗没有封顶高度、body 不滚动 —— 内容少留大片空白，内容多顶到任务栏。
 * 2. 布局规则写进 scoped 块 —— 弹窗 append-to-body 后 DOM 脱离组件，data-v
 *    选择器命中不到，规则形同虚设（底部空白 + 最外层出现大滚动条）。
 * 3. 选择器写成 ".provider-dialog .el-dialog"（后代）—— 实际上 provider-dialog
 *    类落在 .el-dialog 元素自身，后代选择器永远匹配不到。
 */
describe('供应商编辑弹窗布局', () => {
  const source = readFileSync(
    resolve(__dirname, '../views/SettingsView.vue'),
    'utf-8'
  )

  function ruleBody(selector: string): string {
    const start = source.indexOf(selector)
    expect(start, `找不到样式规则 ${selector}`).toBeGreaterThan(-1)
    const open = source.indexOf('{', start)
    const close = source.indexOf('}', open)
    return source.slice(open + 1, close)
  }

  it('弹窗 teleport 到 body，避免嵌套在外层设置弹窗里受其样式泄漏影响', () => {
    const start = source.indexOf('v-model="providerDialogVisible"')
    expect(start, '找不到供应商编辑弹窗').toBeGreaterThan(-1)
    const tag = source.slice(start, source.indexOf('>', start))
    expect(tag).toContain('append-to-body')
  })

  it('弹窗框架布局规则必须在非 scoped 样式块中（teleport 后 scoped 选择器失效）', () => {
    const ruleStart = source.indexOf('.provider-dialog.el-dialog {')
    expect(ruleStart, '找不到 .provider-dialog.el-dialog 规则').toBeGreaterThan(-1)
    // 往前找最近的 <style ...> 开标签，不能带 scoped
    const styleOpen = source.lastIndexOf('<style', ruleStart)
    const styleTag = source.slice(styleOpen, source.indexOf('>', styleOpen) + 1)
    expect(styleTag, '弹窗框架规则所在样式块不能是 scoped').not.toContain('scoped')
  })

  it('弹窗整体封顶在视口内，不会顶到任务栏', () => {
    // provider-dialog 类落在 .el-dialog 元素自身，必须用连体选择器而非后代选择器
    const rule = ruleBody('.provider-dialog.el-dialog {')

    const maxHeight = /max-height:\s*(\d+)vh/.exec(rule)
    expect(maxHeight, 'el-dialog 必须有 vh 封顶').not.toBeNull()
    expect(Number(maxHeight![1])).toBeLessThanOrEqual(85)

    // 上下留白 + 封顶高度不能超过视口，否则依然会压到任务栏
    const margin = /margin:\s*(\d+)vh[^;]*?(\d+)vh/.exec(rule)
    expect(margin, 'el-dialog 需要显式的上下 vh 外边距').not.toBeNull()
    const total = Number(maxHeight![1]) + Number(margin![1]) + Number(margin![2])
    expect(total).toBeLessThanOrEqual(100)
  })

  it('高度贴合内容，内容少时不留底部空白', () => {
    const rule = ruleBody('.provider-dialog.el-dialog {')
    expect(rule).toMatch(/height:\s*auto/)
    expect(rule).toMatch(/flex-direction:\s*column/)
  })

  it('只有 body 滚动，header 和 footer 固定', () => {
    const body = ruleBody('.provider-dialog .el-dialog__body {')
    expect(body).toMatch(/overflow-y:\s*auto/)
    // flex: 1 才会在空间不足时收缩出滚动条；min-height:0 是 flex 子项能收缩的前提
    expect(body).toMatch(/flex:\s*1/)
    expect(body).toMatch(/min-height:\s*0/)

    const fixed = ruleBody('.provider-dialog .el-dialog__header,')
    expect(fixed).toMatch(/flex:\s*0 0 auto/)
  })

  it('弹窗宽度收敛到 600px 以内', () => {
    const declared = /:title="providerDialogTitle"\s*\n\s*width="(\d+)px"/.exec(source)
    expect(declared, '找不到弹窗 width 声明').not.toBeNull()
    expect(Number(declared![1])).toBeLessThanOrEqual(600)
  })

  /**
   * 模型下拉必须允许手工输入：供应商随时上新模型，后端内置目录和 /models 接口
   * 都可能滞后；Azure 之类走 deployment name 的供应商更是只能手输。
   */
  it('模型下拉允许手工输入模型名', () => {
    const start = source.indexOf('v-model="providerForm.model"')
    expect(start, '找不到模型下拉').toBeGreaterThan(-1)
    const select = source.slice(start, source.indexOf('</el-select>', start))

    expect(select).toContain('allow-create')
    expect(select).toContain('filterable')
    // 没有 default-first-option 时，敲完模型名直接回车不会选中新建项
    expect(select).toContain('default-first-option')
  })
})
