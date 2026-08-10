import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

/**
 * 回归钉子：改写目标表名后必须重算 exists，因为 createTargetTable = !exists。
 *
 * 原实现只在 doPreview 里按「目标表名 == 源表名」算一次。同库传输时源表必然
 * 存在于目标库，exists 恒为 true；用户把目标表名改成一个不存在的新表后，
 * 请求里仍然是 createTargetTable: false，后端不建表直接 INSERT，任务 FAILED。
 * 反方向同样错：源表名在目标库不存在、改成一个已存在的表，会重复 CREATE。
 *
 * 这个缺陷此前没被 E2E 抓到，是因为 05-tool-real-data-transfer 里那条 MySQL
 * 用例预先建好了目标表，恰好让 createTargetTable: false 是对的。
 */

const apiMocks = vi.hoisted(() => ({
  executeTransfer: vi.fn(),
  getTransferProgress: vi.fn(),
  precheckMigration: vi.fn(),
}))
const metadataMocks = vi.hoisted(() => ({ getTables: vi.fn(), getDatabases: vi.fn() }))
const datasourceMocks = vi.hoisted(() => ({ getDataSourceList: vi.fn() }))
const profileMocks = vi.hoisted(() => ({
  listTransferProfiles: vi.fn(),
  saveTransferProfile: vi.fn(),
  deleteTransferProfile: vi.fn(),
}))

vi.mock('../api/data-transfer', () => apiMocks)
vi.mock('../api/metadata', () => metadataMocks)
vi.mock('../api/datasource', () => datasourceMocks)
vi.mock('../api/profile', () => profileMocks)
vi.mock('../notifications/events', () => ({ publishAppNotification: vi.fn() }))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

const SOURCE_TABLE = 'dbn_customer'
const EXISTING_TARGET = 'already_there'

async function mountDialog() {
  const DataTransferDialog = (await import('../components/workbench/DataTransferDialog.vue')).default
  const wrapper = mount(DataTransferDialog, {
    props: { visible: true, connectionId: 1, database: 'testdata', dbType: 'MySQL' },
    global: {
      // 只关心 script 里的状态流转，模板一律 stub 掉，避免拉 Element Plus 真组件
      stubs: {
        'el-dialog': { template: '<div><slot /><slot name="footer" /></div>' },
        'el-steps': true, 'el-step': true, 'el-form': { template: '<div><slot /></div>' },
        'el-form-item': { template: '<div><slot /></div>' },
        'el-select': true, 'el-option': true, 'el-input': true, 'el-input-number': true,
        'el-table': true, 'el-table-column': true, 'el-tag': true, 'el-button': true,
        'el-radio-group': true, 'el-radio': true, 'el-progress': true, 'el-alert': true,
        'el-descriptions': true, 'el-descriptions-item': true, 'el-collapse': true,
        'el-collapse-item': true, 'el-icon': true, 'el-empty': true, 'el-tooltip': true,
      },
    },
  })
  await nextTick()
  return wrapper
}

/** 走完「选目标 → 预览」，拿到 step 1 的 tableMappings。 */
async function toMappingStep(wrapper: Awaited<ReturnType<typeof mountDialog>>) {
  const vm = wrapper.vm as any
  vm.targetDsId = 1
  vm.targetDb = 'testdata'
  await vm.doPreview()
  await nextTick()
  return vm
}

describe('数据传输：目标表名改写后的 exists 判定', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    datasourceMocks.getDataSourceList.mockResolvedValue({
      data: [{ id: 1, name: '本地库', dbType: 'MySQL' }],
    })
    profileMocks.listTransferProfiles.mockResolvedValue({ data: [] })
    metadataMocks.getDatabases.mockResolvedValue({ data: ['testdata'] })
    // 源表清单 / 目标库现有表清单：源表在目标库里也存在（同库传输）
    metadataMocks.getTables.mockResolvedValue({ data: [SOURCE_TABLE, EXISTING_TARGET] })
    apiMocks.executeTransfer.mockResolvedValue({ data: { taskId: '' } })
    apiMocks.getTransferProgress.mockResolvedValue({ status: 'COMPLETED', completedTables: 1 })
  })

  it('预览时同名表判为已存在', async () => {
    const vm = await toMappingStep(await mountDialog())
    const row = vm.tableMappings.find((m: any) => m.sourceTableName === SOURCE_TABLE)
    expect(row.targetTableName).toBe(SOURCE_TABLE)
    expect(row.exists, '同库传输时源表在目标库存在').toBe(true)
  })

  it('改成不存在的目标表名后 exists 转 false，请求里 createTargetTable 为 true', async () => {
    const wrapper = await mountDialog()
    const vm = await toMappingStep(wrapper)
    const row = vm.tableMappings.find((m: any) => m.sourceTableName === SOURCE_TABLE)

    row.targetTableName = 'brand_new_table'
    vm.onTargetTableNameChange(row)
    await nextTick()
    expect(row.exists, '新表名在目标库不存在').toBe(false)

    vm.selectedTables = [row]
    await vm.doExecute()

    const payload = apiMocks.executeTransfer.mock.calls.at(-1)?.[0]
    expect(payload.tables).toHaveLength(1)
    expect(payload.tables[0].targetTableName).toBe('brand_new_table')
    expect(
      payload.tables[0].createTargetTable,
      '目标表不存在时必须让后端建表，否则直接 INSERT 会 FAILED',
    ).toBe(true)
  })

  it('改成目标库已存在的表名后 exists 转 true，不重复建表', async () => {
    const wrapper = await mountDialog()
    const vm = await toMappingStep(wrapper)
    const row = vm.tableMappings.find((m: any) => m.sourceTableName === SOURCE_TABLE)

    row.targetTableName = EXISTING_TARGET
    vm.onTargetTableNameChange(row)
    await nextTick()
    expect(row.exists).toBe(true)

    vm.selectedTables = [row]
    await vm.doExecute()

    const payload = apiMocks.executeTransfer.mock.calls.at(-1)?.[0]
    expect(
      payload.tables[0].createTargetTable,
      '目标表已存在时再建一次会报 already exists',
    ).toBe(false)
  })

  it('目标表名大小写不同也算已存在（Oracle 元数据回传大写）', async () => {
    metadataMocks.getTables.mockResolvedValue({ data: ['DBN_CUSTOMER', 'ALREADY_THERE'] })
    const vm = await toMappingStep(await mountDialog())
    const row = vm.tableMappings[0]
    row.targetTableName = 'already_there'
    vm.onTargetTableNameChange(row)
    await nextTick()
    expect(row.exists, '大小写不同不应判成新建').toBe(true)
  })

  it('目标表名清空时不判为已存在', async () => {
    const vm = await toMappingStep(await mountDialog())
    const row = vm.tableMappings[0]
    row.targetTableName = '   '
    vm.onTargetTableNameChange(row)
    await nextTick()
    expect(row.exists).toBe(false)
  })
})
