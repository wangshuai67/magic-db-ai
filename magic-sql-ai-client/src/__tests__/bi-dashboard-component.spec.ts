import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import BiDashboard from '@/components/tools/BiDashboard.vue'

const mocks = vi.hoisted(() => ({
  listDashboards: vi.fn(),
  getDashboard: vi.fn(),
  createDashboard: vi.fn(),
  updateDashboard: vi.fn(),
  deleteDashboard: vi.fn(),
  getDataSourceList: vi.fn(),
  executeSelect: vi.fn()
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
vi.mock('@/components/charts/ChartCanvas.vue', () => ({
  default: defineComponent({ name: 'ChartCanvas', setup: () => () => h('div', { class: 'chart-canvas-stub' }) })
}))

const ButtonStub = defineComponent({
  name: 'ElButton',
  props: ['loading', 'disabled'],
  emits: ['click'],
  setup(props, { emit, slots }) {
    return () => h('button', {
      disabled: props.disabled,
      onClick: (event: MouseEvent) => emit('click', event)
    }, slots.default?.())
  }
})

const InputStub = defineComponent({
  name: 'ElInput',
  props: ['modelValue', 'placeholder'],
  emits: ['update:modelValue', 'input'],
  setup(props, { emit }) {
    return () => h('input', {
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

function mountDashboard() {
  return mount(BiDashboard, {
    global: {
      directives: { loading: () => undefined },
      stubs: {
        ElButton: ButtonStub,
        ElInput: InputStub,
        ElDialog: true,
        ElForm: true,
        ElFormItem: true,
        ElSelect: true,
        ElOption: true,
        ElRadioGroup: true,
        ElRadioButton: true,
        ElSwitch: true,
        ChartCanvas: true
      }
    }
  })
}

async function clickButton(wrapper: ReturnType<typeof mountDashboard>, text: string) {
  const button = wrapper.findAll('button').find(item => item.text().includes(text))
  expect(button, `button ${text}`).toBeDefined()
  await button!.trigger('click')
  await nextTick()
}

describe('BiDashboard layout editor', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listDashboards.mockResolvedValue([])
    mocks.getDataSourceList.mockResolvedValue([])
    mocks.createDashboard.mockResolvedValue({ id: 42, name: '新看板', layout: '[]' })
  })

  it('moves and resizes widgets on the 12-column grid, then persists coordinates', async () => {
    const wrapper = mountDashboard()
    await nextTick()
    await clickButton(wrapper, '新建看板')
    await clickButton(wrapper, '添加部件')

    const grid = wrapper.find('.grid-container').element as HTMLElement
    Object.defineProperty(grid, 'clientWidth', { configurable: true, value: 1200 })

    const item = wrapper.find('.grid-item')
    expect(item.attributes('style')).toContain('grid-column: 1 / span 6')
    expect(item.attributes('style')).toContain('grid-row: 1 / span 4')

    await item.find('.widget-drag-handle').trigger('pointerdown', {
      button: 0,
      clientX: 100,
      clientY: 100
    })
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 404, clientY: 252 }))
    window.dispatchEvent(new PointerEvent('pointerup'))
    await nextTick()

    expect(item.attributes('style')).toContain('grid-column: 4 / span 6')
    expect(item.attributes('style')).toContain('grid-row: 3 / span 4')

    await item.find('.widget-resize-handle').trigger('pointerdown', {
      button: 0,
      clientX: 500,
      clientY: 300
    })
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 703, clientY: 452 }))
    window.dispatchEvent(new PointerEvent('pointerup'))
    await nextTick()

    expect(item.attributes('style')).toContain('grid-column: 4 / span 8')
    expect(item.attributes('style')).toContain('grid-row: 3 / span 6')

    await clickButton(wrapper, '保存')
    expect(mocks.createDashboard).toHaveBeenCalledOnce()
    const payload = mocks.createDashboard.mock.calls[0][0]
    expect(JSON.parse(payload.layout)).toEqual([
      expect.objectContaining({ i: 'widget-1', x: 3, y: 2, w: 8, h: 6 })
    ])
  })

  it('clamps movement and resizing to valid grid bounds', async () => {
    const wrapper = mountDashboard()
    await nextTick()
    await clickButton(wrapper, '新建看板')
    await clickButton(wrapper, '添加部件')

    const grid = wrapper.find('.grid-container').element as HTMLElement
    Object.defineProperty(grid, 'clientWidth', { configurable: true, value: 1200 })
    const item = wrapper.find('.grid-item')

    await item.find('.widget-drag-handle').trigger('pointerdown', {
      button: 0,
      clientX: 600,
      clientY: 300
    })
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: -1000, clientY: -1000 }))
    window.dispatchEvent(new PointerEvent('pointerup'))
    await nextTick()
    expect(item.attributes('style')).toContain('grid-column: 1 / span 6')
    expect(item.attributes('style')).toContain('grid-row: 1 / span 4')

    await item.find('.widget-resize-handle').trigger('pointerdown', {
      button: 0,
      clientX: 100,
      clientY: 100
    })
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: -1000, clientY: -1000 }))
    window.dispatchEvent(new PointerEvent('pointerup'))
    await nextTick()
    expect(item.attributes('style')).toContain('grid-column: 1 / span 2')
    expect(item.attributes('style')).toContain('grid-row: 1 / span 2')
  })
})
