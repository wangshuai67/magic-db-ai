import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../api/sql', () => ({ executeSelect: vi.fn(), executeSql: vi.fn() }))
vi.mock('element-plus', async importOriginal => {
  const actual = await importOriginal<typeof import('element-plus')>()
  return {
    ...actual,
    ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  }
})

import ImportWizard from '../components/workbench/ImportWizard.vue'

const componentSource = readFileSync(
  resolve(process.cwd(), 'src/components/workbench/ImportWizard.vue'),
  'utf8',
)

const DialogStub = defineComponent({
  name: 'ElDialog',
  setup(_, { slots }) {
    return () => h('div', [slots.header?.(), slots.default?.(), slots.footer?.()])
  },
})
const UploadStub = defineComponent({
  name: 'ElUpload',
  props: { onChange: Function },
  setup() { return () => h('div', { class: 'upload-stub' }) },
})
const ButtonStub = defineComponent({
  name: 'ElButton',
  props: { disabled: Boolean, loading: Boolean },
  emits: ['click'],
  setup(props, { emit, slots }) {
    return () => h('button', {
      disabled: props.disabled,
      onClick: () => emit('click'),
    }, slots.default?.())
  },
})
const EmptyStub = defineComponent({ setup: () => () => h('div') })
const AlertStub = defineComponent({
  props: { title: String },
  setup(props) { return () => h('div', props.title) },
})

function mountWizard(dbType = 'POSTGRESQL') {
  return shallowMount(ImportWizard, {
    props: {
      visible: true,
      connectionId: 7,
      database: 'shop',
      schemaName: 'public',
      tableName: 'orders',
      tableColumns: ['id', 'name'],
      dbType,
    },
    global: {
      renderStubDefaultSlot: true,
      stubs: {
        'el-dialog': DialogStub,
        'el-upload': UploadStub,
        'el-button': ButtonStub,
        'el-table': EmptyStub,
        'el-table-column': EmptyStub,
        'el-steps': EmptyStub,
        'el-step': EmptyStub,
        'el-icon': EmptyStub,
        'el-select': EmptyStub,
        'el-option': EmptyStub,
        'el-form': EmptyStub,
        'el-form-item': EmptyStub,
        'el-alert': AlertStub,
        'el-progress': EmptyStub,
        'el-tag': EmptyStub,
        DIcon: true,
      },
    },
  })
}

async function clickButton(wrapper: ReturnType<typeof mountWizard>, label: string) {
  const button = wrapper.findAll('button').find(candidate => candidate.text().trim() === label)
  expect(button, `应存在按钮 ${label}`).toBeTruthy()
  await button!.trigger('click')
  await nextTick()
}

describe('ImportWizard 固定目标表契约', () => {
  it('要求调用方提供目标表和列，不接受表清单或自行查询表结构', () => {
    const propsContract = componentSource.match(/defineProps<\{([\s\S]*?)\}>\(\)/)?.[1]

    expect(propsContract).toMatch(/\btableName:\s*string\b/)
    expect(propsContract).toMatch(/\btableColumns:\s*string\[\]/)
    expect(propsContract).not.toMatch(/\btables\s*[?:]:/)
    expect(componentSource).not.toContain('getTableDetail')
  })

  it('ClickHouse 小文件强制走后台导入，普通关系库仍保持前台路径', async () => {
    const clickHouse = mountWizard('CLICKHOUSE')
    const pg = mountWizard('POSTGRESQL')
    const file = new File(['id,name\n1,Alice\n'], 'orders.csv', { type: 'text/csv' })

    for (const wrapper of [clickHouse, pg]) {
      const onChange = wrapper.findComponent(UploadStub).props('onChange') as (file: unknown) => Promise<void>
      await onChange({ raw: file, name: file.name })
      await flushPromises()
      await clickButton(wrapper, '下一步')
      await clickButton(wrapper, '下一步')
      await clickButton(wrapper, '下一步')
    }

    expect(clickHouse.text()).toContain('当前数据库通过后台导入任务写入')
    expect(pg.text()).not.toContain('当前数据库通过后台导入任务写入')

    clickHouse.unmount()
    pg.unmount()
  })

  it('给定固定目标表后可从上传预览推进至执行导入', async () => {
    const wrapper = mountWizard()
    const file = new File(['id,name\n1,Alice\n'], 'orders.csv', { type: 'text/csv' })
    const onChange = wrapper.findComponent(UploadStub).props('onChange') as (file: unknown) => Promise<void>

    await onChange({ raw: file, name: file.name })
    await flushPromises()

    await clickButton(wrapper, '下一步')
    await clickButton(wrapper, '下一步')
    await clickButton(wrapper, '下一步')

    expect(wrapper.findAll('button').some(button => button.text().trim() === '执行导入')).toBe(true)
    expect(wrapper.text()).toContain('orders')

    wrapper.unmount()
  })
})
