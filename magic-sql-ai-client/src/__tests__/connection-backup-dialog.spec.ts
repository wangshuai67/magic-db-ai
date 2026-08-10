import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, inject, provide } from 'vue'
import ConnectionBackupDialog from '../components/connection/ConnectionBackupDialog.vue'

const hoisted = vi.hoisted(() => ({
  exportBackup: vi.fn(),
  inspectBackup: vi.fn(),
  restoreBackup: vi.fn(),
  collectMetadata: vi.fn(),
  applyMetadata: vi.fn(),
  saveBlob: vi.fn(),
  messageSuccess: vi.fn(),
  messageError: vi.fn()
}))

vi.mock('../api/datasource-backup', () => ({
  exportEncryptedBackup: hoisted.exportBackup,
  inspectEncryptedBackup: hoisted.inspectBackup,
  restoreEncryptedBackup: hoisted.restoreBackup
}))

vi.mock('../utils/connectionBackupMetadata', () => ({
  collectConnectionBackupMetadata: hoisted.collectMetadata,
  applyRestoredConnectionMetadata: hoisted.applyMetadata
}))

vi.mock('../utils/fileDownload', () => ({
  saveBlob: hoisted.saveBlob
}))

vi.mock('element-plus', async importOriginal => {
  const actual = await importOriginal<typeof import('element-plus')>()
  return {
    ...actual,
    ElMessage: {
      success: hoisted.messageSuccess,
      warning: vi.fn(),
      error: hoisted.messageError
    }
  }
})

const ElDialogStub = defineComponent({
  name: 'ElDialog',
  inheritAttrs: false,
  props: { modelValue: Boolean, title: String },
  emits: ['update:modelValue'],
  setup(props, { attrs, slots }) {
    return () => props.modelValue
      ? h('section', { ...attrs, class: ['el-dialog-stub', attrs.class], 'data-title': props.title }, [
        slots.default?.(),
        slots.footer?.()
      ])
      : null
  }
})

const ElInputStub = defineComponent({
  name: 'ElInput',
  inheritAttrs: false,
  props: { modelValue: [String, Number], type: String },
  emits: ['update:modelValue'],
  setup(props, { attrs, emit }) {
    return () => h(props.type === 'textarea' ? 'textarea' : 'input', {
      ...attrs,
      value: props.modelValue ?? '',
      onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value)
    })
  }
})

const ElButtonStub = defineComponent({
  name: 'ElButton',
  inheritAttrs: false,
  props: { disabled: Boolean, loading: Boolean },
  setup(props, { attrs, slots }) {
    return () => h('button', {
      ...attrs,
      disabled: props.disabled || props.loading
    }, slots.default?.())
  }
})

const ElRadioGroupStub = defineComponent({
  name: 'ElRadioGroup',
  props: { modelValue: [String, Number, Boolean] },
  emits: ['update:modelValue'],
  setup(props, { slots, emit }) {
    provide('radioGroup', { update: (value: unknown) => emit('update:modelValue', value) })
    return () => h('div', { 'data-model': String(props.modelValue) }, slots.default?.())
  }
})

const ElRadioStub = defineComponent({
  name: 'ElRadio',
  props: { value: [String, Number] },
  setup(props, { slots }) {
    const group = inject<{ update: (value: unknown) => void }>('radioGroup')
    return () => h('label', { onClick: () => group?.update(props.value) }, slots.default?.())
  }
})

const ElAlertStub = defineComponent({
  name: 'ElAlert',
  inheritAttrs: false,
  props: { title: String },
  setup(props, { attrs }) {
    return () => h('div', attrs, props.title)
  }
})

const SlotStub = defineComponent({
  name: 'SlotStub',
  setup(_props, { slots }) {
    return () => h('div', slots.default?.())
  }
})

const stubs = {
  ElDialog: ElDialogStub,
  ElInput: ElInputStub,
  ElButton: ElButtonStub,
  ElRadioGroup: ElRadioGroupStub,
  ElRadio: ElRadioStub,
  ElAlert: ElAlertStub,
  ElTabs: SlotStub,
  ElTabPane: SlotStub,
  ElForm: SlotStub,
  ElFormItem: SlotStub
} as const

const wrappers: VueWrapper[] = []

function mountDialog(props: { visible: boolean } = { visible: true }) {
  const wrapper = mount(ConnectionBackupDialog, { props, global: { stubs } })
  wrappers.push(wrapper)
  return wrapper
}

