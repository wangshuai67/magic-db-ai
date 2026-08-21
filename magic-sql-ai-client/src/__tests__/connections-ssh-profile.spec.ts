import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, inject, provide, reactive } from 'vue'
import ConnectionsView from '../views/ConnectionsView.vue'

const hoisted = vi.hoisted(() => ({
  fetchDataSources: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  getDataSourceDetail: vi.fn(),
  getDbTypes: vi.fn().mockResolvedValue([]),
  testConnectionWithoutSave: vi.fn(),
  explainSql: vi.fn(),
  sshProfileList: vi.fn(),
  messageSuccess: vi.fn(),
  messageWarning: vi.fn(),
  messageError: vi.fn(),
  notification: vi.fn()
}))

const routeMock = reactive({ path: '/workspace', query: {} as Record<string, string> })

vi.mock('vue-router', () => ({
  useRoute: () => routeMock,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() })
}))

vi.mock('element-plus', async importOriginal => {
  const actual = await importOriginal<typeof import('element-plus')>()
  return {
    ...actual,
    ElMessage: {
      success: hoisted.messageSuccess,
      warning: hoisted.messageWarning,
      error: hoisted.messageError
    },
    ElMessageBox: { prompt: vi.fn(), confirm: vi.fn() },
    ElNotification: hoisted.notification
  }
})

vi.mock('../stores/datasource', () => ({
  useDataSourceStore: () => ({
    dataSourceList: [],
    fetchDataSources: hoisted.fetchDataSources,
    importBatch: vi.fn(),
    getConnectionState: vi.fn(() => ({ status: 'unknown' })),
    setConnectionStatus: vi.fn(),
    update: hoisted.update,
    create: hoisted.create,
    remove: vi.fn()
  })
}))

vi.mock('../stores/connections', () => ({
  useConnectionsStore: () => ({
    groups: {} as Record<number, string>,
    tags: {} as Record<number, string[]>,
    isFavorite: vi.fn(() => false),
    toggleFavorite: vi.fn(),
    markUsed: vi.fn(),
    purge: vi.fn(),
    setGroup: vi.fn(),
    setTags: vi.fn()
  })
}))

vi.mock('../api/datasource', () => ({
  getDataSourceDetail: hoisted.getDataSourceDetail,
  getDbTypes: hoisted.getDbTypes,
  importDataGripConnections: vi.fn(),
  importDBeaverConnections: vi.fn(),
  importNavicatConnections: vi.fn(),
  testConnection: vi.fn(),
  testConnectionWithoutSave: hoisted.testConnectionWithoutSave
}))

vi.mock('../api/ssh-profile', () => ({
  sshProfileApi: { list: hoisted.sshProfileList }
}))

// 驱动前置检查与本测试无关，统一按「驱动已安装、非驱动类错误」处理
vi.mock('../composables/useDriverInstallStatus', () => ({
  findMissingDriverForDbType: vi.fn().mockResolvedValue(null),
  invalidateDriverStatusCache: vi.fn(),
  isDriverMissingError: vi.fn().mockResolvedValue(false)
}))

vi.mock('../api/nosql', () => ({ mongoTestConnection: vi.fn(), redisTestConnection: vi.fn() }))
vi.mock('../modules/kafka/api', () => ({ kafkaTestConnection: vi.fn() }))
vi.mock('../api/ai', () => ({ explainSql: hoisted.explainSql }))
vi.mock('../utils/fileDownload', () => ({ saveBlob: vi.fn(), textBlob: vi.fn() }))

const ElDialogStub = defineComponent({
  name: 'ElDialog',
  inheritAttrs: false,
  props: { modelValue: Boolean, title: String },
  setup(props, { attrs, slots }) {
    return () => props.modelValue
      ? h('section', { ...attrs, class: ['el-dialog-stub', attrs.class], 'data-title': props.title }, [
        slots.header?.(),
        slots.default?.(),
        slots.footer?.()
      ])
      : null
  }
})

