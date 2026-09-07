import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, inject, nextTick, provide } from 'vue'
import { ElMessage } from 'element-plus'
import RoutineExecutionDialog from '../../components/workbench/RoutineExecutionDialog.vue'

const apiMocks = vi.hoisted(() => ({ getRoutineParameters: vi.fn() }))

vi.mock('../../api/metadata', () => ({
  getRoutineParameters: apiMocks.getRoutineParameters
}))

const DialogStub = defineComponent({
  name: 'ElDialog',
  props: { modelValue: Boolean },
  emits: ['update:modelValue'],
  setup(props, { slots }) {
    return () => props.modelValue
      ? h('section', { class: 'dialog-stub' }, [slots.default?.(), slots.footer?.()])
      : null
  }
})

const Passthrough = defineComponent({
  setup(_, { slots }) {
    return () => h('div', slots.default?.())
  }
})

/**
 * el-table 的 scoped slot 需要真的按行渲染，否则测不到每行的输入控件。
 * 真实 el-table 是由 el-table 把 row 注入到 column 的 slot 里，
 * 这里用 provide/inject 复刻这条链路——column stub 自己造 `{ row: {} }`
 * 会把行数据抹平，测出来的控件全是空行。
 */
const ROW_KEY = Symbol('routine-row')

const TableStub = defineComponent({
  name: 'ElTable',
  props: { data: { type: Array, default: () => [] } },
  setup(props, { slots }) {
    return () => h('div', { class: 'table-stub' },
      (props.data as any[]).map((row, index) => h(
        defineComponent({
          setup() {
            provide(ROW_KEY, row)
            return () => h('div', { class: 'row-stub' }, slots.default?.({ row }))
          }
        }),
        { key: index }
      ))
    )
  }
})

const TableColumnStub = defineComponent({
  name: 'ElTableColumn',
  setup(_, { slots }) {
    const row = inject<any>(ROW_KEY, {})
    return () => h('div', slots.default ? slots.default({ row }) : [])
  }
})

/**
 * 注意 onInput 必须「先同步 modelValue 再转发组件自己的 @input」：
 * 直接 `...attrs` 覆盖 onInput 会把组件上的 @input="onParameterChanged" 顶掉，
 * 表现是值更新了但 SQL 不重算，属于 stub 造成的假红。
 */
const ModelInputStub = defineComponent({
  inheritAttrs: false,
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { attrs, emit }) {
    return () => {
      const forwarded = attrs.onInput as ((e: Event) => void) | undefined
      return h(attrs.type === 'textarea' ? 'textarea' : 'input', {
        ...attrs,
        value: props.modelValue,
        onInput: (event: Event) => {
          emit('update:modelValue', (event.target as HTMLInputElement).value)
          forwarded?.(event)
        }
      })
    }
  }
})

const CheckboxStub = defineComponent({
  name: 'ElCheckbox',
  inheritAttrs: false,
  props: { modelValue: { type: Boolean, default: false }, disabled: Boolean },
  emits: ['update:modelValue', 'change'],
  setup(props, { attrs, emit }) {
    return () => h('input', {
      ...attrs,
      type: 'checkbox',
      checked: props.modelValue,
      disabled: props.disabled,
      onChange: (event: Event) => {
        const next = (event.target as HTMLInputElement).checked
        emit('update:modelValue', next)
        emit('change', next)
      }
    })
  }
})

const ButtonStub = defineComponent({
  inheritAttrs: false,
  props: { disabled: Boolean },
  setup(props, { attrs, slots }) {
    return () => h('button', { ...attrs, disabled: props.disabled }, slots.default?.())
  }
})

const oracleParams = [
  { name: 'P_NAME', dataType: 'VARCHAR2', mode: 'IN', ordinal: 1, defaultKnowledge: 'NO' },
  { name: 'P_AGE', dataType: 'NUMBER', ordinal: 2, mode: 'IN', defaultKnowledge: 'YES' }
]

function mountDialog(props: Record<string, unknown> = {}) {
  return mount(RoutineExecutionDialog, {
    props: {
      modelValue: false,
      dataSourceId: 7,
      dbType: 'ORACLE',
      databaseName: 'ORCL',
      schemaName: 'HR',
      routineName: 'ADD_EMP',
      objectKind: 'procedure',
      ...props
    },
    global: {
      stubs: {
        ElDialog: DialogStub,
        ElAlert: Passthrough,
        ElTable: TableStub,
        ElTableColumn: TableColumnStub,
        ElTag: Passthrough,
        ElTooltip: Passthrough,
        ElInput: ModelInputStub,
        ElCheckbox: CheckboxStub,
        ElButton: ButtonStub
      }
    }
  })
}

