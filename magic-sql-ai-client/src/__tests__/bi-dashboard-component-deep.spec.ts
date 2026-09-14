import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import BiDashboard from '@/components/tools/BiDashboard.vue'
import type { BiDashboard as DashboardRecord, DashboardWidget } from '@/api/bi-dashboard'

const mocks = vi.hoisted(() => ({
  listDashboards: vi.fn(),
  getDashboard: vi.fn(),
  createDashboard: vi.fn(),
  updateDashboard: vi.fn(),
  deleteDashboard: vi.fn(),
  getDataSourceList: vi.fn(),
  executeSelect: vi.fn(),
  saveText: vi.fn(),
  message: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn()
  },
  confirm: vi.fn()
}))

vi.mock('@/api/bi-dashboard', async importOriginal => {
  const actual = await importOriginal<typeof import('@/api/bi-dashboard')>()
  return {
    ...actual,
    listDashboards: mocks.listDashboards,
    getDashboard: mocks.getDashboard,
    createDashboard: mocks.createDashboard,
    updateDashboard: mocks.updateDashboard,
    deleteDashboard: mocks.deleteDashboard
  }
})
vi.mock('@/api/datasource', () => ({ getDataSourceList: mocks.getDataSourceList }))
vi.mock('@/api/sql', () => ({ executeSelect: mocks.executeSelect }))
vi.mock('@/utils/fileDownload', () => ({ saveText: mocks.saveText }))
vi.mock('element-plus', () => ({
  ElMessage: mocks.message,
  ElMessageBox: { confirm: mocks.confirm }
}))

const ButtonStub = defineComponent({
  name: 'ElButton',
  inheritAttrs: false,
  props: { loading: Boolean, disabled: Boolean },
  emits: ['click'],
  setup(props, { attrs, emit, slots }) {
    return () => h('button', {
      ...attrs,
      disabled: props.disabled || props.loading,
      'data-loading': String(props.loading),
      onClick: (event: MouseEvent) => {
        if (!props.disabled && !props.loading) emit('click', event)
      }
    }, slots.default?.())
  }
})

const InputStub = defineComponent({
  name: 'ElInput',
  inheritAttrs: false,
  props: ['modelValue', 'placeholder', 'type'],
  emits: ['update:modelValue', 'input'],
  setup(props, { attrs, emit }) {
    return () => h(props.type === 'textarea' ? 'textarea' : 'input', {
      ...attrs,
      value: props.modelValue,
      placeholder: props.placeholder,
      onInput: (event: Event) => {
        const value = (event.target as HTMLInputElement).value
        emit('update:modelValue', value)
        emit('input', value)
      }
    })
  }
})

const PassThroughStub = defineComponent({
  inheritAttrs: false,
  setup(_props, { slots }) {
    return () => h('div', slots.default?.())
  }
})

function mountDashboard() {
  return mount(BiDashboard, {
    global: {
      directives: { loading: () => undefined },
      stubs: {
        ElButton: ButtonStub,
        ElInput: InputStub,
        ElDialog: PassThroughStub,
        ElForm: PassThroughStub,
        ElFormItem: PassThroughStub,
        ElSelect: PassThroughStub,
        ElOption: PassThroughStub,
        ElRadioGroup: PassThroughStub,
        ElRadioButton: PassThroughStub,
        ElSwitch: PassThroughStub
      }
    }
  })
}

function widget(overrides: Partial<DashboardWidget> = {}): DashboardWidget {
  return {
    i: 'sales-widget',
    x: 0,
    y: 0,
    w: 6,
    h: 4,
    title: '地区销售指标',
    sql: 'SELECT region, amount FROM sales ORDER BY amount DESC',
    dataSourceId: 9,
    databaseName: 'analytics',
    schemaName: 'public',
    chartMode: 'table',
    showLabel: true,
    thousandsColumns: ['amount'],
    ...overrides
  }
}

function dashboard(overrides: Partial<DashboardRecord> = {}): DashboardRecord {
  return {
    id: 7,
    name: '销售经营看板',
    description: '本月核心指标',
    layout: JSON.stringify([widget()]),
    updateTime: new Date().toISOString(),
    ...overrides
  }
}