const ElInputStub = defineComponent({
  name: 'ElInput',
  inheritAttrs: false,
  props: { modelValue: [String, Number], value: [String, Number], type: String },
  emits: ['update:modelValue'],
  setup(props, { attrs, emit }) {
    return () => h(props.type === 'textarea' ? 'textarea' : 'input', {
      ...attrs,
      value: props.modelValue ?? props.value ?? '',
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

const ElFormStub = defineComponent({
  name: 'ElForm',
  setup(_props, { expose, slots }) {
    expose({ validate: vi.fn().mockResolvedValue(true), clearValidate: vi.fn() })
    return () => h('form', slots.default?.())
  }
})

const ElSwitchStub = defineComponent({
  name: 'ElSwitch',
  inheritAttrs: false,
  props: {
    modelValue: [Boolean, Number],
    activeValue: { type: [Boolean, Number], default: true },
    inactiveValue: { type: [Boolean, Number], default: false }
  },
  emits: ['update:modelValue'],
  setup(props, { attrs, emit }) {
    return () => h('input', {
      ...attrs,
      type: 'checkbox',
      checked: props.modelValue === props.activeValue,
      onChange: (event: Event) => emit(
        'update:modelValue',
        (event.target as HTMLInputElement).checked ? props.activeValue : props.inactiveValue
      )
    })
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

const SshProfileManagerStub = defineComponent({
  name: 'SshProfileManagerDialog',
  props: { visible: Boolean },
  emits: ['update:visible', 'select'],
  setup(props) {
    return () => props.visible ? h('div', { 'data-testid': 'ssh-profile-manager' }) : null
  }
})

const SlotStub = defineComponent({
  name: 'SlotStub',
  setup(_props, { slots }) {
    return () => h('div', slots.default?.())
  }
})

const DIconStub = defineComponent({
  name: 'DIcon',
  props: { name: String },
  setup(props) {
    return () => h('i', { 'data-icon': props.name })
  }
})

const stubs = {
  DIcon: DIconStub,
  DbIcon: true,
  ElDialog: ElDialogStub,
  ElInput: ElInputStub,
  ElButton: ElButtonStub,
  ElForm: ElFormStub,
  ElSwitch: ElSwitchStub,
  ElRadioGroup: ElRadioGroupStub,
  ElRadio: ElRadioStub,
  SshProfileManagerDialog: SshProfileManagerStub,
  ElAlert: true,
  ElDropdown: true,
  ElDropdownItem: true,
  ElDropdownMenu: true,
  ElEmpty: true,
  ElFormItem: SlotStub,
  ElInputNumber: true,
  ElOption: true,
  ElSegmented: true,
  ElSelect: true,
  ElSkeleton: true,
  ElTabPane: SlotStub,
  ElTable: true,
  ElTableColumn: true,
  ElTabs: SlotStub,
  ElTooltip: SlotStub
} as const

const wrappers: VueWrapper[] = []

function mountView(props: Record<string, unknown> = {}) {
  const wrapper = mount(ConnectionsView, { props, global: { stubs } })
  wrappers.push(wrapper)
  return wrapper
}

function findButton(wrapper: VueWrapper, text: string) {
  const button = wrapper.findAll('button').find(item => item.text().includes(text))
  if (!button) throw new Error(`button not found: ${text}`)
  return button
}

async function openCreateDialog() {
  const wrapper = mountView({ initialAction: 'create', actionRequestId: 1 })
  await flushPromises()
  return wrapper
}

async function enableSsh(wrapper: VueWrapper) {
  await wrapper.find('[data-testid="ssh-enabled-switch"]').setValue(true)
  await flushPromises()
}

async function switchToProfileMode(wrapper: VueWrapper) {
  const radio = wrapper.findAll('label').find(item => item.text().includes('共享 SSH 配置'))
  if (!radio) throw new Error('profile radio not found')
  await radio.trigger('click')
  await flushPromises()
}

async function selectProfileViaManager(wrapper: VueWrapper, profile: { id: number; name: string; host: string; port?: number; username?: string }) {
  await wrapper.find('[data-testid="ssh-profile-manage"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('[data-testid="ssh-profile-manager"]').exists()).toBe(true)
  wrapper.findComponent(SshProfileManagerStub).vm.$emit('select', profile)
  await flushPromises()
}

describe('ConnectionsView 阶段 3 共享 SSH 配置接线', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    routeMock.path = '/workspace'
    routeMock.query = {}
    hoisted.getDbTypes.mockResolvedValue([])
    hoisted.fetchDataSources.mockResolvedValue([])
    hoisted.getDataSourceDetail.mockResolvedValue({})
    hoisted.update.mockResolvedValue({})
    hoisted.create.mockResolvedValue({})
    hoisted.sshProfileList.mockResolvedValue([
      { id: 9, name: '跳板机A', host: 'bastion.internal', port: 22, username: 'ops' }
    ])
    hoisted.explainSql.mockResolvedValue({ data: 'ok' })
  })

  afterEach(() => {
    while (wrappers.length) wrappers.pop()!.unmount()
  })

  it('inline 模式保持现状：发送 inline SSH 字段、sshProfileId 为 null、不加载共享配置列表', async () => {
    const wrapper = await openCreateDialog()
    await enableSsh(wrapper)

    expect(wrapper.find('[data-testid="ssh-host-input"]').exists()).toBe(true)
    await wrapper.find('[data-testid="ssh-host-input"]').setValue('192.0.2.5')
    await wrapper.find('[data-testid="ssh-username-input"]').setValue('tunnel')

    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    expect(hoisted.create).toHaveBeenCalledTimes(1)
    const payload = hoisted.create.mock.calls[0][0]
    expect(payload.sshEnabled).toBe(1)
    expect(payload.sshProfileId).toBeNull()
    expect(payload.sshHost).toBe('192.0.2.5')
    expect(payload.sshUsername).toBe('tunnel')
    expect(payload.sshPort).toBe(22)
    expect(payload.url).toBeUndefined()
    expect(hoisted.sshProfileList).not.toHaveBeenCalled()
  })

  it('profile 模式：payload 只传 sshProfileId，inline SSH 字段全部不再发送', async () => {
    const wrapper = await openCreateDialog()
    await enableSsh(wrapper)
    await switchToProfileMode(wrapper)
    await selectProfileViaManager(wrapper, { id: 9, name: '跳板机A', host: 'bastion.internal', port: 22, username: 'ops' })

    expect(wrapper.find('[data-testid="ssh-host-input"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="ssh-profile-select"]').exists()).toBe(true)

    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    expect(hoisted.create).toHaveBeenCalledTimes(1)
    const payload = hoisted.create.mock.calls[0][0]
    expect(payload.sshEnabled).toBe(1)
    expect(payload.sshProfileId).toBe(9)
    expect(payload.sshHost).toBeUndefined()
    expect(payload.sshPort).toBeUndefined()
    expect(payload.sshUsername).toBeUndefined()
    expect(payload.sshPassword).toBeUndefined()
    expect(payload.sshPrivateKey).toBeUndefined()
    expect(payload.sshPassphrase).toBeUndefined()
    expect(payload.url).toBeUndefined()
  })

  it('编辑含 sshProfileId 的连接：以 sshProfileId 决定展示模式，保存不再回传旧 inline 数据', async () => {
    const backendRow = {
      id: 55,
      name: '生产主库',
      dbType: 'MySQL',
      host: 'db.internal',
      port: 3306,
      databaseName: 'app',
      username: 'root',
      environment: 'PROD',
      sshEnabled: 1,
      sshHost: 'legacy-bastion',
      sshPort: 2222,
      sshUsername: 'old-user',
      sshProfileId: 7
    }
    routeMock.path = '/connections'
    routeMock.query = { connectionId: '55' }
    hoisted.fetchDataSources.mockResolvedValue([backendRow])

    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('.conn-dialog').exists()).toBe(true)
    // 展示模式由 sshProfileId 决定：inline 字段不渲染，旧值仅保留在后端
    expect(wrapper.find('[data-testid="ssh-profile-select"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="ssh-host-input"]').exists()).toBe(false)
    expect(hoisted.sshProfileList).toHaveBeenCalled()

    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    expect(hoisted.update).toHaveBeenCalledTimes(1)
    const [id, payload] = hoisted.update.mock.calls[0]
    expect(id).toBe(55)
    expect(payload.sshProfileId).toBe(7)
    expect(payload.sshHost).toBeUndefined()
    expect(payload.sshPort).toBeUndefined()
    expect(payload.sshUsername).toBeUndefined()
    expect(payload.url).toBeUndefined()
  })

  it('profile 回退 inline：切回连接内配置后清空 sshProfileId 并恢复 inline 字段发送', async () => {
    const wrapper = await openCreateDialog()
    await enableSsh(wrapper)
    await switchToProfileMode(wrapper)
    await selectProfileViaManager(wrapper, { id: 9, name: '跳板机A', host: 'bastion.internal', port: 22, username: 'ops' })

    const inlineRadio = wrapper.findAll('label').find(item => item.text().includes('使用连接内配置'))
    if (!inlineRadio) throw new Error('inline radio not found')
    await inlineRadio.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="ssh-host-input"]').exists()).toBe(true)
    await wrapper.find('[data-testid="ssh-host-input"]').setValue('192.0.2.8')
    await wrapper.find('[data-testid="ssh-username-input"]').setValue('back')

    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    const payload = hoisted.create.mock.calls[0][0]
    expect(payload.sshProfileId).toBeNull()
    expect(payload.sshHost).toBe('192.0.2.8')
    expect(payload.sshUsername).toBe('back')
  })

  it('shouldSendPreviewUrl 同步 profile 模式：共享 SSH 配置时仍不发送预览 URL', async () => {
    // 原用例用 SQLite 承载，但文件型库本地就能打开、没有可隧道的主机，
    // supportsSsh 已明确排除，SSH 页签不再渲染。这条真正的主题是
    // 「profile 模式下不发预览 URL」，改用支持 SSH 的库承载。
    const wrapper = await openCreateDialog()
    await enableSsh(wrapper)
    await switchToProfileMode(wrapper)
    await selectProfileViaManager(wrapper, { id: 9, name: '跳板机A', host: 'bastion.internal', port: 22, username: 'ops' })

    await findButton(wrapper, '保存').trigger('click')
    await flushPromises()

    const payload = hoisted.create.mock.calls[0][0]
    expect(payload.sshEnabled).toBe(1)
    expect(payload.sshProfileId).toBe(9)
    expect(payload.url).toBeUndefined()
  })

  it('文件型库不提供 SSH 隧道入口', async () => {
    const wrapper = await openCreateDialog()
    const sqlite = wrapper.findAll('.db-type-item').find(item => item.text().includes('SQLite'))
    if (!sqlite) throw new Error('SQLite db type not found')
    await sqlite.trigger('click')
    await flushPromises()
    // 本地文件没有可隧道的远端主机，SSH 开关整个不渲染
    expect(wrapper.find('[data-testid="ssh-enabled-switch"]').exists()).toBe(false)
  })

  it('profile 测试连接：精确发送 profileId 和数据库密码，失败后展示脱敏 AI 诊断', async () => {
    hoisted.testConnectionWithoutSave.mockRejectedValue(new Error('connect timeout'))
    const wrapper = await openCreateDialog()
    // 用 data-testid 定位，不跟 passwordPlaceholder 的文案（创建/编辑态文案不同）
    await wrapper.find('[data-testid="generic-password-field"] input').setValue('db-secret')
    await enableSsh(wrapper)
    await switchToProfileMode(wrapper)
    await selectProfileViaManager(wrapper, { id: 9, name: '跳板机A', host: 'bastion.internal', port: 22, username: 'ops' })

    const dialogTestButton = wrapper.find('.dlg-ft-test')
    expect(dialogTestButton.text()).toBe('测试连接')
    await dialogTestButton.trigger('click')
    await flushPromises()

    expect(hoisted.testConnectionWithoutSave).toHaveBeenCalledTimes(1)
    const payload = hoisted.testConnectionWithoutSave.mock.calls[0][0]
    expect(payload).toMatchObject({
      name: 'localhost',
      dbType: 'MySQL',
      host: 'localhost',
      port: 3306,
      username: 'root',
      password: 'db-secret',
      sshEnabled: 1,
      sshProfileId: 9
    })
    expect(payload.sshHost).toBeUndefined()
    expect(payload.sshPort).toBeUndefined()
    expect(payload.sshUsername).toBeUndefined()
    expect(payload.sshPassword).toBeUndefined()
    expect(payload.sshPrivateKey).toBeUndefined()
    expect(payload.sshPassphrase).toBeUndefined()
    expect(payload.url).toBeUndefined()

    expect(hoisted.explainSql).toHaveBeenCalledTimes(1)
    const prompt = String(hoisted.explainSql.mock.calls[0][0])
    expect(prompt).toContain('"sshEnabled": true')
    expect(prompt).toContain('"sshProfileId": 9')
    expect(prompt).toContain('"failureMessage": "connect timeout"')
    expect(prompt).not.toContain('db-secret')
    expect(prompt).not.toContain('bastion.internal')

    const diagnosisDialog = wrapper.find('.el-dialog-stub[data-title="AI 连接诊断"]')
    expect(diagnosisDialog.exists()).toBe(true)
    expect(diagnosisDialog.text()).toContain('ok')
    expect(hoisted.notification).not.toHaveBeenCalled()
    expect(hoisted.messageSuccess).not.toHaveBeenCalled()
    expect(hoisted.messageWarning).not.toHaveBeenCalled()
    expect(hoisted.messageError).not.toHaveBeenCalled()
  })
})
