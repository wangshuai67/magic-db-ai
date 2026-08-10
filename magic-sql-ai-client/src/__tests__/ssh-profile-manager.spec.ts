/**
 * SshProfileManagerDialog 组件级测试。
 *
 * mock 说明：
 * - ../api/ssh-profile 用 vi.mock 整体替换，避免真实请求；useSshProfiles 不 mock，
 *   走真实 composable，顺带覆盖其加载/刷新/删除冲突抛出逻辑。
 * - ElMessage / ElMessageBox 替换为 vi.fn，断言删除 409 时本地展示后端 message。
 * - el-dialog / el-table 等用轻量 stub，复刻 modelValue=true 才渲染插槽的可见性语义。
 */

import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, inject, provide, ref, toRef, type Ref } from 'vue'
import type { SshProfile } from '../api/ssh-profile'

const hoisted = vi.hoisted(() => ({
  getSshProfileList: vi.fn(),
  getSshProfileDetail: vi.fn(),
  createSshProfile: vi.fn(),
  updateSshProfile: vi.fn(),
  deleteSshProfile: vi.fn(),
  messageSuccess: vi.fn(),
  messageError: vi.fn(),
  messageWarning: vi.fn(),
  msgboxConfirm: vi.fn()
}))

vi.mock('../api/ssh-profile', () => ({
  getSshProfileList: hoisted.getSshProfileList,
  getSshProfileDetail: hoisted.getSshProfileDetail,
  createSshProfile: hoisted.createSshProfile,
  updateSshProfile: hoisted.updateSshProfile,
  deleteSshProfile: hoisted.deleteSshProfile
}))

vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('element-plus')>()
  return {
    ...actual,
    ElMessage: {
      success: hoisted.messageSuccess,
      error: hoisted.messageError,
      warning: hoisted.messageWarning
    },
    ElMessageBox: {
      confirm: hoisted.msgboxConfirm
    }
  }
})

import SshProfileManagerDialog from '../components/connection/SshProfileManagerDialog.vue'

const PROFILES: SshProfile[] = [
  {
    id: 1,
    name: '生产跳板机',
    host: '192.0.2.1',
    port: 22,
    username: 'ops',
    authType: 'password',
    hasPassword: true,
    hasPrivateKey: false,
    hasPassphrase: false,
    timeout: 10,
    usageCount: 3
  },
  {
    id: 2,
    name: '测试网关',
    host: '198.51.100.2',
    port: 2222,
    username: 'dev',
    authType: 'key',
    hasPassword: false,
    hasPrivateKey: true,
    hasPassphrase: true,
    timeout: 20,
    usageCount: 0
  }
]

// modelValue=true 才渲染插槽，复刻真实 el-dialog 的可见性语义
const ElDialogStub = defineComponent({
  name: 'ElDialog',
  props: {
    modelValue: { type: Boolean, default: false },
    title: { type: String, default: '' }
  },
  setup(props, { slots }) {
    return () =>
      props.modelValue
        ? h('div', { class: 'el-dialog-stub', 'data-title': props.title }, [
            slots.default?.(),
            slots.footer?.()
          ])
        : null
  }
})

const tableRowsKey = Symbol('tableRows')

const ElTableStub = defineComponent({
  name: 'ElTable',
  props: { data: { type: Array, default: () => [] } },
  setup(props, { slots }) {
    provide(tableRowsKey, toRef(props, 'data') as Ref<any[]>)
    return () =>
      h('div', { class: 'el-table-stub' }, [
        slots.default?.(),
        // 复刻真实 el-table：仅数据为空时才渲染 empty 插槽
        props.data.length === 0 ? slots.empty?.() : null
      ])
  }
})

const ElTableColumnStub = defineComponent({
  name: 'ElTableColumn',
  props: { label: String, prop: String },
  setup(props, { slots }) {
    const rows = inject<Ref<any[]>>(tableRowsKey, ref([]))
    return () =>
      h(
        'div',
        { class: 'el-table-column-stub', 'data-label': props.label },
        rows.value.flatMap((row) =>
          slots.default
            ? slots.default({ row })
            : [h('span', { class: 'el-table-cell-stub' }, row?.[props.prop ?? ''])]
        )
      )
  }
})

const ElButtonStub = defineComponent({
  name: 'ElButton',
  inheritAttrs: false,
  props: { disabled: Boolean, loading: Boolean },
  setup(props, { attrs, slots }) {
    return () =>
      h(
        'button',
        { ...attrs, class: 'el-button-stub', disabled: props.disabled },
        slots.default?.()
      )
  }
})