function sqlResult(rows: Array<Record<string, unknown>>) {
  return {
    success: true,
    message: 'ok',
    columns: ['region', 'amount'],
    data: rows,
    executionTime: 8,
    sqlType: 'SELECT'
  }
}

async function waitForMounted() {
  await vi.waitFor(() => {
    expect(mocks.listDashboards).toHaveBeenCalledWith(undefined)
    expect(mocks.getDataSourceList).toHaveBeenCalledOnce()
  })
}

async function clickButton(wrapper: ReturnType<typeof mountDashboard>, text: string) {
  const button = wrapper.findAll('button').find(item => item.text().includes(text))
  expect(button, `button ${text}`).toBeDefined()
  await button!.trigger('click')
  await nextTick()
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

describe('BiDashboard 深层组件行为', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.listDashboards.mockResolvedValue([])
    mocks.getDataSourceList.mockResolvedValue([
      { id: 9, name: '分析库' },
      { id: 10, name: '归档库' }
    ])
    mocks.createDashboard.mockResolvedValue({ id: 41, name: '新看板', layout: '[]' })
    mocks.updateDashboard.mockResolvedValue(undefined)
    mocks.deleteDashboard.mockResolvedValue(undefined)
    mocks.saveText.mockResolvedValue(true)
    mocks.confirm.mockResolvedValue('confirm')
  })

  it('初始化按无关键字请求列表和数据源，并把标题、描述、部件数映射到 UI', async () => {
    mocks.listDashboards.mockResolvedValue([dashboard()])
    const wrapper = mountDashboard()
    await waitForMounted()
    await vi.waitFor(() => expect(wrapper.findAll('.dashboard-card')).toHaveLength(1))

    expect(mocks.listDashboards).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.card-header h3').text()).toBe('销售经营看板')
    expect(wrapper.find('.card-description').text()).toBe('本月核心指标')
    expect(wrapper.find('.widget-count').text()).toBe('1 个部件')
    expect(wrapper.find('.update-time').text()).toBe('刚刚')
  })

  it('空列表根据是否有搜索词展示不同空状态，并精确传递修剪后的关键字', async () => {
    const wrapper = mountDashboard()
    await waitForMounted()
    expect(wrapper.find('.empty-state').text()).toBe('还没有看板，点击右上角新建一个')

    const search = wrapper.find('input[placeholder="搜索看板..."]')
    await search.setValue('  财务  ')
    await vi.waitFor(() => expect(mocks.listDashboards).toHaveBeenLastCalledWith('财务'))
    expect(wrapper.find('.empty-state').text()).toBe('未找到匹配的看板')
  })

  it('打开看板时按 id 取详情、精确执行 SQL，并用真实 ChartCanvas 展示标题和指标数据', async () => {
    mocks.listDashboards.mockResolvedValue([dashboard()])
    mocks.getDashboard.mockResolvedValue(dashboard())
    mocks.executeSelect.mockResolvedValue(sqlResult([
      { region: '华东', amount: 1234 },
      { region: '华南', amount: 500 }
    ]))
    const wrapper = mountDashboard()
    await waitForMounted()
    await vi.waitFor(() => expect(wrapper.find('.dashboard-card').exists()).toBe(true))

    await wrapper.find('.dashboard-card').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.chart-data-table').exists()).toBe(true))
    await vi.waitFor(() => expect(wrapper.find('.refresh-time').exists()).toBe(true))

    expect(mocks.getDashboard).toHaveBeenCalledWith(7)
    expect(mocks.executeSelect).toHaveBeenCalledWith({
      dataSourceId: 9,
      databaseName: 'analytics',
      schemaName: 'public',
      sql: 'SELECT region, amount FROM sales ORDER BY amount DESC',
      offset: 0,
      limit: 500
    })
    expect(wrapper.find('.view-title h2').text()).toBe('销售经营看板')
    expect(wrapper.find('.view-title p').text()).toBe('本月核心指标')
    expect(wrapper.find('.widget-title').text()).toBe('地区销售指标')
    expect(wrapper.findAll('.chart-data-table th').map(cell => cell.text())).toEqual([
      'region',
      'amount',
      '占比'
    ])
    expect(wrapper.findAll('.chart-data-table tbody tr').map(row => row.text())).toEqual([
      '华东1,234100%',
      '华南50041%'
    ])
    expect(wrapper.find('.refresh-time').text()).toContain('最后刷新：')
  })

  it('刷新重新执行相同查询、替换旧图表数据，且 loading 期间阻止再次点击', async () => {
    mocks.listDashboards.mockResolvedValue([dashboard()])
    mocks.getDashboard.mockResolvedValue(dashboard())
    mocks.executeSelect.mockResolvedValueOnce(sqlResult([{ region: '旧数据', amount: 10 }]))
    const wrapper = mountDashboard()
    await waitForMounted()
    await vi.waitFor(() => expect(wrapper.find('.dashboard-card').exists()).toBe(true))
    await wrapper.find('.dashboard-card').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('旧数据'))
    await vi.waitFor(() => expect(wrapper.find('.refresh-time').exists()).toBe(true))

    const refresh = deferred<ReturnType<typeof sqlResult>>()
    mocks.executeSelect.mockReturnValueOnce(refresh.promise)
    await clickButton(wrapper, '刷新')
    expect(mocks.executeSelect).toHaveBeenCalledTimes(2)
    const refreshButton = wrapper.findAll('button').find(item => item.text().includes('刷新'))!
    expect(refreshButton.attributes('disabled')).toBeDefined()
    await refreshButton.trigger('click')
    expect(mocks.executeSelect).toHaveBeenCalledTimes(2)

    refresh.resolve(sqlResult([{ region: '新数据', amount: 35 }]))
    await vi.waitFor(() => expect(wrapper.text()).toContain('新数据'))
    expect(wrapper.text()).not.toContain('旧数据')
    expect(mocks.executeSelect.mock.calls[1][0]).toEqual(mocks.executeSelect.mock.calls[0][0])
    expect(refreshButton.attributes('disabled')).toBeUndefined()
  })

  it('导出 HTML 使用当前成功图表数据、稳定文件名和 MIME，取消保存不报成功', async () => {
    mocks.listDashboards.mockResolvedValue([dashboard()])
    mocks.getDashboard.mockResolvedValue(dashboard())
    mocks.executeSelect.mockResolvedValue(sqlResult([{ region: '华东', amount: 1234 }]))
    const wrapper = mountDashboard()
    await waitForMounted()
    await vi.waitFor(() => expect(wrapper.find('.dashboard-card').exists()).toBe(true))
    await wrapper.find('.dashboard-card').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.chart-data-table').exists()).toBe(true))

    await clickButton(wrapper, '导出 HTML')
    expect(mocks.saveText).toHaveBeenCalledOnce()
    const [fileName, html, mime] = mocks.saveText.mock.calls[0]
    expect(fileName).toBe('销售经营看板.html')
    expect(mime).toBe('text/html')
    expect(html).toContain('地区销售指标')
    expect(html).toContain('华东')
    expect(html).toContain('1,234')
    expect(mocks.message.success).toHaveBeenCalledWith('报表已导出')

    mocks.saveText.mockResolvedValueOnce(false)
    mocks.message.success.mockClear()
    await clickButton(wrapper, '导出 HTML')
    expect(mocks.message.success).not.toHaveBeenCalled()
  })

  it('创建成功后再次保存改走更新 API，并持久化真实编辑值与布局 JSON', async () => {
    const wrapper = mountDashboard()
    await waitForMounted()
    await clickButton(wrapper, '新建看板')

    const nameInput = wrapper.find('input[placeholder="看板名称"]')
    const descriptionInput = wrapper.find('input[placeholder="描述（可选）"]')
    await nameInput.setValue('  月度经营看板  ')
    await descriptionInput.setValue('收入与区域拆分')
    await clickButton(wrapper, '添加部件')
    await clickButton(wrapper, '保存')

    expect(mocks.createDashboard).toHaveBeenCalledOnce()
    const createdPayload = mocks.createDashboard.mock.calls[0][0]
    expect(createdPayload.name).toBe('  月度经营看板  ')
    expect(createdPayload.description).toBe('收入与区域拆分')
    expect(JSON.parse(createdPayload.layout)).toEqual([
      expect.objectContaining({
        i: expect.stringMatching(/^widget-/),
        x: 0,
        y: 0,
        w: 6,
        h: 4,
        title: '',
        sql: '',
        dataSourceId: 0,
        chartMode: 'bar'
      })
    ])
    expect(mocks.message.success).toHaveBeenCalledWith('创建成功')

    await nameInput.setValue('月度经营看板 V2')
    await clickButton(wrapper, '保存')
    expect(mocks.createDashboard).toHaveBeenCalledTimes(1)
    expect(mocks.updateDashboard).toHaveBeenCalledOnce()
    expect(mocks.updateDashboard).toHaveBeenCalledWith(
      41,
      expect.objectContaining({ name: '月度经营看板 V2' })
    )
    expect(mocks.message.success).toHaveBeenCalledWith('保存成功')
  })

  it('列表加载和首次部件执行失败时展示后端错误，且不伪造空图表', async () => {
    mocks.listDashboards.mockRejectedValueOnce(new Error('看板服务不可用'))
    const listWrapper = mountDashboard()
    await waitForMounted()
    await vi.waitFor(() => expect(mocks.message.error).toHaveBeenCalledWith('看板服务不可用'))
    expect(listWrapper.find('.dashboard-card').exists()).toBe(false)

    vi.resetAllMocks()
    mocks.listDashboards.mockResolvedValue([dashboard()])
    mocks.getDataSourceList.mockResolvedValue([])
    mocks.getDashboard.mockResolvedValue(dashboard())
    mocks.executeSelect.mockRejectedValue(new Error('SQL 执行超时'))
    const detailWrapper = mountDashboard()
    await waitForMounted()
    await vi.waitFor(() => expect(detailWrapper.find('.dashboard-card').exists()).toBe(true))
    await detailWrapper.find('.dashboard-card').trigger('click')
    await vi.waitFor(() => expect(mocks.executeSelect).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(detailWrapper.find('.widget-error').exists()).toBe(true))

    expect(detailWrapper.find('.widget-error').text()).toBe('SQL 执行超时')
    expect(detailWrapper.find('.chart-canvas').exists()).toBe(false)
  })

  it('刷新在已有成功数据后失败时应隐藏陈旧图表并展示本次错误', async () => {
    mocks.listDashboards.mockResolvedValue([dashboard()])
    mocks.getDashboard.mockResolvedValue(dashboard())
    mocks.executeSelect
      .mockResolvedValueOnce(sqlResult([{ region: '陈旧数据', amount: 88 }]))
      .mockRejectedValueOnce(new Error('刷新查询失败'))
    const wrapper = mountDashboard()
    await waitForMounted()
    await vi.waitFor(() => expect(wrapper.find('.dashboard-card').exists()).toBe(true))
    await wrapper.find('.dashboard-card').trigger('click')
    await vi.waitFor(() => expect(wrapper.text()).toContain('陈旧数据'))
    await vi.waitFor(() => expect(wrapper.find('.refresh-time').exists()).toBe(true))

    await clickButton(wrapper, '刷新')
    await vi.waitFor(() => expect(mocks.executeSelect).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(wrapper.find('.widget-error').exists()).toBe(true))

    expect(wrapper.find('.widget-error').text()).toBe('刷新查询失败')
    expect(wrapper.find('.chart-canvas').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('陈旧数据')
  })

  it('连续搜索响应乱序时只保留最后一次关键字的结果', async () => {
    const wrapper = mountDashboard()
    await waitForMounted()
    const oldSearch = deferred<DashboardRecord[]>()
    const latestSearch = deferred<DashboardRecord[]>()
    mocks.listDashboards
      .mockReturnValueOnce(oldSearch.promise)
      .mockReturnValueOnce(latestSearch.promise)

    const search = wrapper.find('input[placeholder="搜索看板..."]')
    await search.setValue('旧关键字')
    await search.setValue('新关键字')
    expect(mocks.listDashboards.mock.calls.slice(-2).map(call => call[0])).toEqual([
      '旧关键字',
      '新关键字'
    ])

    latestSearch.resolve([dashboard({ id: 9, name: '新结果', layout: '[]' })])
    await vi.waitFor(() => expect(wrapper.text()).toContain('新结果'))
    oldSearch.resolve([dashboard({ id: 8, name: '旧结果', layout: '[]' })])
    await oldSearch.promise
    await nextTick()

    expect(wrapper.text()).toContain('新结果')
    expect(wrapper.text()).not.toContain('旧结果')
  })
})
