import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, inject, nextTick, provide } from 'vue'
import MigrationAssessment from './MigrationAssessment.vue'
import type { MigrationAssessmentReport } from '@/api/migration'

const mocks = vi.hoisted(() => ({
  fetchDataSources: vi.fn(),
  getDatabases: vi.fn(),
  assessMigration: vi.fn(),
  saveText: vi.fn(),
  message: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn()
  },
  dataSources: [
    { id: 1, name: 'MySQL源', dbType: 'MYSQL' },
    { id: 2, name: 'Oracle源', dbType: 'ORACLE' }
  ]
}))

vi.mock('@/stores/datasource', () => ({
  useDataSourceStore: () => ({
    dataSources: mocks.dataSources,
    fetchDataSources: mocks.fetchDataSources
  })
}))
vi.mock('@/api/metadata', () => ({ getDatabases: mocks.getDatabases }))
vi.mock('@/api/migration', () => ({ assessMigration: mocks.assessMigration }))
vi.mock('element-plus', () => ({ ElMessage: mocks.message }))
vi.mock('@element-plus/icons-vue', () => ({ ArrowDown: { name: 'ArrowDown', render: () => null } }))
vi.mock('@/utils/fileDownload', () => ({ saveText: mocks.saveText }))

const PassThroughStub = defineComponent({
  setup(_, { slots }) {
    return () => h('div', slots.default?.())
  }
})
const ButtonStub = defineComponent({
  props: { loading: Boolean, disabled: Boolean },
  emits: ['click'],
  setup(props, { emit, slots }) {
    return () => h('button', {
      disabled: props.disabled,
      'data-loading': String(props.loading),
      onClick: () => emit('click')
    }, slots.default?.())
  }
})
const OptionStub = defineComponent({
  props: { label: [String, Number], value: [String, Number] },
  setup(props) {
    return () => h('span', { class: 'option-stub', 'data-value': String(props.value ?? '') }, String(props.label ?? ''))
  }
})
const EmptyStub = defineComponent({
  props: { description: String },
  setup(props) {
    return () => h('div', { class: 'empty-stub' }, props.description)
  }
})
const ROWS_KEY = Symbol('table-rows')
const TableStub = defineComponent({
  props: { data: { type: Array, default: () => [] } },
  setup(props, { slots }) {
    // 把行数据下发给列，让列的作用域插槽（风险标签、展开行、分类标签）真正渲染出来，
    // 否则这些模板分支在单测里永远不会执行。
    provide(ROWS_KEY, computed(() => props.data))
    return () => h('div', { class: 'table-stub' }, [JSON.stringify(props.data), slots.default?.()])
  }
})
// 真实 el-table-column 才注册到表格列存储。这里渲染出 label/prop，
// 用来锁定"列真的声明了"——此前模板误写成 el-column，被 `ElColumn: true` 掩盖，
// 两个兼容性 tab 在浏览器里是零列空表。
const TableColumnStub = defineComponent({
  props: { prop: String, label: String, width: [String, Number], type: String },
  setup(props, { slots }) {
    const rows = inject<any>(ROWS_KEY, computed(() => []))
    return () => h('div', {
      class: 'table-column-stub',
      'data-prop': props.prop ?? '',
      'data-label': props.label ?? '',
      'data-type': props.type ?? ''
    }, slots.default
      ? (rows.value as any[]).map((row, i) => h('div', { key: i, class: 'cell-stub' }, slots.default!({ row })))
      : undefined)
  }
})
const RadioGroupStub = defineComponent({
  props: { modelValue: String },
  emits: ['update:modelValue'],
  setup(props, { slots }) {
    return () => h('div', { class: 'radio-group-stub', 'data-value': props.modelValue ?? '' }, slots.default?.())
  }
})
const RadioButtonStub = defineComponent({
  props: { label: String },
  setup(props, { slots }) {
    return () => h('div', {
      class: 'radio-button-stub',
      'data-label': props.label ?? ''
    }, slots.default?.())
  }
})
const InputStub = defineComponent({
  props: { modelValue: String, placeholder: String },
  emits: ['update:modelValue'],
  setup(props) {
    return () => h('input', { class: 'input-stub', value: props.modelValue ?? '' })
  }
})
const AlertStub = defineComponent({
  props: { type: String, closable: Boolean },
  setup(props, { slots }) {
    return () => h('div', { class: 'alert-stub', 'data-type': props.type }, [
      slots.title?.(),
      slots.default?.()
    ])
  }
})
const DropdownStub = defineComponent({
  emits: ['command'],
  setup(_, { slots }) {
    return () => h('div', { class: 'dropdown-stub' }, [slots.default?.(), slots.dropdown?.()])
  }
})
const DropdownItemStub = defineComponent({
  props: { command: String },
  setup(props, { slots }) {
    return () => h('div', {
      class: 'dropdown-item-stub',
      'data-command': props.command ?? ''
    }, slots.default?.())
  }
})

