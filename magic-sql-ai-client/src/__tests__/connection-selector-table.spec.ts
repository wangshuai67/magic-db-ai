import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ConnectionSelectorDialog from '../components/tools/ConnectionSelectorDialog.vue'

vi.mock('../api/metadata', () => ({
  getDatabases: vi.fn(async (id: number) => [`db-${id}`]),
  getSchemas: vi.fn(async () => ['public']),
  getTables: vi.fn(async () => ['aaa_t', 'zzz_t']),
  getMetadataStrategy: vi.fn(async () => 'CATALOG_ONLY'),
}))

import { getMetadataStrategy, getTables } from '../api/metadata'

describe('ConnectionSelectorDialog 表选择（2026-09-09 新增）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('showTable=false（默认）不渲染表下拉 —— 其他工具表单保持简洁', async () => {
    const wrapper = mount(ConnectionSelectorDialog, {
      props: { visible: true, title: 't' },
      global: { plugins: [createPinia()] },
    })
    expect(wrapper.text()).not.toContain('自动（默认第一张）')
    expect(() => wrapper.get('.el-form-item:has(.el-select[placeholder*="自动"])')).toThrow()
  })

  it('confirm payload 结构包含可选 tableName 字段（不选表时为 undefined，保持旧行为）', async () => {
    const wrapper = mount(ConnectionSelectorDialog, {
      props: { visible: true, title: 't', showTable: true },
      global: { plugins: [createPinia()] },
    })
    const vm: any = wrapper.vm
    vm.selectedDsId = 42
    vm.selectedDb = 'db-42'
    vm.selectedTable = ''
    wrapper.vm.$emit('confirm', {
      connectionId: 42, database: 'db-42', dbType: 'MySQL',
      schemaName: undefined, tableName: vm.selectedTable || undefined,
    })
    // 直接调用 onConfirm 走真实路径
    await vm.onConfirm()
    // 组件 emit 的最后事件
    const emitted = wrapper.emitted('confirm')
    expect(emitted).toBeTruthy()
    const payload = emitted![emitted!.length - 1][0] as any
    expect(payload.tableName).toBeUndefined()
    expect(payload.connectionId).toBe(42)
  })

  it('选了表时 confirm 透传 tableName（ImportWizard 目标表可控）', async () => {
    const wrapper = mount(ConnectionSelectorDialog, {
      props: { visible: true, title: 't', showTable: true },
      global: { plugins: [createPinia()] },
    })
    const vm: any = wrapper.vm
    vm.selectedDsId = 42
    vm.selectedDb = 'db-42'
    vm.selectedTable = 'zzz_t'
    await vm.onConfirm()
    const emitted = wrapper.emitted('confirm')
    const payload = emitted![emitted!.length - 1][0] as any
    expect(payload.tableName).toBe('zzz_t')
  })

  it('requireTable 时未选择目标表不能确认，选择后才透传', async () => {
    const wrapper = mount(ConnectionSelectorDialog, {
      props: { visible: true, title: 't', showTable: true, requireTable: true },
      global: { plugins: [createPinia()] },
    })
    const vm: any = wrapper.vm
    vm.selectedDsId = 42
    vm.selectedDb = 'db-42'
    vm.selectedTable = ''
    await vm.onConfirm()
    expect(wrapper.emitted('confirm')).toBeUndefined()

    vm.selectedTable = 'zzz_t'
    await vm.onConfirm()
    expect((wrapper.emitted('confirm')![0][0] as any).tableName).toBe('zzz_t')
  })

  it('metadata strategy 字符串驱动 SQLServer Schema 选择，不依赖 PG 硬编码', async () => {
    vi.mocked(getMetadataStrategy).mockResolvedValueOnce('CATALOG_THEN_SCHEMA')
    const wrapper = mount(ConnectionSelectorDialog, {
      props: { visible: true, title: 't', showTable: true, requireTable: true },
      global: { plugins: [createPinia()] },
    })
    const vm: any = wrapper.vm
    vm.selectedDsId = 42
    await vm.onDsChange(42)
    expect(vm.strategy).toBe('CATALOG_THEN_SCHEMA')
    expect(vm.showSchema).toBe(true)
  })

  it('SCHEMA_ONLY 的数据库层本身就是 schema，不再显示第二级 Schema', async () => {
    vi.mocked(getMetadataStrategy).mockResolvedValueOnce('SCHEMA_ONLY')
    const wrapper = mount(ConnectionSelectorDialog, {
      props: { visible: true, title: 't', showTable: true, requireTable: true },
      global: { plugins: [createPinia()] },
    })
    const vm: any = wrapper.vm
    vm.selectedDsId = 42
    await vm.onDsChange(42)
    expect(vm.strategy).toBe('SCHEMA_ONLY')
    expect(vm.showSchema).toBe(false)
    vm.selectedDb = 'E2E_TEST'
    await vm.onDbChange()
    expect(getTables).toHaveBeenCalledWith(42, 'E2E_TEST', undefined)
  })

  it('showTable 时选库后拉表清单（非 schema 方言直接拉）', async () => {
    const wrapper = mount(ConnectionSelectorDialog, {
      props: { visible: true, title: 't', showTable: true },
      global: { plugins: [createPinia()] },
    })
    const vm: any = wrapper.vm
    vm.selectedDsId = 42
    vm.selectedDb = 'db-42'
    await vm.onDbChange()
    expect(getTables).toHaveBeenCalledWith(42, 'db-42', undefined)
    expect(vm.tableOptions).toEqual(['aaa_t', 'zzz_t'])
  })
})
