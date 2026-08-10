import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import AskTurnCard from '../components/askdata/AskTurnCard.vue'
import { i18n } from '../i18n'
import { downloadBlob } from '../utils/resultExport'
import type { SqlResult } from '../api/sql'
import type { AskChartMode, AskTurn } from '../utils/askDataConversation'

/**
 * 图表右键菜单：菜单项构成、模式高亮、命令分发、边缘翻转与全局监听清理，
 * 外加导出分支落盘的文件类型（曾经 export-png 走的是 SVG 分支，落盘 .svg）。
 *
 * 光栅化保真度不在单测范围：happy-dom 不做真实 SVG 解码，也没有 canvas 2D 实现，
 * 「导出的 PNG 长得对不对」只能靠 docs/BI问数到看板集成测试.md 步骤 10 手工验证。
 * 这里把 Image / canvas 打桩，验证的是 PNG 分支被正确分发且按 image/png 落盘 .png。
 */

vi.mock('../utils/resultExport', async importOriginal => {
  const actual = await importOriginal<typeof import('../utils/resultExport')>()
  return { ...actual, downloadBlob: vi.fn(async () => true) }
})

const downloadBlobMock = vi.mocked(downloadBlob)

function makeTurn(overrides: Partial<AskTurn> = {}): AskTurn {
  return {
    id: 'turn-1',
    question: '各地区销售额',
    sql: 'SELECT region, amount FROM sales',
    followUps: [],
    status: 'done',
    createdAt: Date.now(),
    ...overrides
  }
}

function makeResult(): SqlResult {
  return {
    success: true,
    message: 'ok',
    columns: ['region', 'amount'],
    data: [
      { region: '华东', amount: 120 },
      { region: '华南', amount: 80 }
    ],
    executionTime: 12,
    sqlType: 'SELECT'
  }
}

function mountCard(turn: AskTurn = makeTurn(), result: SqlResult | null = makeResult()) {
  return mount(AskTurnCard, {
    props: { turn, result, busy: false },
    global: {
      plugins: [i18n],
      stubs: { DataGrid: true, ChartToolbar: true, Teleport: true }
    }
  })
}

function contextMenuEvent(clientX = 100, clientY = 100) {
  return new MouseEvent('contextmenu', { clientX, clientY, bubbles: true, cancelable: true })
}

async function openMenu(wrapper: ReturnType<typeof mountCard>, x = 100, y = 100) {
  await wrapper.find('.chart-context-area').element.dispatchEvent(contextMenuEvent(x, y))
  await nextTick()
}

/**
 * happy-dom 里 `new Image()` 不会真的去解码 blob: URL，onload/onerror 都不触发，
 * 于是 rasterizeSvgToPng 的 Promise 永挂、用例超时。这里把 Image 换成 src 一赋值
 * 就同步回调 onload 的桩，并补上 canvas 的 2D 上下文与 toBlob。
 */
function stubRasterizePipeline() {
  const createObjectURL = vi.fn(() => 'blob:stub-svg')
  const revokeObjectURL = vi.fn()
  Object.assign(URL, { createObjectURL, revokeObjectURL })

  class ImageStub {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    set src(_value: string) {
      queueMicrotask(() => this.onload?.())
    }
  }
  vi.stubGlobal('Image', ImageStub)

  const drawImage = vi.fn()
  const toBlob = vi.fn((cb: (blob: Blob | null) => void) => cb(new Blob(['png'], { type: 'image/png' })))
  /* 只截 canvas；其余标签必须交回原实现，否则 Vue 自己的渲染也会被打断 */
  const nativeCreateElement = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string, ...rest: unknown[]) => {
    if (String(tag).toLowerCase() !== 'canvas') return nativeCreateElement(tag as 'div', ...(rest as []))
    const canvas = nativeCreateElement('canvas')
    Object.assign(canvas, { getContext: () => ({ scale: vi.fn(), drawImage }), toBlob })
    return canvas
  }) as typeof document.createElement)

  return { drawImage, toBlob, revokeObjectURL }
}

