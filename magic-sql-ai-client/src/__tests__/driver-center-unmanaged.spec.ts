import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, inject, provide, ref, toRef, type Ref } from 'vue'
import DriverCenter from '../views/DriverCenter.vue'
import type { DriverDownloadTask } from '../api/driver'

const mocks = vi.hoisted(() => ({
  getDriverList: vi.fn(),
  getDriverDetail: vi.fn(),
  createDriverDownloadTask: vi.fn(),
  retryDriverDownloadTask: vi.fn(),
  getDriverDownloadConfig: vi.fn(),
  listTrackedDriverDownloadTasks: vi.fn<() => DriverDownloadTask[]>(() => []),
  listDriverDownloadTasks: vi.fn(),
  message: vi.fn(),
  messageError: vi.fn(),
  messageInfo: vi.fn(),
  messageSuccess: vi.fn(),
  messageWarning: vi.fn(),
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {} }),
}))

vi.mock('element-plus', async importOriginal => {
  const actual = await importOriginal<typeof import('element-plus')>()
  return {
    ...actual,
    ElMessage: {
      success: mocks.messageSuccess,
      warning: mocks.messageWarning,
      error: mocks.messageError,
      info: mocks.messageInfo,
    },
    ElMessageBox: { confirm: vi.fn() },
  }
})

vi.mock('../api/driver', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/driver')>()),
  getDriverList: mocks.getDriverList,
  getDriverDetail: mocks.getDriverDetail,
  createDriverDownloadTask: mocks.createDriverDownloadTask,
  retryDriverDownloadTask: mocks.retryDriverDownloadTask,
  getDriverDownloadConfig: mocks.getDriverDownloadConfig,
  listTrackedDriverDownloadTasks: mocks.listTrackedDriverDownloadTasks,
  listDriverDownloadTasks: mocks.listDriverDownloadTasks,
}))

const tableRowsKey = Symbol('tableRows')

const ElTableStub = defineComponent({
  name: 'ElTable',
  props: { data: { type: Array, default: () => [] } },
  setup(props, { slots }) {
    provide(tableRowsKey, toRef(props, 'data') as Ref<any[]>)
    return () => h('div', { class: 'el-table-stub' }, slots.default?.())
  },
})

const ElTableColumnStub = defineComponent({
  name: 'ElTableColumn',
  props: { type: String, label: String },
  setup(props, { slots }) {
    const rows = inject<Ref<any[]>>(tableRowsKey, ref([]))
    return () => h(
      'div',
      { class: 'el-table-column-stub', 'data-label': props.label },
      props.type
        ? []
        : rows.value.flatMap((row, index) => slots.default?.({ row, $index: index }) || []),
    )
  },
})

const ElButtonStub = defineComponent({
  name: 'ElButton',
  inheritAttrs: false,
  props: { disabled: Boolean, loading: Boolean },
  setup(props, { attrs, slots }) {
    return () => h('button', {
      ...attrs,
      disabled: props.disabled || props.loading,
    }, slots.default?.())
  },
})

const SlotStub = defineComponent({
  name: 'SlotStub',
  setup(_props, { slots }) {
    return () => h('div', slots.default?.())
  },
})

const stubs = {
  DIcon: defineComponent({ name: 'DIcon', setup: () => () => h('i') }),
  DbIcon: true,
  ElAlert: true,
  ElButton: ElButtonStub,
  ElCheckbox: true,
  ElCol: SlotStub,
  ElDialog: SlotStub,
  ElDivider: true,
  ElDropdown: SlotStub,
  ElDropdownItem: SlotStub,
  ElDropdownMenu: SlotStub,
  ElEmpty: true,
  ElForm: SlotStub,
  ElFormItem: SlotStub,
  ElIcon: SlotStub,
  ElInput: true,
  ElInputNumber: true,
  ElOption: true,
  ElProgress: true,
  ElRadio: true,
  ElRadioGroup: true,
  ElRow: SlotStub,
  ElSelect: true,
  ElSkeleton: true,
  ElTabPane: SlotStub,
  ElTable: ElTableStub,
  ElTableColumn: ElTableColumnStub,
  ElTabs: SlotStub,
  ElTag: defineComponent({ name: 'ElTag', setup: (_props, { slots }) => () => h('span', slots.default?.()) }),
  ElTooltip: SlotStub,
}