describe('RoutineExecutionDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // request 拦截器已剥掉 Result 外壳，API 直接 resolve 成数组
    apiMocks.getRoutineParameters.mockResolvedValue(oracleParams)
    vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: vi.fn() } as any))
    vi.spyOn(ElMessage, 'info').mockImplementation(() => ({ close: vi.fn() } as any))
  })

  async function openDialog(props: Record<string, unknown> = {}) {
    const wrapper = mountDialog(props)
    await wrapper.setProps({ modelValue: true })
    await nextTick()
    await flushPromises()
    return wrapper
  }

  it('打开时按对象上下文加载参数并生成 SQL 预览', async () => {
    const wrapper = await openDialog()

    expect(apiMocks.getRoutineParameters)
      .toHaveBeenCalledWith(
        7, 'ADD_EMP', 'ORCL', 'HR', undefined, undefined, undefined, 'procedure', undefined,
      )
    const sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).toContain('BEGIN')
    expect(sql).toContain('"HR"."ADD_EMP"')
  })

  it('确知有默认值的参数默认勾选「用默认值」并从 SQL 中省略', async () => {
    const wrapper = await openDialog()

    const sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).not.toContain('P_AGE')
  })

  it('defaultKnowledge=UNKNOWN 的参数禁止勾选「用默认值」', async () => {
    apiMocks.getRoutineParameters.mockResolvedValue(
      [{ name: 'P_X', dataType: 'NUMBER', mode: 'IN', ordinal: 1, defaultKnowledge: 'UNKNOWN' }]
    )
    const wrapper = await openDialog()

    const disabled = wrapper.findAll('input[type="checkbox"]').filter(c => c.attributes('disabled') !== undefined)
    expect(disabled.length).toBeGreaterThan(0)
    // UNKNOWN 不自动省略：实参位仍然存在（留空 → NULL）
    const sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).toContain('BEGIN')
    expect(sql).toContain('NULL')
  })

  it('填参数后 SQL 自动重算', async () => {
    const wrapper = await openDialog()

    await wrapper.get('[data-testid="routine-param-P_NAME"]').setValue('Ann')
    await nextTick()

    const sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).toContain("'Ann'")
  })

  it('用户手改 SQL 后参数变更不再覆盖，需显式点「重新生成」', async () => {
    const wrapper = await openDialog()

    await wrapper.get('[data-testid="routine-sql"]').setValue('-- 我自己写的\nBEGIN NULL; END;')
    await wrapper.get('[data-testid="routine-param-P_NAME"]').setValue('Ann')
    await nextTick()

    let sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).toContain('我自己写的')

    await wrapper.get('[data-testid="routine-regenerate"]').trigger('click')
    await nextTick()

    sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).not.toContain('我自己写的')
    expect(sql).toContain("'Ann'")
  })

  it('参数加载失败降级为可编辑手工模板，不阻断用户', async () => {
    apiMocks.getRoutineParameters.mockRejectedValue(new Error('ORA-00942: table or view does not exist'))
    const wrapper = await openDialog()

    const sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).toContain('参数元数据不可用')
    expect(sql).toContain('<param1>')
    expect(wrapper.text()).toContain('ORA-00942')
  })

  it('HTTP 失败优先显示后端 Result.message，而不是 axios 状态文案', async () => {
    apiMocks.getRoutineParameters.mockRejectedValue({
      message: 'Request failed with status code 500',
      response: { data: { code: 500, message: 'ORA-00942: table or view does not exist' } }
    })
    const wrapper = await openDialog()

    expect(wrapper.text()).toContain('ORA-00942: table or view does not exist')
    expect(wrapper.text()).not.toContain('Request failed with status code 500')
    const sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).toContain('参数元数据不可用')
    expect(sql).toContain('<param1>')
  })

  it('OUT / INOUT 参数在面板内明确提示不自动回收', async () => {
    apiMocks.getRoutineParameters.mockResolvedValue(
      [{ name: 'P_TOTAL', dataType: 'NUMBER', mode: 'INOUT', ordinal: 1, defaultKnowledge: 'NO' }]
    )
    const wrapper = await openDialog()

    expect(wrapper.text()).toContain('不自动回收')
    const sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).toContain('-- ')
  })

  it('纯标量函数的 RETURN 行不误报 OUT / INOUT 告警', async () => {
    apiMocks.getRoutineParameters.mockResolvedValue([
      { name: 'RETURN_VALUE', dataType: 'VARCHAR2', mode: 'RETURN', ordinal: 0,
        defaultKnowledge: 'NO' },
      { name: 'P_ID', dataType: 'NUMBER', mode: 'IN', ordinal: 1, defaultKnowledge: 'NO' }
    ])
    const wrapper = await openDialog({ routineName: 'T_GET_NAME', objectKind: 'function' })

    expect(wrapper.text()).not.toContain('存在 OUT / IN OUT 参数')
    expect(wrapper.text()).not.toContain('当前版本不自动回收输出值')
    const sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).toContain('SELECT "HR"."T_GET_NAME"(NULL) AS result FROM DUAL;')
  })

  it('执行与插入编辑器分别派发事件并关闭对话框', async () => {
    const wrapper = await openDialog()
    await wrapper.get('[data-testid="routine-param-P_NAME"]').setValue('Ann')

    await wrapper.get('[data-testid="routine-execute"]').trigger('click')
    expect(wrapper.emitted('execute')?.[0]?.[0]).toContain("'Ann'")
    expect(wrapper.emitted('update:modelValue')).toContainEqual([false])

    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    await wrapper.get('[data-testid="routine-open-editor"]').trigger('click')
    expect(wrapper.emitted('open-in-editor')?.[0]?.[0]).toContain('BEGIN')
  })

  it('SQL 为空时拒绝执行并提示', async () => {
    const wrapper = await openDialog()
    await wrapper.get('[data-testid="routine-sql"]').setValue('   ')
    await wrapper.get('[data-testid="routine-execute"]').trigger('click')

    expect(ElMessage.warning).toHaveBeenCalled()
    expect(wrapper.emitted('execute')).toBeUndefined()
  })

  it('快速切换对象时丢弃过期响应，不用旧参数覆盖新对象', async () => {
    let resolveFirst: (v: any) => void = () => {}
    apiMocks.getRoutineParameters
      .mockImplementationOnce(() => new Promise(res => { resolveFirst = res }))
      .mockResolvedValueOnce(
        [{ name: 'P_NEW', dataType: 'NUMBER', mode: 'IN', ordinal: 1, defaultKnowledge: 'NO' }]
      )

    const wrapper = mountDialog()
    await wrapper.setProps({ modelValue: true })
    await nextTick()

    // 第一个请求未返回就切到另一个过程
    await wrapper.setProps({ routineName: 'OTHER_PROC' })
    await nextTick()
    await flushPromises()

    // 迟到的旧响应不应写入
    resolveFirst(oracleParams)
    await flushPromises()

    const sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).toContain('OTHER_PROC')
    expect(sql).not.toContain('P_NAME')
  })

  it('SQL Server 生成 EXEC 形态并带 @ 前缀', async () => {
    apiMocks.getRoutineParameters.mockResolvedValue(
      [{ name: '@p_id', dataType: 'int', mode: 'IN', ordinal: 1, defaultKnowledge: 'UNKNOWN' }]
    )
    const wrapper = await openDialog({
      dbType: 'SQLSERVER', databaseName: 'ShopDb', schemaName: 'dbo', routineName: 'usp_add'
    })

    const sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).toContain('EXEC [dbo].[usp_add] @p_id =')
  })

  it('PostgreSQL 成功返回空数组时生成已确认无参的函数 SQL', async () => {
    apiMocks.getRoutineParameters.mockResolvedValue([])
    const wrapper = await openDialog({
      dbType: 'POSTGRESQL', databaseName: 'application', schemaName: 'audit',
      routineName: 'f_ping', objectKind: 'function', argSignature: '',
    })

    expect(apiMocks.getRoutineParameters).toHaveBeenCalledWith(
      7, 'f_ping', 'application', 'audit', undefined, undefined, undefined, 'function', undefined,
    )
    const sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).toBe('SELECT "audit"."f_ping"() AS result;')
    expect(sql).not.toContain('<param1>')
    expect(wrapper.text()).toContain('已确认该对象无参数')
  })

  it('PostgreSQL 无参过程透传签名并生成 CALL 空参数 SQL', async () => {
    apiMocks.getRoutineParameters.mockResolvedValue([])
    const wrapper = await openDialog({
      dbType: 'POSTGRESQL', databaseName: 'application', schemaName: 'audit',
      routineName: 'p_ping', objectKind: 'procedure', argSignature: 'integer',
    })

    expect(apiMocks.getRoutineParameters).toHaveBeenCalledWith(
      7, 'p_ping', 'application', 'audit', undefined, undefined, undefined, 'procedure', 'integer',
    )
    const sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).toBe('CALL "audit"."p_ping"();')
    expect(sql).not.toContain('<param1>')
  })

  it('未支持方言成功返回空数组时仍降级，不误判为确认无参', async () => {
    apiMocks.getRoutineParameters.mockResolvedValue([])
    const wrapper = await openDialog({
      dbType: 'MYSQL', databaseName: 'application', schemaName: '', routineName: 'p_unknown',
    })

    const sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).toContain('参数元数据不可用')
    expect(sql).toContain('<param1>')
    expect(wrapper.text()).not.toContain('已确认该对象无参数')
  })

  it('Package 成员调用把重载身份传给后端并进入限定名', async () => {
    const wrapper = await openDialog({ packageName: 'EMP_PKG', subprogramId: 3, overload: '2' })

    expect(apiMocks.getRoutineParameters).toHaveBeenCalledWith(
      7, 'ADD_EMP', 'ORCL', 'HR', 'EMP_PKG', 3, '2', 'procedure', undefined,
    )
    const sql = (wrapper.get('[data-testid="routine-sql"]').element as HTMLTextAreaElement).value
    expect(sql).toContain('"HR"."EMP_PKG"."ADD_EMP"')
  })
})