async function selectBackupFile(wrapper: VueWrapper, file: File) {
  const input = wrapper.find('[data-testid="restore-file-input"]')
  expect(input.exists()).toBe(true)
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
  await input.trigger('change')
}

describe('ConnectionBackupDialog', () => {
  beforeEach(() => vi.clearAllMocks())

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
  })

  it('v-model:visible：visible=false 不渲染内容；弹窗请求关闭时向上同步', () => {
    const hidden = mountDialog({ visible: false })
    expect(hidden.find('.connection-backup-dialog').exists()).toBe(false)

    const wrapper = mountDialog({ visible: true })
    expect(wrapper.find('.connection-backup-dialog').exists()).toBe(true)
    wrapper.findComponent(ElDialogStub).vm.$emit('update:modelValue', false)
    expect(wrapper.emitted('update:visible')).toEqual([[false]])
  })

  it('导出：两次口令不一致时禁用导出；一致后导出并保存 .magicdb-backup', async () => {
    const metadata = { favorites: [3], groups: { 3: '生产' }, tags: {} }
    hoisted.collectMetadata.mockReturnValue(metadata)
    hoisted.exportBackup.mockResolvedValue(new Blob(['encrypted']))
    hoisted.saveBlob.mockResolvedValue(true)

    const wrapper = mountDialog()
    await wrapper.find('[data-testid="export-passphrase"]').setValue('secret-1')
    await wrapper.find('[data-testid="export-passphrase-confirm"]').setValue('secret-2')

    expect(wrapper.find('[data-testid="export-mismatch-alert"]').exists()).toBe(true)
    const submit = wrapper.find('[data-testid="export-submit"]')
    expect(submit.attributes('disabled')).toBeDefined()
    await submit.trigger('click')
    await flushPromises()
    expect(hoisted.exportBackup).not.toHaveBeenCalled()

    await wrapper.find('[data-testid="export-passphrase-confirm"]').setValue('secret-1')
    expect(wrapper.find('[data-testid="export-mismatch-alert"]').exists()).toBe(false)
    await wrapper.find('[data-testid="export-submit"]').trigger('click')
    await flushPromises()

    expect(hoisted.collectMetadata).toHaveBeenCalledTimes(1)
    expect(hoisted.exportBackup).toHaveBeenCalledWith('secret-1', metadata)
    expect(hoisted.saveBlob).toHaveBeenCalledTimes(1)
    const [filename, blob] = hoisted.saveBlob.mock.calls[0]
    expect(filename).toMatch(/^magic-connections-backup-\d{8}-\d{4}\.magicdb-backup$/)
    expect(blob).toBeInstanceOf(Blob)
    expect(hoisted.messageSuccess).toHaveBeenCalledWith('备份文件已保存')
  })

  it('导出：用户取消保存对话框时不提示成功', async () => {
    hoisted.collectMetadata.mockReturnValue({ favorites: [], groups: {}, tags: {} })
    hoisted.exportBackup.mockResolvedValue(new Blob(['encrypted']))
    hoisted.saveBlob.mockResolvedValue(false)

    const wrapper = mountDialog()
    await wrapper.find('[data-testid="export-passphrase"]').setValue('secret-1')
    await wrapper.find('[data-testid="export-passphrase-confirm"]').setValue('secret-1')
    await wrapper.find('[data-testid="export-submit"]').trigger('click')
    await flushPromises()

    expect(hoisted.exportBackup).toHaveBeenCalledTimes(1)
    expect(hoisted.messageSuccess).not.toHaveBeenCalled()
  })

  it('恢复：选文件+口令→预览→选 RENAME 策略→恢复→展示结果并 emit restored', async () => {
    const file = new File(['encrypted'], 'backup.magicdb-backup')
    const clientMetadata = { favorites: [1], groups: { 1: '生产' }, tags: {} }
    const inspectResult = {
      connectionCount: 2,
      exportedAt: '2026-08-01 10:00',
      connections: [
        { name: '订单库', dbType: 'MySQL' },
        { name: '分析库', dbType: 'PostgreSQL' }
      ],
      clientMetadata
    }
    const restoreResult = {
      total: 2,
      created: 1,
      skipped: 0,
      renamed: 1,
      overwritten: 0,
      failed: 0,
      errors: [],
      dataSourceIdMap: { 1: 101 }
    }
    hoisted.inspectBackup.mockResolvedValue(inspectResult)
    hoisted.restoreBackup.mockResolvedValue(restoreResult)

    const wrapper = mountDialog()
    // 未选文件/口令时预览不可用
    expect(wrapper.find('[data-testid="inspect-submit"]').attributes('disabled')).toBeDefined()

    await selectBackupFile(wrapper, file)
    await wrapper.find('[data-testid="restore-passphrase"]').setValue('pw-123')
    await wrapper.find('[data-testid="inspect-submit"]').trigger('click')
    await flushPromises()

    expect(hoisted.inspectBackup).toHaveBeenCalledWith(file, 'pw-123')
    const preview = wrapper.find('[data-testid="inspect-preview"]')
    expect(preview.exists()).toBe(true)
    expect(preview.text()).toContain('共 2 个连接')
    expect(preview.text()).toContain('订单库')
    expect(preview.text()).toContain('分析库')

    // 默认策略 SKIP，切换为 RENAME
    const renameRadio = wrapper.findAll('label').find(item => item.text().includes('重命名后导入'))
    expect(renameRadio).toBeTruthy()
    await renameRadio!.trigger('click')

    await wrapper.find('[data-testid="restore-submit"]').trigger('click')
    await flushPromises()

    expect(hoisted.restoreBackup).toHaveBeenCalledWith(file, 'pw-123', 'RENAME')
    expect(hoisted.applyMetadata).toHaveBeenCalledWith(clientMetadata, { 1: 101 })
    expect(wrapper.emitted('restored')).toEqual([[restoreResult]])
    const summary = wrapper.find('[data-testid="restore-result-summary"]')
    expect(summary.text()).toContain('新增 1')
    expect(summary.text()).toContain('重命名 1')
    expect(hoisted.messageSuccess).toHaveBeenCalledWith('连接备份已恢复')
  })

  it('恢复：预览失败不展示预览区；恢复失败不 emit restored', async () => {
    hoisted.inspectBackup.mockRejectedValue(new Error('口令错误'))
    const file = new File(['encrypted'], 'backup.magicdb-backup')

    const wrapper = mountDialog()
    await selectBackupFile(wrapper, file)
    await wrapper.find('[data-testid="restore-passphrase"]').setValue('wrong')
    await wrapper.find('[data-testid="inspect-submit"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="inspect-preview"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="restore-submit"]').exists()).toBe(false)

    // 修正口令预览成功后再恢复失败
    const inspectResult = { connectionCount: 1, connections: [{ name: '订单库' }], clientMetadata: null }
    hoisted.inspectBackup.mockResolvedValue(inspectResult)
    hoisted.restoreBackup.mockRejectedValue(new Error('恢复失败'))
    await wrapper.find('[data-testid="inspect-submit"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="inspect-preview"]').exists()).toBe(true)

    await wrapper.find('[data-testid="restore-submit"]').trigger('click')
    await flushPromises()

    expect(hoisted.restoreBackup).toHaveBeenCalledWith(file, 'wrong', 'SKIP')
    expect(wrapper.emitted('restored')).toBeUndefined()
    expect(wrapper.find('[data-testid="restore-result"]').exists()).toBe(false)
    // 无 dataSourceIdMap/clientMetadata 时不应用本地元数据
    expect(hoisted.applyMetadata).not.toHaveBeenCalled()
  })

  it('恢复：结果含错误列表时逐条展示', async () => {
    const file = new File(['encrypted'], 'backup.magicdb-backup')
    hoisted.inspectBackup.mockResolvedValue({
      connectionCount: 2,
      connections: [{ name: 'A' }, { name: 'B' }],
      clientMetadata: null
    })
    hoisted.restoreBackup.mockResolvedValue({
      total: 2,
      created: 1,
      skipped: 0,
      renamed: 0,
      overwritten: 0,
      failed: 1,
      errors: ['连接 B 解密失败'],
      dataSourceIdMap: { 1: 101 }
    })

    const wrapper = mountDialog()
    await selectBackupFile(wrapper, file)
    await wrapper.find('[data-testid="restore-passphrase"]').setValue('pw-123')
    await wrapper.find('[data-testid="inspect-submit"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-testid="restore-submit"]').trigger('click')
    await flushPromises()

    const errors = wrapper.find('[data-testid="restore-result-errors"]')
    expect(errors.exists()).toBe(true)
    expect(errors.text()).toContain('连接 B 解密失败')
    expect(wrapper.find('[data-testid="restore-result-summary"]').text()).toContain('失败 1')
    // clientMetadata 为 null：不重映射本地元数据，但仍 emit restored
    expect(hoisted.applyMetadata).not.toHaveBeenCalled()
    expect(wrapper.emitted('restored')).toHaveLength(1)
  })
})