const curatedDriver = {
  id: 'iotdb',
  name: 'Apache IoTDB',
  description: 'curated',
  category: 'sql',
  driverClass: 'org.apache.iotdb.jdbc.IoTDBDriver',
  sampleUrl: 'jdbc:iotdb://localhost:6667',
  defaultPort: 6667,
  defaultDatabase: '',
  defaultUser: 'root',
  webUrl: '',
  icon: 'icon-database',
  embedded: false,
  promoted: true,
  custom: false,
  distribution: 'CNB_CURATED',
  runtimeKind: 'JDBC',
  registryManaged: true,
  availability: 'MISSING',
  libraries: [{
    id: 1,
    name: 'iotdb-jdbc',
    type: 'maven',
    version: '2.0.3',
    size: '1 MB',
    status: 'missing',
    mavenCoords: 'org.apache.iotdb:iotdb-jdbc:2.0.3:jar-with-dependencies',
  }],
  connectionProperties: {},
}

const unmanagedDriver = {
  ...curatedDriver,
  id: 'dm',
  name: 'DM 达梦',
  description: 'unmanaged',
  promoted: false,
  custom: true,
  distribution: 'MANUAL_ONLY',
  registryManaged: false,
  libraries: [{
    ...curatedDriver.libraries[0],
    id: 2,
    name: 'dm-jdbc',
    mavenCoords: 'com.dameng:dm-jdbc:8.1.2',
  }],
}

const curatedDriverWithTwoLibraries = {
  ...curatedDriver,
  libraries: [
    { ...curatedDriver.libraries[0], id: 11, name: 'iotdb-core', mavenCoords: 'org.apache.iotdb:iotdb-jdbc:2.0.3' },
    { ...curatedDriver.libraries[0], id: 12, name: 'iotdb-extra', mavenCoords: 'org.apache.iotdb:iotdb-extra:2.0.3' },
  ],
}

const registryManagedManualDriver = {
  ...unmanagedDriver,
  id: 'manual-registry-driver',
  name: 'Registry Manual Driver',
  registryManaged: true,
}

function mountView() {
  return mount(DriverCenter, { global: { stubs } })
}