const ElInputStub = defineComponent({
  name: 'ElInput',
  props: {
    modelValue: { type: String, default: '' },
    type: { type: String, default: '' },
    placeholder: { type: String, default: '' }
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () =>
      h(props.type === 'textarea' ? 'textarea' : 'input', {
        class: 'el-input-stub',
        placeholder: props.placeholder,
        value: props.modelValue,
        onInput: (e: Event) =>
          emit('update:modelValue', (e.target as HTMLInputElement).value)
      })
  }
})

const ElInputNumberStub = defineComponent({
  name: 'ElInputNumber',
  props: { modelValue: { type: Number, default: 0 } },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () =>
      h('input', {
        class: 'el-input-number-stub',
        type: 'number',
        value: props.modelValue,
        onInput: (e: Event) =>
          emit('update:modelValue', Number((e.target as HTMLInputElement).value))
      })
  }
})

const radioGroupKey = Symbol('radioGroup')

const ElRadioGroupStub = defineComponent({
  name: 'ElRadioGroup',
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { emit, slots }) {
    provide(radioGroupKey, {
      modelValue: toRef(props, 'modelValue'),
      update: (v: string) => emit('update:modelValue', v)
    })
    return () => h('div', { class: 'el-radio-group-stub' }, slots.default?.())
  }
})

const ElRadioStub = defineComponent({
  name: 'ElRadio',
  props: { value: { type: String, default: '' } },
  setup(props, { slots }) {
    const group = inject<{
      modelValue: Ref<string>
      update: (v: string) => void
    } | null>(radioGroupKey, null)
    return () =>
      h('label', { class: 'el-radio-stub' }, [
        h('input', {
          type: 'radio',
          class: 'el-radio-input-stub',
          value: props.value,
          checked: group?.modelValue.value === props.value,
          onChange: () => group?.update(props.value)
        }),
        slots.default?.()
      ])
  }
})

const ElTagStub = defineComponent({
  name: 'ElTag',
  setup(_, { slots }) {
    return () => h('span', { class: 'el-tag-stub' }, slots.default?.())
  }
})

const ElEmptyStub = defineComponent({
  name: 'ElEmpty',
  props: { description: { type: String, default: '' } },
  setup(props) {
    return () => h('div', { class: 'el-empty-stub' }, props.description)
  }
})

const ElFormStub = defineComponent({
  name: 'ElForm',
  setup(_, { slots }) {
    return () => h('form', { class: 'el-form-stub' }, slots.default?.())
  }
})

const ElFormItemStub = defineComponent({
  name: 'ElFormItem',
  props: { label: { type: String, default: '' } },
  setup(props, { slots }) {
    return () =>
      h('div', { class: 'el-form-item-stub', 'data-label': props.label }, slots.default?.())
  }
})

const stubs = {
  ElDialog: ElDialogStub,
  ElTable: ElTableStub,
  ElTableColumn: ElTableColumnStub,
  ElButton: ElButtonStub,
  ElInput: ElInputStub,
  ElInputNumber: ElInputNumberStub,
  ElRadioGroup: ElRadioGroupStub,
  ElRadio: ElRadioStub,
  ElTag: ElTagStub,
  ElEmpty: ElEmptyStub,
  ElForm: ElFormStub,
  ElFormItem: ElFormItemStub
} as const

const wrappers: VueWrapper[] = []

async function mountDialog(visible = true) {
  const wrapper = mount(SshProfileManagerDialog, {
    props: { visible },
    global: { stubs }
  })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}

function findButton(wrapper: VueWrapper, text: string) {
  const btn = wrapper
    .findAll('button')
    .find((b) => b.text().includes(text) && !b.attributes('disabled'))
  expect(btn, `找不到按钮「${text}」`).toBeTruthy()
  return btn!
}

async function setInputByPlaceholder(wrapper: VueWrapper, placeholder: string, value: string) {
  const input = wrapper.find(`.el-input-stub[placeholder="${placeholder}"]`)
  expect(input.exists(), `找不到占位符为「${placeholder}」的输入框`).toBe(true)
  await input.setValue(value)
}