const elementStubs = {
  ElForm: PassThroughStub,
  ElFormItem: PassThroughStub,
  ElSelect: PassThroughStub,
  ElOption: OptionStub,
  ElButton: ButtonStub,
  ElTabs: PassThroughStub,
  ElTabPane: PassThroughStub,
  ElTable: TableStub,
  ElTableColumn: TableColumnStub,
  ElTag: PassThroughStub,
  ElEmpty: EmptyStub,
  ElAlert: AlertStub,
  ElDropdown: DropdownStub,
  ElDropdownMenu: PassThroughStub,
  ElDropdownItem: DropdownItemStub,
  ElIcon: PassThroughStub,
  ElRadioGroup: RadioGroupStub,
  ElRadioButton: RadioButtonStub,
  ElInput: InputStub,
  ArrowDown: true
}

function mountAssessment() {
  return mount(MigrationAssessment, { global: { stubs: elementStubs } }) as any
}

function optionLabels(wrapper: ReturnType<typeof mountAssessment>) {
  return wrapper.findAll('.option-stub').map((option: any) => option.text())
}

function report(overrides: Partial<MigrationAssessmentReport> = {}): MigrationAssessmentReport {
  return {
    overallRisk: 'MEDIUM',
    estimatedEffort: '5人天',
    totalObjects: 120,
    typeIssues: [{
      sourceType: 'DATETIME',
      targetType: 'TIMESTAMP',
      risk: 'LOW',
      warning: '自动映射',
      affectedCount: 5
    }],
    objectIssues: [{
      objectType: 'PROCEDURE',
      objectName: 'sp_calculate',
      risk: 'HIGH',
      reason: '使用了不兼容的语法',
      recommendation: '需要人工改写'
    }],
    recommendations: [{
      priority: 'P0',
      title: '修改存储过程',
      detail: '3 个存储过程需要改写'
    }],
    ...overrides
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('MigrationAssessment.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getDatabases.mockResolvedValue([])
    mocks.saveText.mockResolvedValue(true)
  })

  it('挂载时使用 mock store，渲染真实空状态且不触发 datasource 网络模块', () => {
    const wrapper = mountAssessment()

    expect(mocks.fetchDataSources).toHaveBeenCalledTimes(1)
    expect(wrapper.find('h3').text()).toContain('迁移兼容性评估')
    expect(wrapper.find('.assessment-subtitle').text()).toContain('扫描源库对象')
    expect(optionLabels(wrapper)).toEqual(expect.arrayContaining(['MySQL源', 'Oracle源']))
    expect(wrapper.find('.empty-stub').text()).toBe('配置源数据库和目标类型后开始评估')
    expect(wrapper.vm.report).toBeNull()
  })

  it('按裸 string[] 契约加载并渲染源数据库选项', async () => {
    mocks.getDatabases.mockResolvedValue(['db1', 'db2', 'db3'])
    const wrapper = mountAssessment()
    wrapper.vm.form.sourceConnectionId = 1

    await wrapper.vm.onSourceConnectionChange()
    await nextTick()

    expect(mocks.getDatabases).toHaveBeenCalledWith(1)
    expect(wrapper.vm.sourceDatabases).toEqual(['db1', 'db2', 'db3'])
    expect(optionLabels(wrapper)).toEqual(expect.arrayContaining(['db1', 'db2', 'db3']))
  })

  it('源数据库加载失败时显示精确错误且保持空选项', async () => {
    mocks.getDatabases.mockRejectedValue(new Error('网络错误'))
    const wrapper = mountAssessment()
    wrapper.vm.form.sourceConnectionId = 1

    await wrapper.vm.onSourceConnectionChange()

    expect(wrapper.vm.sourceDatabases).toEqual([])
    expect(mocks.message.error).toHaveBeenCalledWith('获取数据库列表失败: 网络错误')
  })

  it('目标类型控制版本选项、清除旧版本并驱动表单门禁', async () => {
    const wrapper = mountAssessment()
    expect(wrapper.vm.canAssess).toBeFalsy()

    wrapper.vm.form.sourceConnectionId = 1
    wrapper.vm.form.sourceDatabase = 'db1'
    wrapper.vm.form.targetDbType = 'DM'
    await nextTick()
    expect(wrapper.vm.targetVersionOptions.map((option: any) => option.label)).toEqual([
      'DM8 (兼容 Oracle 12c+)',
      'DM7 (兼容 Oracle 11g)'
    ])
    expect(optionLabels(wrapper)).toEqual(expect.arrayContaining([
      'DM8 (兼容 Oracle 12c+)', 'DM7 (兼容 Oracle 11g)'
    ]))
    expect(wrapper.vm.canAssess).toBeTruthy()

    wrapper.vm.form.targetVersion = '8.1'
    wrapper.vm.form.targetDbType = 'OPENGAUSS'
    wrapper.vm.onTargetTypeChange()
    expect(wrapper.vm.form.targetVersion).toBe('')
    expect(wrapper.vm.targetVersionOptions).toHaveLength(3)
  })

  it('提交精确 payload，消费裸报告并渲染实际摘要、问题和建议 DOM', async () => {
    const response = report()
    mocks.assessMigration.mockResolvedValue(response)
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: '8.1'
    }

    await wrapper.vm.runAssessment()
    await nextTick()

    expect(mocks.assessMigration).toHaveBeenCalledWith({
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: '8.1'
    })
    expect(wrapper.vm.report).toEqual(response)
    expect(wrapper.vm.assessing).toBe(false)
    expect(mocks.message.success).toHaveBeenCalledWith('评估完成')
    expect(wrapper.find('.report-summary').text()).toContain('MEDIUM')
    expect(wrapper.find('.report-summary').text()).toContain('5人天')
    expect(wrapper.find('.report-summary').text()).toContain('120')
    expect(wrapper.findAll('.table-stub')[0].text()).toContain('DATETIME')
    expect(wrapper.findAll('.table-stub')[1].text()).toContain('sp_calculate')
    expect(wrapper.find('.recommendation-item').text()).toContain('修改存储过程')
    expect(wrapper.find('.recommendation-item').text()).toContain('3 个存储过程需要改写')
  })

  it('空版本转换为 undefined', async () => {
    mocks.assessMigration.mockResolvedValue(report({ overallRisk: 'LOW' }))
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: ''
    }

    await wrapper.vm.runAssessment()

    expect(mocks.assessMigration).toHaveBeenCalledWith(expect.objectContaining({ targetVersion: undefined }))
    expect(wrapper.vm.report?.overallRisk).toBe('LOW')
  })

  it('重复评估不并发，请求失败后复位 loading 并恢复空状态', async () => {
    const pending = deferred<MigrationAssessmentReport>()
    mocks.assessMigration.mockReturnValue(pending.promise)
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: ''
    }

    const first = wrapper.vm.runAssessment()
    const second = wrapper.vm.runAssessment()
    expect(wrapper.vm.assessing).toBe(true)
    expect(mocks.assessMigration).toHaveBeenCalledTimes(1)

    pending.reject(new Error('连接超时'))
    await Promise.all([first, second])
    await nextTick()
    expect(wrapper.vm.assessing).toBe(false)
    expect(wrapper.vm.report).toBeNull()
    expect(mocks.message.error).toHaveBeenCalledWith('评估失败: 连接超时')
    expect(wrapper.find('.empty-stub').exists()).toBe(true)
  })

  it('重置清空表单、库选项和报告并恢复空状态', async () => {
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: '8.1'
    }
    wrapper.vm.sourceDatabases = ['db1']
    wrapper.vm.report = report()

    wrapper.vm.resetForm()
    await nextTick()

    expect(wrapper.vm.form).toEqual({
      sourceConnectionId: undefined,
      sourceDatabase: '',
      targetDbType: '',
      targetVersion: ''
    })
    expect(wrapper.vm.sourceDatabases).toEqual([])
    expect(wrapper.vm.report).toBeNull()
    expect(wrapper.find('.assessment-report').exists()).toBe(false)
    expect(wrapper.find('.empty-stub').text()).toContain('配置源数据库')
  })

  it('风险标签覆盖四档，含 CRITICAL', () => {
    const wrapper = mountAssessment()

    expect(wrapper.vm.riskTagType('LOW')).toBe('success')
    expect(wrapper.vm.riskTagType('MEDIUM')).toBe('warning')
    expect(wrapper.vm.riskTagType('HIGH')).toBe('danger')
    expect(wrapper.vm.riskTagType('CRITICAL')).toBe('danger')
    expect(wrapper.vm.riskTagType('UNKNOWN')).toBe('info')
  })

  it('两个兼容性表格真的声明了列（回归 el-column 空表 bug）', async () => {
    mocks.assessMigration.mockResolvedValue(report())
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: ''
    }

    await wrapper.vm.runAssessment()
    await nextTick()

    const columns = wrapper.findAll('.table-column-stub')
    // 类型表 展开列 + 6 列，对象表 6 列
    expect(columns.length).toBe(13)

    const props = columns.map((c: any) => c.attributes('data-prop'))
    expect(props).toEqual([
      '', 'sourceType', 'targetType', 'risk', 'warning', 'affectedCount', 'affectedTableCount',
      'category', 'objectType', 'objectName', 'risk', 'reason', 'recommendation'
    ])
    expect(columns[0].attributes('data-type')).toBe('expand')

    const labels = columns.map((c: any) => c.attributes('data-label'))
    expect(labels).toContain('源类型')
    expect(labels).toContain('影响列数')
    expect(labels).toContain('影响表数')
    expect(labels).toContain('分类')
    expect(labels).toContain('对象名称')
    expect(labels).toContain('建议')
  })

  it('展开行落到具体 表.列，截断时写明真实总数', async () => {
    mocks.assessMigration.mockResolvedValue(report({
      typeIssues: [{
        sourceType: 'ENUM',
        targetType: 'VARCHAR',
        risk: 'MEDIUM',
        warning: 'ENUM 需转字符串',
        affectedCount: 47,
        affectedTableCount: 12,
        affectedColumns: ['orders.status', 'users.level'],
        truncated: true
      }]
    }))
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1, sourceDatabase: 'db1', targetDbType: 'DM', targetVersion: ''
    }

    await wrapper.vm.runAssessment()
    await nextTick()

    const tags = wrapper.findAll('.affected-column-tag').map((t: any) => t.text())
    expect(tags).toEqual(['orders.status', 'users.level'])
    expect(wrapper.find('.expand-hint').text()).toContain('实际共影响')
    expect(wrapper.find('.expand-hint').text()).toContain('47 列')
  })

  it('没有列名样本时展开行明确说明未采集，而不是显示空白', async () => {
    mocks.assessMigration.mockResolvedValue(report({
      typeIssues: [{
        sourceType: 'JSON', targetType: 'TEXT', risk: 'LOW', warning: 'JSON 降级', affectedCount: 2
      }]
    }))
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1, sourceDatabase: 'db1', targetDbType: 'DM', targetVersion: ''
    }

    await wrapper.vm.runAssessment()
    await nextTick()

    expect(wrapper.find('.expand-hint').text()).toBe('本次扫描未采集到具体列名。')
    expect(wrapper.findAll('.affected-column-tag').length).toBe(0)
  })

  it('库内对象与版本能力差异分开计数并可分别筛选', async () => {
    mocks.assessMigration.mockResolvedValue(report({
      objectIssues: [
        { objectType: 'PROCEDURE', objectName: 'sp_a', risk: 'HIGH', reason: '语法差异', recommendation: '改写', category: 'OBJECT' },
        { objectType: 'TRIGGER', objectName: 'trg_b', risk: 'MEDIUM', reason: '语法差异', recommendation: '检查', category: 'OBJECT' },
        { objectType: 'FEATURE', objectName: 'JSON 类型', risk: 'HIGH', reason: 'DM7 不支持', recommendation: '升级', category: 'VERSION_FEATURE' }
      ]
    }))
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1, sourceDatabase: 'db1', targetDbType: 'DM', targetVersion: ''
    }

    await wrapper.vm.runAssessment()
    await nextTick()

    expect(wrapper.vm.realObjectCount).toBe(2)
    expect(wrapper.vm.versionFeatureCount).toBe(1)
    expect(wrapper.vm.filteredObjectIssues).toHaveLength(3)

    wrapper.vm.objectCategoryFilter = 'VERSION_FEATURE'
    await nextTick()
    expect(wrapper.vm.filteredObjectIssues.map((o: any) => o.objectName)).toEqual(['JSON 类型'])

    wrapper.vm.objectCategoryFilter = 'OBJECT'
    await nextTick()
    expect(wrapper.vm.filteredObjectIssues.map((o: any) => o.objectName)).toEqual(['sp_a', 'trg_b'])
  })

  it('缺少 category 的旧报告按库内对象处理，不会凭空归到版本能力', async () => {
    mocks.assessMigration.mockResolvedValue(report())
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1, sourceDatabase: 'db1', targetDbType: 'DM', targetVersion: ''
    }

    await wrapper.vm.runAssessment()
    await nextTick()

    expect(wrapper.vm.realObjectCount).toBe(1)
    expect(wrapper.vm.versionFeatureCount).toBe(0)
    expect(wrapper.vm.categoryLabel(undefined)).toBe('库内对象')
    expect(wrapper.vm.categoryLabel('VERSION_FEATURE')).toBe('版本能力')
  })

  it('关键词筛选跨对象名/类型/原因，无匹配时给出筛选空态', async () => {
    mocks.assessMigration.mockResolvedValue(report({
      objectIssues: [
        { objectType: 'PROCEDURE', objectName: 'sp_order', risk: 'HIGH', reason: '游标语法', recommendation: '改写', category: 'OBJECT' },
        { objectType: 'TRIGGER', objectName: 'trg_user', risk: 'LOW', reason: '自增依赖', recommendation: '检查', category: 'OBJECT' }
      ]
    }))
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1, sourceDatabase: 'db1', targetDbType: 'DM', targetVersion: ''
    }
    await wrapper.vm.runAssessment()

    wrapper.vm.objectKeyword = 'trg'
    await nextTick()
    expect(wrapper.vm.filteredObjectIssues.map((o: any) => o.objectName)).toEqual(['trg_user'])

    wrapper.vm.objectKeyword = '游标'
    await nextTick()
    expect(wrapper.vm.filteredObjectIssues.map((o: any) => o.objectName)).toEqual(['sp_order'])

    wrapper.vm.objectKeyword = 'PROCEDURE'
    await nextTick()
    expect(wrapper.vm.filteredObjectIssues).toHaveLength(1)

    wrapper.vm.objectKeyword = '不存在的东西'
    await nextTick()
    expect(wrapper.vm.filteredObjectIssues).toHaveLength(0)
    expect(wrapper.findAll('.empty-stub').map((e: any) => e.text()))
      .toContain('当前筛选条件下没有匹配的对象')
  })

  it('建议措施可跳转到对应证据章节，无关章节不给按钮', async () => {
    mocks.assessMigration.mockResolvedValue(report({
      recommendations: [
        { priority: 'P0', title: '高风险对象改写', detail: 'd', targetSection: 'objects' },
        { priority: 'P1', title: '数据类型映射确认', detail: 'd', targetSection: 'types' },
        { priority: 'P2', title: '一致性校验', detail: 'd', targetSection: 'none' }
      ]
    }))
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1, sourceDatabase: 'db1', targetDbType: 'DM', targetVersion: ''
    }

    await wrapper.vm.runAssessment()
    await nextTick()

    const jumps = wrapper.findAll('.rec-jump')
    expect(jumps.length).toBe(2)
    expect(jumps[0].text()).toBe('查看对象兼容性 →')
    expect(jumps[1].text()).toBe('查看类型兼容性 →')

    expect(wrapper.vm.activeTab).toBe('types')
    await jumps[0].trigger('click')
    expect(wrapper.vm.activeTab).toBe('objects')
    await jumps[1].trigger('click')
    expect(wrapper.vm.activeTab).toBe('types')

    // targetSection = 'none' / undefined 不应该产生一个点了没反应的按钮
    expect(wrapper.vm.canJump('none')).toBe(false)
    expect(wrapper.vm.canJump(undefined)).toBe(false)
    wrapper.vm.jumpToSection('none')
    expect(wrapper.vm.activeTab).toBe('types')
  })

  it('三个章节各自渲染空状态，而不是零列空表', async () => {
    mocks.assessMigration.mockResolvedValue(report({
      typeIssues: [],
      objectIssues: [],
      recommendations: []
    }))
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: ''
    }

    await wrapper.vm.runAssessment()
    await nextTick()

    expect(wrapper.findAll('.table-stub').length).toBe(0)
    const emptyTexts = wrapper.findAll('.empty-stub').map((e: any) => e.text())
    expect(emptyTexts).toContain('未发现类型兼容性问题')
    expect(emptyTexts).toContain('未发现对象兼容性问题')
    expect(emptyTexts).toContain('暂无建议措施')
  })

  it('partial 报告渲染扫描不完整警告，逐条列出降级原因', async () => {
    mocks.assessMigration.mockResolvedValue(report({
      typeIssues: [],
      partial: true,
      scanWarnings: ['列类型扫描失败，该部分结果不完整: timeout', '暂不支持扫描 KAFKA 的列类型']
    }))
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: ''
    }

    await wrapper.vm.runAssessment()
    await nextTick()

    const banner = wrapper.find('.alert-stub')
    expect(banner.exists()).toBe(true)
    expect(banner.attributes('data-type')).toBe('warning')
    expect(banner.text()).toContain('扫描不完整警告')
    const items = wrapper.findAll('.warning-list li').map((li: any) => li.text())
    expect(items).toEqual([
      '列类型扫描失败，该部分结果不完整: timeout',
      '暂不支持扫描 KAFKA 的列类型'
    ])
  })

  it('扫描完整时不显示警告横幅', async () => {
    mocks.assessMigration.mockResolvedValue(report({ partial: false, scanWarnings: [] }))
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: ''
    }

    await wrapper.vm.runAssessment()
    await nextTick()

    expect(wrapper.find('.alert-stub').exists()).toBe(false)
  })

  it('建议措施按优先级着色并展示相关项', async () => {
    mocks.assessMigration.mockResolvedValue(report({
      recommendations: [
        { priority: 'P0', title: '高风险对象改写', detail: '需人工改写', relatedItems: ['PROCEDURE: sp_a'], targetSection: 'objects' },
        { priority: 'P2', title: '一致性校验', detail: '行级校验', relatedItems: [], targetSection: 'none' }
      ]
    }))
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: ''
    }

    await wrapper.vm.runAssessment()
    await nextTick()

    const priorities = wrapper.findAll('.rec-priority')
    expect(priorities[0].classes()).toContain('priority-p0')
    expect(priorities[1].classes()).toContain('priority-p2')

    const related = wrapper.findAll('.rec-related')
    expect(related.length).toBe(1)
    expect(related[0].text()).toContain('PROCEDURE: sp_a')
  })

  it('导出菜单提供三种格式', async () => {
    mocks.assessMigration.mockResolvedValue(report())
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: ''
    }

    await wrapper.vm.runAssessment()
    await nextTick()

    const commands = wrapper.findAll('.dropdown-item-stub').map((i: any) => i.attributes('data-command'))
    expect(commands).toEqual(['html', 'markdown', 'json'])
  })

  it('导出 HTML 落盘真实内容并按源库/目标库命名', async () => {
    mocks.assessMigration.mockResolvedValue(report({
      meta: {
        sourceName: 'MySQL源',
        sourceDbType: 'MYSQL',
        sourceDatabase: 'db1',
        targetDbType: 'DM',
        targetVersion: '8.1',
        assessedAt: '2026-08-04T10:00:00',
        tableCount: 3,
        columnCount: 20
      }
    }))
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: '8.1'
    }
    await wrapper.vm.runAssessment()

    await wrapper.vm.exportReport('html')

    expect(mocks.saveText).toHaveBeenCalledTimes(1)
    const [filename, content, mime] = mocks.saveText.mock.calls[0]
    expect(filename).toBe('MySQL源_to_DM_迁移评估.html')
    expect(mime).toBe('text/html')
    expect(content).toContain('<!DOCTYPE html>')
    expect(content).toContain('sp_calculate')
    expect(content).toContain('DATETIME')
    expect(content).toContain('修改存储过程')
    expect(mocks.message.success).toHaveBeenCalledWith('导出成功')
  })

  it('导出 Markdown 和 JSON 使用各自的扩展名与 MIME', async () => {
    mocks.assessMigration.mockResolvedValue(report())
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: ''
    }
    await wrapper.vm.runAssessment()

    await wrapper.vm.exportReport('markdown')
    expect(mocks.saveText.mock.calls[0][0]).toBe('迁移评估报告.md')
    expect(mocks.saveText.mock.calls[0][2]).toBe('text/markdown')

    await wrapper.vm.exportReport('json')
    expect(mocks.saveText.mock.calls[1][0]).toBe('迁移评估报告.json')
    expect(mocks.saveText.mock.calls[1][2]).toBe('application/json')
    expect(JSON.parse(mocks.saveText.mock.calls[1][1]).overallRisk).toBe('MEDIUM')
  })

  it('用户取消保存时不提示成功', async () => {
    mocks.saveText.mockResolvedValue(false)
    mocks.assessMigration.mockResolvedValue(report())
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: ''
    }
    await wrapper.vm.runAssessment()
    mocks.message.success.mockClear()

    await wrapper.vm.exportReport('html')

    expect(mocks.saveText).toHaveBeenCalledTimes(1)
    expect(mocks.message.success).not.toHaveBeenCalled()
    expect(mocks.message.error).not.toHaveBeenCalled()
  })

  it('落盘失败提示精确错误并复位导出 loading', async () => {
    mocks.saveText.mockRejectedValue(new Error('磁盘已满'))
    mocks.assessMigration.mockResolvedValue(report())
    const wrapper = mountAssessment()
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: ''
    }
    await wrapper.vm.runAssessment()

    await wrapper.vm.exportReport('html')

    expect(mocks.message.error).toHaveBeenCalledWith('磁盘已满')
    expect(wrapper.vm.exportLoading).toBeNull()
  })

  it('没有报告时导出是空操作，重复点击不并发', async () => {
    const wrapper = mountAssessment()

    await wrapper.vm.exportReport('html')
    expect(mocks.saveText).not.toHaveBeenCalled()

    mocks.assessMigration.mockResolvedValue(report())
    wrapper.vm.form = {
      sourceConnectionId: 1,
      sourceDatabase: 'db1',
      targetDbType: 'DM',
      targetVersion: ''
    }
    await wrapper.vm.runAssessment()

    const pending = deferred<boolean>()
    mocks.saveText.mockReturnValue(pending.promise)
    const first = wrapper.vm.exportReport('html')
    const second = wrapper.vm.exportReport('markdown')
    expect(mocks.saveText).toHaveBeenCalledTimes(1)

    pending.resolve(true)
    await Promise.all([first, second])
    expect(wrapper.vm.exportLoading).toBeNull()
  })
})