describe('Driver Center unmanaged Maven entries', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listTrackedDriverDownloadTasks.mockReturnValue([])
    mocks.getDriverList.mockResolvedValue([
      { ...curatedDriver, libraries: curatedDriver.libraries.map(lib => ({ ...lib })) },
      { ...unmanagedDriver, libraries: unmanagedDriver.libraries.map(lib => ({ ...lib })) },
    ])
    mocks.getDriverDetail.mockResolvedValue(undefined)
    mocks.createDriverDownloadTask.mockResolvedValue({
      taskId: 'curated-task',
      driverKey: 'iotdb',
      libraryIndex: 0,
      status: 'RUNNING',
      cancelable: true,
    })
  })

  it('keeps curated task download but makes unmanaged Maven local-upload-only', async () => {
    const wrapper = mountView()
    await flushPromises()

    const cards = wrapper.findAll('.driver-card')
    expect(cards).toHaveLength(2)

    await cards[1].trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('仅支持本地上传')
    expect(wrapper.text()).toContain('仅支持手动上传 JAR')
    expect(wrapper.text()).not.toContain('下载并安装')

    const bulkDownload = wrapper.findAll('button').find(button => button.text().includes('下载驱动'))
    expect(bulkDownload?.attributes('disabled')).toBeDefined()
    await wrapper.findAll('button').find(button => button.text().includes('上传'))?.trigger('click')
    expect(mocks.createDriverDownloadTask).not.toHaveBeenCalled()

    await cards[0].trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('下载并安装')
    await wrapper.findAll('button').find(button => button.text().includes('下载并安装'))?.trigger('click')
    await flushPromises()
    expect(mocks.createDriverDownloadTask).toHaveBeenCalledWith('iotdb', 0)
  })

  it('tells the user to start a new install when retry registry identity changed', async () => {
    mocks.listTrackedDriverDownloadTasks.mockReturnValue([{
      taskId: 'stale-task',
      taskType: 'DRIVER_DOWNLOAD',
      title: '下载 Apache IoTDB 驱动',
      driverKey: 'iotdb',
      libraryId: 1,
      libraryIndex: 0,
      status: 'FAILED',
      currentStep: 'RESOLVING',
      failureCode: 'DEPENDENCY_RESOLUTION_FAILED',
      errorMessage: '旧任务失败',
      recoverable: true,
      cancelable: false,
    }])
    mocks.retryDriverDownloadTask.mockRejectedValue(Object.assign(
      new Error('Request failed with status code 409'),
      { response: { status: 409, data: { message: 'REGISTRY_CHANGED' } } },
    ))

    const wrapper = mountView()
    await flushPromises()

    const retryButton = wrapper.findAll('button').find(button => button.text() === '重试')
    expect(retryButton).toBeDefined()
    await retryButton?.trigger('click')
    await flushPromises()

    expect(mocks.retryDriverDownloadTask).toHaveBeenCalledWith('stale-task')
    expect(mocks.messageError).toHaveBeenCalledWith('驱动 Registry 已更新，旧任务不能重试，请重新发起安装')
  })

  it('maps an edited library back to its persisted index after removal', async () => {
    mocks.getDriverList.mockResolvedValue([{
      ...curatedDriverWithTwoLibraries,
      libraries: curatedDriverWithTwoLibraries.libraries.map(lib => ({ ...lib })),
    }])
    mocks.createDriverDownloadTask.mockImplementation(async (driverId: string, libraryIndex: number) => ({
      taskId: `task-${libraryIndex}`,
      taskType: 'DRIVER_DOWNLOAD',
      title: '下载驱动',
      driverKey: driverId,
      libraryIndex,
      status: 'RUNNING',
      cancelable: true,
    }))

    const wrapper = mountView()
    await flushPromises()
    await wrapper.find('button').trigger('click').catch(() => undefined)
    const editButton = wrapper.findAll('button').find(button => button.text().includes('编辑'))
    expect(editButton).toBeDefined()
    await editButton?.trigger('click')
    await flushPromises()

    const vm = wrapper.vm as any
    vm.editForm.libraries.splice(0, 1)
    await vm.onEditUpdateVersion()
    await flushPromises()

    expect(mocks.createDriverDownloadTask).toHaveBeenCalledWith('iotdb', 1)
  })

  it('maps reordered edited libraries to their persisted indexes', async () => {
    mocks.getDriverList.mockResolvedValue([{
      ...curatedDriverWithTwoLibraries,
      libraries: curatedDriverWithTwoLibraries.libraries.map(lib => ({ ...lib })),
    }])
    mocks.createDriverDownloadTask.mockImplementation(async (driverId: string, libraryIndex: number) => ({
      taskId: `task-${libraryIndex}`,
      taskType: 'DRIVER_DOWNLOAD',
      title: '下载驱动',
      driverKey: driverId,
      libraryIndex,
      status: 'RUNNING',
      cancelable: true,
    }))

    const wrapper = mountView()
    await flushPromises()
    const editButton = wrapper.findAll('button').find(button => button.text().includes('编辑'))
    await editButton?.trigger('click')
    await flushPromises()

    const vm = wrapper.vm as any
    vm.editForm.libraries.reverse()
    await vm.onEditUpdateVersion()
    await flushPromises()

    expect(mocks.createDriverDownloadTask.mock.calls).toEqual([
      ['iotdb', 1],
      ['iotdb', 0],
    ])
  })

  it('keeps an unmanaged Maven entry local-upload-only in edit flow', async () => {
    const wrapper = mountView()
    await flushPromises()
    const cards = wrapper.findAll('.driver-card')
    await cards[1].trigger('click')
    await flushPromises()
    const editButton = wrapper.findAll('button').find(button => button.text().includes('编辑'))
    await editButton?.trigger('click')
    await flushPromises()

    const vm = wrapper.vm as any
    vm.editForm.libraries.push({
      name: 'dm-extra',
      type: 'maven',
      version: '1.0.0',
      size: '—',
      status: 'missing',
      mavenCoords: 'com.dameng:dm-extra:1.0.0',
    })
    await vm.onEditUpdateVersion()
    await flushPromises()

    expect(mocks.createDriverDownloadTask).not.toHaveBeenCalled()
  })

  it('does not download a newly inserted Maven row before it is saved', async () => {
    const wrapper = mountView()
    await flushPromises()
    const editButton = wrapper.findAll('button').find(button => button.text().includes('编辑'))
    await editButton?.trigger('click')
    await flushPromises()

    const vm = wrapper.vm as any
    vm.editForm.libraries.push({
      name: 'iotdb-extra',
      type: 'maven',
      version: '2.0.3',
      size: '—',
      status: 'missing',
      mavenCoords: 'org.apache.iotdb:iotdb-extra:2.0.3',
    })
    await vm.onEditUpdateVersion()
    await flushPromises()

    expect(mocks.createDriverDownloadTask).toHaveBeenCalledTimes(1)
    expect(mocks.createDriverDownloadTask).toHaveBeenCalledWith('iotdb', 0)
    expect(mocks.messageWarning).toHaveBeenCalledWith('新增或已移除的 Maven 依赖请先保存，再下载')
  })

  it('rejects ambiguous duplicate library IDs instead of submitting either row', async () => {
    mocks.getDriverList.mockResolvedValue([{
      ...curatedDriverWithTwoLibraries,
      libraries: curatedDriverWithTwoLibraries.libraries.map(lib => ({ ...lib })),
    }])
    const wrapper = mountView()
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text().includes('编辑'))?.trigger('click')
    await flushPromises()

    const vm = wrapper.vm as any
    vm.editForm.libraries[1].id = vm.editForm.libraries[0].id
    await vm.onEditUpdateVersion()
    await flushPromises()

    expect(mocks.createDriverDownloadTask).not.toHaveBeenCalled()
    expect(mocks.messageWarning).toHaveBeenCalledWith('驱动库标识重复，请先保存并刷新后再下载')
  })

  it('restores the edited row status when task creation fails', async () => {
    mocks.createDriverDownloadTask.mockRejectedValue(new Error('network failed'))
    const wrapper = mountView()
    await flushPromises()
    await wrapper.findAll('button').find(button => button.text().includes('编辑'))?.trigger('click')
    await flushPromises()

    const vm = wrapper.vm as any
    await vm.onEditUpdateVersion()
    await flushPromises()

    expect(vm.editForm.libraries[0].status).toBe('missing')
    expect(mocks.messageError).toHaveBeenCalledWith(expect.stringContaining('network failed'))
  })

  it('reconciles an active task by stable library ID after persisted rows reorder', async () => {
    mocks.getDriverList.mockResolvedValue([{
      ...curatedDriverWithTwoLibraries,
      libraries: curatedDriverWithTwoLibraries.libraries.map(lib => ({ ...lib })),
    }])
    const wrapper = mountView()
    await flushPromises()
    const vm = wrapper.vm as any
    vm.drivers[0].libraries.reverse()

    vm.updateDriverDownloadTaskSnapshot({
      taskId: 'active-reordered-task',
      taskType: 'DRIVER_DOWNLOAD',
      title: '下载驱动',
      driverKey: 'iotdb',
      libraryId: 11,
      libraryIndex: 0,
      status: 'RUNNING',
      cancelable: true,
    })
    await flushPromises()

    expect(vm.drivers[0].libraries.find((library: any) => library.id === 11).status).toBe('downloading')
    expect(vm.drivers[0].libraries.find((library: any) => library.id === 12).status).toBe('missing')
    expect(vm.getLibraryDownloadTask('iotdb', 1)?.taskId).toBe('active-reordered-task')
    expect(vm.getLibraryDownloadTask('iotdb', 0)).toBeUndefined()
  })

  it('does not associate a legacy index-only task with identified rows after reorder', async () => {
    mocks.getDriverList.mockResolvedValue([{
      ...curatedDriverWithTwoLibraries,
      libraries: curatedDriverWithTwoLibraries.libraries.map(lib => ({ ...lib })),
    }])
    mocks.createDriverDownloadTask.mockResolvedValue({
      taskId: 'new-identified-task',
      taskType: 'DRIVER_DOWNLOAD',
      title: '下载驱动',
      driverKey: 'iotdb',
      libraryId: 12,
      libraryIndex: 0,
      status: 'RUNNING',
      cancelable: true,
    })
    const wrapper = mountView()
    await flushPromises()
    const vm = wrapper.vm as any
    vm.drivers[0].libraries.reverse()

    vm.updateDriverDownloadTaskSnapshot({
      taskId: 'legacy-index-task',
      taskType: 'DRIVER_DOWNLOAD',
      title: '旧下载任务',
      driverKey: 'iotdb',
      libraryIndex: 0,
      status: 'RUNNING',
      cancelable: true,
    })
    await flushPromises()

    expect(vm.getLibraryDownloadTask('iotdb', 0)).toBeUndefined()
    expect(vm.drivers[0].libraries.every((library: any) => library.status === 'missing')).toBe(true)

    await vm.startDriverLibraryDownload(vm.drivers[0], 0, false)
    await flushPromises()

    expect(mocks.createDriverDownloadTask).toHaveBeenCalledWith('iotdb', 0)
  })

  it('keeps registry-managed non-curated Maven entries local-upload-only', async () => {
    mocks.getDriverList.mockResolvedValue([{
      ...registryManagedManualDriver,
      libraries: registryManagedManualDriver.libraries.map(lib => ({ ...lib })),
    }])
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.text()).toContain('仅支持本地上传')
    expect(wrapper.text()).toContain('仅支持手动上传 JAR')
    expect(wrapper.text()).not.toContain('下载并安装')
    const vm = wrapper.vm as any
    await vm.onDownloadAll()
    expect(mocks.createDriverDownloadTask).not.toHaveBeenCalled()
  })
})