describe('SshProfileManagerDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    hoisted.getSshProfileList.mockResolvedValue(PROFILES)
    hoisted.createSshProfile.mockResolvedValue(PROFILES[0])
    hoisted.updateSshProfile.mockResolvedValue(PROFILES[0])
    hoisted.deleteSshProfile.mockResolvedValue(undefined)
    hoisted.msgboxConfirm.mockResolvedValue('confirm')
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
  })

  it('打开弹窗时加载列表并展示主机、认证方式与使用次数', async () => {
    const wrapper = await mountDialog(true)

    expect(hoisted.getSshProfileList).toHaveBeenCalledTimes(1)

    const text = wrapper.text()
    expect(text).toContain('生产跳板机')
    expect(text).toContain('192.0.2.1:22')
    expect(text).toContain('测试网关')
    expect(text).toContain('198.51.100.2:2222')

    // 认证方式：第一行密码认证，第二行私钥认证
    expect(text).toContain('密码')
    expect(text).toContain('私钥')

    // 使用次数逐行展示
    const usages = wrapper.findAll('.ssh-profile-usage')
    expect(usages).toHaveLength(2)
    expect(usages[0].text()).toBe('3')
    expect(usages[1].text()).toBe('0')
  })

  it('visible 初始为 false 时不加载；切为 true 后加载', async () => {
    const wrapper = await mount(
      SshProfileManagerDialog,
      { props: { visible: false }, global: { stubs } }
    )
    wrappers.push(wrapper)
    await flushPromises()
    expect(hoisted.getSshProfileList).not.toHaveBeenCalled()

    await wrapper.setProps({ visible: true })
    await flushPromises()
    expect(hoisted.getSshProfileList).toHaveBeenCalledTimes(1)
  })

  it('新建：保存时 POST 完整表单，密码认证不含私钥字段，成功后刷新并关闭表单', async () => {
    const wrapper = await mountDialog(true)

    await findButton(wrapper, '新建配置').trigger('click')
    await flushPromises()
    expect(wrapper.find('.el-dialog-stub[data-title="新建 SSH 配置"]').exists()).toBe(true)

    await setInputByPlaceholder(wrapper, '例如：生产跳板机', '新跳板机')
    await setInputByPlaceholder(wrapper, 'SSH 服务器地址', '1.2.3.4')
    await setInputByPlaceholder(wrapper, '登录用户名', 'root')
    await setInputByPlaceholder(wrapper, '请输入 SSH 密码', 's3cret')

    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    expect(hoisted.createSshProfile).toHaveBeenCalledTimes(1)
    const payload = hoisted.createSshProfile.mock.calls[0][0]
    expect(payload).toEqual({
      name: '新跳板机',
      host: '1.2.3.4',
      port: 22,
      username: 'root',
      authType: 'password',
      timeout: 10,
      password: 's3cret'
    })
    expect(payload).not.toHaveProperty('privateKey')
    expect(payload).not.toHaveProperty('passphrase')
    expect(payload).not.toHaveProperty('id')

    expect(hoisted.messageSuccess).toHaveBeenCalledWith('SSH 配置已创建')
    // 保存成功后刷新列表并关闭表单弹窗
    expect(hoisted.getSshProfileList).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.el-dialog-stub[data-title="新建 SSH 配置"]').exists()).toBe(false)
  })

  it('编辑密码认证配置：secret 不回显，保存时空串提交表示保留已保存值', async () => {
    const wrapper = await mountDialog(true)

    const editButtons = wrapper.findAll('button').filter((b) => b.text() === '编辑')
    expect(editButtons.length).toBeGreaterThan(0)
    await editButtons[0].trigger('click')
    await flushPromises()

    expect(wrapper.find('.el-dialog-stub[data-title="编辑 SSH 配置"]').exists()).toBe(true)
    // 名称回显、密码不回显且占位符提示保留语义
    const nameInput = wrapper.find('.el-input-stub[placeholder="例如：生产跳板机"]')
    expect((nameInput.element as HTMLInputElement).value).toBe('生产跳板机')
    const passwordInput = wrapper.find('.el-input-stub[placeholder="已保存，留空则保持不变"]')
    expect(passwordInput.exists()).toBe(true)
    expect((passwordInput.element as HTMLInputElement).value).toBe('')

    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    expect(hoisted.updateSshProfile).toHaveBeenCalledTimes(1)
    const [id, payload] = hoisted.updateSshProfile.mock.calls[0]
    expect(id).toBe(1)
    expect(payload).toEqual({
      name: '生产跳板机',
      host: '192.0.2.1',
      port: 22,
      username: 'ops',
      authType: 'password',
      timeout: 10,
      password: ''
    })
    expect(payload).not.toHaveProperty('hasPassword')
    expect(payload).not.toHaveProperty('usageCount')
    expect(hoisted.messageSuccess).toHaveBeenCalledWith('SSH 配置已更新')
  })

  it('编辑私钥认证配置：表单切到私钥字段，保存时不携带 password', async () => {
    const wrapper = await mountDialog(true)

    const editButtons = wrapper.findAll('button').filter((b) => b.text() === '编辑')
    await editButtons[1].trigger('click')
    await flushPromises()

    // 私钥与口令字段展示保留占位符，密码字段不出现
    expect(wrapper.find('.el-input-stub[placeholder="请输入 SSH 密码"]').exists()).toBe(false)
    const secretInputs = wrapper.findAll('.el-input-stub[placeholder="已保存，留空则保持不变"]')
    expect(secretInputs.length).toBe(2)

    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    expect(hoisted.updateSshProfile).toHaveBeenCalledTimes(1)
    const [id, payload] = hoisted.updateSshProfile.mock.calls[0]
    expect(id).toBe(2)
    expect(payload).toEqual({
      name: '测试网关',
      host: '198.51.100.2',
      port: 2222,
      username: 'dev',
      authType: 'key',
      timeout: 20,
      privateKey: '',
      passphrase: ''
    })
    expect(payload).not.toHaveProperty('password')
  })

  it('删除：确认后调用 DELETE 并刷新列表', async () => {
    const wrapper = await mountDialog(true)

    const deleteButtons = wrapper.findAll('button').filter((b) => b.text() === '删除')
    await deleteButtons[0].trigger('click')
    await flushPromises()

    expect(hoisted.msgboxConfirm).toHaveBeenCalledTimes(1)
    expect(hoisted.msgboxConfirm.mock.calls[0][0]).toContain('生产跳板机')
    expect(hoisted.deleteSshProfile).toHaveBeenCalledTimes(1)
    expect(hoisted.deleteSshProfile).toHaveBeenCalledWith(1)
    expect(hoisted.getSshProfileList).toHaveBeenCalledTimes(2)
    expect(hoisted.messageSuccess).toHaveBeenCalledWith('SSH 配置已删除')
  })

  it('删除返回 409：展示后端 message，不刷新列表、不报成功', async () => {
    const conflict = Object.assign(new Error('Request failed with status code 409'), {
      response: { status: 409, data: { message: '仍被 3 个数据源引用，无法删除' } }
    })
    hoisted.deleteSshProfile.mockRejectedValue(conflict)

    const wrapper = await mountDialog(true)

    const deleteButtons = wrapper.findAll('button').filter((b) => b.text() === '删除')
    await deleteButtons[0].trigger('click')
    await flushPromises()

    expect(hoisted.deleteSshProfile).toHaveBeenCalledWith(1)
    expect(hoisted.messageError).toHaveBeenCalledTimes(1)
    expect(hoisted.messageError).toHaveBeenCalledWith('仍被 3 个数据源引用，无法删除')
    expect(hoisted.messageSuccess).not.toHaveBeenCalled()
    // 打开时的一次加载之外不再刷新
    expect(hoisted.getSshProfileList).toHaveBeenCalledTimes(1)
  })

  it('删除确认框取消：不调用 DELETE', async () => {
    hoisted.msgboxConfirm.mockRejectedValue('cancel')

    const wrapper = await mountDialog(true)

    const deleteButtons = wrapper.findAll('button').filter((b) => b.text() === '删除')
    await deleteButtons[0].trigger('click')
    await flushPromises()

    expect(hoisted.deleteSshProfile).not.toHaveBeenCalled()
    expect(hoisted.messageError).not.toHaveBeenCalled()
  })

  it('选择：emit select 携带完整 profile 并关闭弹窗', async () => {
    const wrapper = await mountDialog(true)

    const selectButtons = wrapper.findAll('button').filter((b) => b.text() === '选择')
    expect(selectButtons).toHaveLength(2)
    await selectButtons[1].trigger('click')
    await flushPromises()

    const selectEvents = wrapper.emitted('select')
    expect(selectEvents).toHaveLength(1)
    expect(selectEvents![0][0]).toEqual(PROFILES[1])

    const visibleEvents = wrapper.emitted('update:visible')
    expect(visibleEvents).toBeTruthy()
    expect(visibleEvents![visibleEvents!.length - 1][0]).toBe(false)
  })
})