describe('AskTurnCard 图表右键菜单', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'zh-CN'
    downloadBlobMock.mockClear()
    downloadBlobMock.mockResolvedValue(true)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('渲染统一答案卡，并把追问 chip 事件转发给问数页面', async () => {
    const wrapper = mountCard(makeTurn({ answer: '**销售额增长**', followUps: ['只看最近 7 天'] }))

    expect(wrapper.findComponent({ name: 'BaseAnswerCard' }).exists()).toBe(true)
    expect(wrapper.find('.answer-text').text()).toContain('销售额增长')
    await wrapper.find('.follow-up-chip').trigger('click')
    expect(wrapper.emitted('follow-up')).toEqual([['只看最近 7 天']])
    wrapper.unmount()
  })

  it('深度分析与趋势预测按钮派发对应 turn，完成后渲染两种卡片', async () => {
    const turn = makeTurn({
      analysis: {
        overview: '总体向上',
        findings: '增长 12%',
        anomalies: '无明显异常',
        visualizationSuggestions: '使用折线图',
        rawResponse: 'raw'
      },
      forecast: {
        slope: 10,
        intercept: 100,
        r2: 0.9,
        confidence: 90,
        direction: 'up',
        points: [
          { label: '1月', value: 100, displayValue: '100', predicted: false },
          { label: '2月', value: 110, displayValue: '110', predicted: false },
          { label: '3月', value: 120, displayValue: '120', predicted: false },
          { label: 'T+1', value: 130, displayValue: '130', predicted: true }
        ],
        ok: true
      }
    })
    const wrapper = mountCard(turn, {
      ...makeResult(),
      data: [
        { region: '1月', amount: 100 },
        { region: '2月', amount: 110 },
        { region: '3月', amount: 120 }
      ]
    })

    const actions = wrapper.findAll('.insight-actions el-button')
    expect(actions.map(button => button.text())).toEqual(['AI 深度分析', '趋势预测'])
    await actions[0].trigger('click')
    await actions[1].trigger('click')
    expect(wrapper.emitted('analyze-result')).toEqual([[turn]])
    expect(wrapper.emitted('forecast-trend')).toEqual([[turn]])
    expect(wrapper.findComponent({ name: 'AnalysisCard' }).exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'PredictionCard' }).exists()).toBe(true)
    expect(wrapper.text()).toContain('总体向上')
    expect(wrapper.text()).toContain('置信度')
    wrapper.unmount()
  })

  it('少于三个图表点时禁用趋势预测但仍可运行 AI 分析', () => {
    const wrapper = mountCard()
    const actions = wrapper.findAll('.insight-actions el-button')
    expect(actions[0].attributes('disabled')).toBe('false')
    expect(actions[1].attributes('disabled')).toBe('true')
    wrapper.unmount()
  })

  it('右键图表区域后菜单可见，含 5 个图表模式与导出/看板项', async () => {
    const wrapper = mountCard()
    expect(wrapper.find('.chart-context-menu').exists()).toBe(false)

    await openMenu(wrapper)

    const menu = wrapper.find('.chart-context-menu')
    expect(menu.exists()).toBe(true)
    const labels = menu.findAll('.chart-context-item').map(item => item.text())
    expect(labels).toEqual([
      '条形',
      '柱状',
      '折线',
      '占比',
      '表格',
      '导出图表 SVG',
      '导出图表 PNG',
      '导出图表数据 CSV',
      '加入看板',
      '复制 SQL',
      '打开到工作台'
    ])
    wrapper.unmount()
  })

  it('无 SQL 的轮次不展示复制 SQL / 在工作台打开', async () => {
    const wrapper = mountCard(makeTurn({ sql: undefined }))
    await openMenu(wrapper)

    const labels = wrapper.findAll('.chart-context-item').map(item => item.text())
    expect(labels).not.toContain('复制 SQL')
    expect(labels).not.toContain('打开到工作台')
    expect(labels).toHaveLength(9)
    wrapper.unmount()
  })

  it('没有图表数据时右键不弹出菜单', async () => {
    const wrapper = mountCard(makeTurn(), { ...makeResult(), columns: [], data: [] })
    await openMenu(wrapper)

    expect(wrapper.find('.chart-context-menu').exists()).toBe(false)
    wrapper.unmount()
  })

  it('当前图表模式高亮，切换模式后高亮跟随', async () => {
    const wrapper = mountCard(makeTurn({ chartMode: 'pie' }))
    await openMenu(wrapper)

    const active = wrapper.findAll('.chart-context-item.is-active')
    expect(active).toHaveLength(1)
    expect(active[0].text()).toBe('占比')

    await wrapper.setProps({ turn: makeTurn({ chartMode: 'line' }) })
    await nextTick()
    expect(wrapper.find('.chart-context-item.is-active').text()).toBe('折线')
    wrapper.unmount()
  })

  it('点击模式项派发 chart-mode-change 并关闭菜单', async () => {
    const wrapper = mountCard()
    await openMenu(wrapper)

    const lineItem = wrapper.findAll('.chart-context-item').find(item => item.text() === '折线')!
    await lineItem.trigger('click')

    const emitted = wrapper.emitted('chart-mode-change')
    expect(emitted).toHaveLength(1)
    const [turn, mode] = emitted![0] as [AskTurn, AskChartMode]
    expect(turn.id).toBe('turn-1')
    expect(mode).toBe('line')
    expect(wrapper.find('.chart-context-menu').exists()).toBe(false)
    wrapper.unmount()
  })

  it('加入看板项派发 add-to-dashboard，携带当前模式', async () => {
    const wrapper = mountCard(makeTurn({ chartMode: 'column' }))
    await openMenu(wrapper)

    await wrapper.findAll('.chart-context-item').find(item => item.text() === '加入看板')!.trigger('click')

    expect(wrapper.emitted('add-to-dashboard')).toEqual([['turn-1', 'column']])
    wrapper.unmount()
  })

  it('在工作台打开项派发 open-workbench，携带 SQL', async () => {
    const wrapper = mountCard()
    await openMenu(wrapper)

    await wrapper.findAll('.chart-context-item').find(item => item.text() === '打开到工作台')!.trigger('click')

    expect(wrapper.emitted('open-workbench')).toEqual([['SELECT region, amount FROM sales']])
    wrapper.unmount()
  })

  it('分隔线只落在分组边界（SVG、加入看板、复制 SQL）', async () => {
    const wrapper = mountCard()
    await openMenu(wrapper)

    const divided = wrapper.findAll('.chart-context-item.is-divided').map(item => item.text())
    expect(divided).toEqual(['导出图表 SVG', '加入看板', '复制 SQL'])
    wrapper.unmount()
  })

  it('导出 SVG 项落盘 .svg，MIME 为 image/svg+xml', async () => {
    const wrapper = mountCard()
    await openMenu(wrapper)

    await wrapper.findAll('.chart-context-item').find(item => item.text() === '导出图表 SVG')!.trigger('click')
    await nextTick()

    expect(downloadBlobMock).toHaveBeenCalledTimes(1)
    const [filename, content, mime] = downloadBlobMock.mock.calls[0]
    expect(filename).toMatch(/\.svg$/)
    expect(mime).toBe('image/svg+xml')
    expect(String(content)).toContain('<svg')
    wrapper.unmount()
  })

  it('导出 PNG 项走 PNG 分支：落盘 .png 而非 .svg，内容是 Blob', async () => {
    const { drawImage, revokeObjectURL } = stubRasterizePipeline()
    const wrapper = mountCard()
    await openMenu(wrapper)

    await wrapper.findAll('.chart-context-item').find(item => item.text() === '导出图表 PNG')!.trigger('click')
    await vi.waitFor(() => expect(downloadBlobMock).toHaveBeenCalledTimes(1))

    const [filename, content, mime] = downloadBlobMock.mock.calls[0]
    /* 这是回归点：修复前这里是 .svg + image/svg+xml */
    expect(filename).toMatch(/\.png$/)
    expect(mime).toBe('image/png')
    expect(content).toBeInstanceOf(Blob)
    expect((content as Blob).type).toBe('image/png')
    /* 确实经过了光栅化，且 object URL 已释放 */
    expect(drawImage).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:stub-svg')
    wrapper.unmount()
  })

  it('导出 CSV 项落盘 .csv', async () => {
    const wrapper = mountCard()
    await openMenu(wrapper)

    await wrapper.findAll('.chart-context-item').find(item => item.text() === '导出图表数据 CSV')!.trigger('click')
    await vi.waitFor(() => expect(downloadBlobMock).toHaveBeenCalledTimes(1))

    expect(downloadBlobMock.mock.calls[0][0]).toMatch(/\.csv$/)
    wrapper.unmount()
  })

  it('贴近右下边缘时菜单向内翻转，不越出视口', async () => {
    const wrapper = mountCard()
    await openMenu(wrapper, window.innerWidth - 2, window.innerHeight - 2)

    const style = wrapper.find('.chart-context-menu').attributes('style') || ''
    const left = Number(/left:\s*([\d.]+)px/.exec(style)?.[1])
    const top = Number(/top:\s*([\d.]+)px/.exec(style)?.[1])
    expect(left).toBeLessThan(window.innerWidth - 2)
    expect(top).toBeLessThan(window.innerHeight - 2)
    expect(left).toBeGreaterThanOrEqual(8)
    expect(top).toBeGreaterThanOrEqual(8)
    wrapper.unmount()
  })

  it('Escape 关闭菜单，关闭后移除全局监听', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const wrapper = mountCard()
    await openMenu(wrapper)

    expect(addSpy.mock.calls.some(call => call[0] === 'keydown')).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()

    expect(wrapper.find('.chart-context-menu').exists()).toBe(false)
    expect(removeSpy.mock.calls.some(call => call[0] === 'keydown')).toBe(true)
    addSpy.mockRestore()
    removeSpy.mockRestore()
    wrapper.unmount()
  })

  it('英文语言包下菜单标签全部有译文，不出现裸 key', async () => {
    i18n.global.locale.value = 'en-US'
    const wrapper = mountCard()
    await openMenu(wrapper)

    const labels = wrapper.findAll('.chart-context-item').map(item => item.text())
    expect(labels).toEqual([
      'Bar',
      'Column',
      'Line',
      'Pie',
      'Table',
      'Export Chart SVG',
      'Export Chart PNG',
      'Export Chart Data CSV',
      'Add to Dashboard',
      'Copy SQL',
      'Open in Workbench'
    ])
    expect(labels.some(label => label.startsWith('askData.'))).toBe(false)
    wrapper.unmount()
  })
})
