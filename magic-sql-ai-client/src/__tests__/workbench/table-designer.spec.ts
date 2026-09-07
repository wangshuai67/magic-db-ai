import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import TableDesigner from '../../components/workbench/TableDesigner.vue'

const mocks = vi.hoisted(() => ({
  executeSqlMock: vi.fn(),
  getTablesMock: vi.fn(),
  getTableDetailMock: vi.fn(),
  getSequencesMock: vi.fn(),
  explainSqlMock: vi.fn(),
  confirmMock: vi.fn(),
  messageSuccessMock: vi.fn(),
  messageWarningMock: vi.fn(),
  messageErrorMock: vi.fn(),
  clipboardWriteMock: vi.fn()
}))

vi.mock('../../api/sql', () => ({
  executeSql: mocks.executeSqlMock
}))

vi.mock('../../api/metadata', () => ({
  getTables: mocks.getTablesMock,
  getTableDetail: mocks.getTableDetailMock,
  getSequences: mocks.getSequencesMock
}))

vi.mock('../../api/ai', () => ({
  explainSql: mocks.explainSqlMock
}))

vi.mock('element-plus', () => ({
  ElMessage: {
    success: mocks.messageSuccessMock,
    warning: mocks.messageWarningMock,
    error: mocks.messageErrorMock
  },
  ElMessageBox: {
    confirm: mocks.confirmMock
  }
}))

const Passthrough = defineComponent({
  name: 'Passthrough',
  setup(_, { slots }) {
    return () => h('div', slots.default?.())
  }
})

const ButtonStub = defineComponent({
  name: 'ElButton',
  props: ['disabled', 'loading', 'type', 'size', 'text', 'circle', 'icon'],
  emits: ['click'],
  setup(props, { slots, emit }) {
    return () => h('button', {
      class: ['el-button-stub', props.type ? `is-${props.type}` : ''],
      disabled: Boolean(props.disabled || props.loading),
      onClick: (event: MouseEvent) => emit('click', event)
    }, slots.default?.())
  }
})

const InputStub = defineComponent({
  name: 'ElInput',
  props: ['modelValue', 'disabled', 'placeholder'],
  emits: ['update:modelValue', 'change'],
  setup(props, { emit }) {
    return () => h('input', {
      class: 'el-input-stub',
      disabled: Boolean(props.disabled),
      placeholder: props.placeholder,
      value: props.modelValue ?? '',
      onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value),
      onChange: (event: Event) => emit('change', (event.target as HTMLInputElement).value)
    })
  }
})

const CheckboxStub = defineComponent({
  name: 'ElCheckbox',
  props: ['modelValue', 'disabled'],
  emits: ['update:modelValue', 'change'],
  setup(props, { emit }) {
    return () => h('input', {
      class: 'el-checkbox-stub',
      type: 'checkbox',
      disabled: Boolean(props.disabled),
      checked: Boolean(props.modelValue),
      onChange: (event: Event) => {
        const checked = (event.target as HTMLInputElement).checked
        emit('update:modelValue', checked)
        emit('change', checked)
      }
    })
  }
})

const TableStub = defineComponent({
  name: 'ElTable',
  props: ['data'],
  setup(props) {
    return () => h('div', { class: 'el-table-stub' }, (props.data || []).map((row: any) =>
      h('div', { class: 'el-table__row', 'data-row-id': row.id }, row.columnName || row.indexName || row.constraintName || row.triggerName || '')
    ))
  }
})

function mountDesigner(props: Record<string, unknown> = {}) {
  return mount(TableDesigner, {
    props: {
      mode: 'create',
      connectionId: 7,
      database: 'demo',
      schemaName: undefined,
      dbType: 'MYSQL',
      existingTable: null,
      ...props
    },
    global: {
      stubs: {
        DIcon: true,
        AiResultDialog: true,
        ElButton: ButtonStub,
        ElInput: InputStub,
        ElInputNumber: InputStub,
        ElCheckbox: CheckboxStub,
        ElTable: TableStub,
        ElTableColumn: true,
        ElForm: Passthrough,
        ElFormItem: Passthrough,
        ElCollapse: Passthrough,
        ElCollapseItem: Passthrough,
        ElTabs: Passthrough,
        ElTabPane: Passthrough,
        ElSelect: Passthrough,
        ElOption: true,
        ElTag: Passthrough,
        ElEmpty: true,
        Plus: true,
        Minus: true
      }
    },
    attachTo: document.body
  })
}

async function flushMounted() {
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

function getVm(wrapper: ReturnType<typeof mountDesigner>) {
  return wrapper.vm as any
}

describe('TableDesigner create/alter automation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getTablesMock.mockResolvedValue(['users'])
    mocks.getTableDetailMock.mockResolvedValue({ columns: [{ columnName: 'id' }] })
    mocks.getSequencesMock.mockResolvedValue([])
    mocks.executeSqlMock.mockResolvedValue({ success: true, message: 'ok' })
    mocks.confirmMock.mockResolvedValue('confirm')
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: mocks.clipboardWriteMock }
    })
  })

  it('keeps CREATE disabled and warns instead of silently returning when table name is empty', async () => {
    const wrapper = mountDesigner()
    await flushMounted()
    const vm = getVm(wrapper)

    expect(vm.ddlPreview).toBe('-- 请输入表名')
    expect(vm.canExecuteDdl).toBe(false)
    const createBtn = wrapper.findAll('button').find(b => b.text().includes('执行 CREATE'))
    expect(createBtn?.attributes('disabled')).toBeDefined()

    await vm.executeDdl()

    expect(mocks.messageWarningMock).toHaveBeenCalledWith('请输入表名')
    expect(mocks.confirmMock).not.toHaveBeenCalled()
    expect(mocks.executeSqlMock).not.toHaveBeenCalled()
  })

  it('executes CREATE TABLE with connection, database, generated primary key, and close events', async () => {
    const wrapper = mountDesigner()
    await flushMounted()
    const vm = getVm(wrapper)

    vm.tableName = 'unit_users'
    await nextTick()

    expect(vm.ddlPreviewMode).toBe('full')
    expect(vm.displayedDdlPreview).toBe(vm.ddlPreview)
    expect(vm.canCopyDdl).toBe(true)
    expect(vm.canExecuteDdl).toBe(true)
    expect(vm.ddlPreview).toContain('CREATE TABLE `unit_users`')
    expect(vm.ddlPreview).toContain('PRIMARY KEY (`id`)')

    await vm.executeDdl()

    expect(mocks.confirmMock).toHaveBeenCalledOnce()
    expect(mocks.executeSqlMock).toHaveBeenCalledWith(expect.objectContaining({
      dataSourceId: 7,
      databaseName: 'demo',
      schemaName: undefined,
      sql: expect.stringContaining('CREATE TABLE `unit_users`')
    }))
    expect(mocks.messageSuccessMock).toHaveBeenCalledWith('CREATE 执行成功')
    expect(wrapper.emitted('executed')).toHaveLength(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('covers add, remove, move, blank column, and duplicate column validation', async () => {
    const wrapper = mountDesigner()
    await flushMounted()
    const vm = getVm(wrapper)

    vm.tableName = 'unit_columns'
    vm.addColumn()
    await nextTick()

    expect(vm.columns).toHaveLength(2)
    expect(vm.ddlValidationMessage).toBe('请填写所有列名')
    expect(vm.canExecuteDdl).toBe(false)

    vm.columns[1].columnName = 'id'
    await nextTick()
    expect(vm.ddlValidationMessage).toBe('列名不能重复')

    vm.columns[1].columnName = 'name'
    vm.columns[1].dataType = 'VARCHAR'
    vm.columns[1].columnSize = 80
    await nextTick()
    expect(vm.canExecuteDdl).toBe(true)
    expect(vm.ddlPreview).toContain('`name` VARCHAR(80)')

    vm.selectedColId = vm.columns[1].id
    vm.moveColumnUp()
    expect(vm.columns[0].columnName).toBe('name')
    vm.moveColumnDown()
    expect(vm.columns[1].columnName).toBe('name')
    vm.removeColumn()
    expect(vm.columns.map((c: any) => c.columnName)).toEqual(['id'])
  })

  it('removes checked columns in one batch and falls back to current row selection', async () => {
    const wrapper = mountDesigner()
    await flushMounted()
    const vm = getVm(wrapper)

    vm.tableName = 'unit_batch_columns'
    vm.addColumn()
    vm.addColumn()
    vm.addColumn()
    vm.columns[1].columnName = 'keep_name'
    vm.columns[2].columnName = 'drop_a'
    vm.columns[3].columnName = 'drop_b'
    await nextTick()

    vm.selectedColId = vm.columns[1].id
    vm.selectedColIds = [vm.columns[2].id, vm.columns[3].id]
    vm.removeColumn()

    expect(vm.columns.map((c: any) => c.columnName)).toEqual(['id', 'keep_name'])
    expect(vm.selectedColId).toBeNull()
    expect(vm.selectedColIds).toEqual([])

    vm.selectedColId = vm.columns[1].id
    vm.removeColumn()
    expect(vm.columns.map((c: any) => c.columnName)).toEqual(['id'])
  })

  it.each([
    ['索引', 'indices', 'selectedIdxId', 'selectedIdxIds', 'addIndex', 'removeIndex'],
    ['外键', 'foreignKeys', 'selectedFkId', 'selectedFkIds', 'addFk', 'removeFk'],
    ['CHECK 约束', 'checkConstraints', 'selectedChkId', 'selectedChkIds', 'addCheck', 'removeCheck'],
  ])('removes checked %s rows in one batch and falls back to the current row', async (
    _label,
    collectionKey,
    selectedIdKey,
    selectedIdsKey,
    addMethod,
    removeMethod,
  ) => {
    const wrapper = mountDesigner()
    await flushMounted()
    const vm = getVm(wrapper)

    vm[addMethod]()
    vm[addMethod]()
    vm[addMethod]()
    const collection = vm[collectionKey]
    const keepId = collection[0].id

    vm[selectedIdKey] = keepId
    vm[selectedIdsKey] = [collection[1].id, collection[2].id]
    vm[removeMethod]()

    expect(vm[collectionKey]).toHaveLength(1)
    expect(vm[collectionKey][0].id).toBe(keepId)
    expect(vm[selectedIdKey]).toBeNull()
    expect(vm[selectedIdsKey]).toEqual([])

    vm[selectedIdKey] = vm[collectionKey][0].id
    vm[removeMethod]()
    expect(vm[collectionKey]).toHaveLength(0)
  })

  it.each([
    ['MYSQL', '`unit_all_types`', '`payload` VARCHAR(80)'],
    ['MARIADB', '`unit_all_types`', '`payload` VARCHAR(80)'],
    ['POSTGRESQL', '"unit_all_types"', '"payload" VARCHAR(80)'],
    ['OPENGAUSS', '"unit_all_types"', '"payload" VARCHAR(80)'],
    ['SQLSERVER', '[unit_all_types]', '[payload] VARCHAR(80)'],
    ['ORACLE', '"UNIT_ALL_TYPES"', '"PAYLOAD" VARCHAR2(80)'],
    ['TIDB', '`unit_all_types`', '`payload` VARCHAR(80)'],
    ['CLICKHOUSE', '`unit_all_types`', '`payload` String'],
    ['SQLITE', '"unit_all_types"', '"payload" TEXT'],
  ])('generates DDL after batch-selection changes for %s', async (dbType, quotedTable, quotedColumn) => {
    const wrapper = mountDesigner({ dbType })
    await flushMounted()
    const vm = getVm(wrapper)

    const isSQLite = dbType === 'SQLITE'
    vm.tableName = 'unit_all_types'
    vm.columns[0].dataType = isSQLite ? 'INTEGER' : dbType === 'ORACLE' ? 'NUMBER' : dbType === 'CLICKHOUSE' ? 'Int64' : 'BIGINT'
    vm.columns[0].autoIncrement = dbType === 'MYSQL' || dbType === 'MARIADB' || dbType === 'TIDB' || isSQLite
    vm.addColumn()
    vm.addColumn()
    vm.columns[1].columnName = 'payload'
    vm.columns[1].dataType = isSQLite ? 'TEXT' : dbType === 'CLICKHOUSE' ? 'String' : dbType === 'ORACLE' ? 'VARCHAR2' : 'VARCHAR'
    vm.columns[1].columnSize = isSQLite || dbType === 'CLICKHOUSE' ? null : 80
    vm.columns[2].columnName = 'drop_later'
    await nextTick()

    vm.selectedColIds = [vm.columns[2].id]
    vm.removeColumn()
    await nextTick()

    expect(vm.ddlPreview).toContain(`CREATE TABLE ${quotedTable}`)
    expect(vm.ddlPreview).toContain(quotedColumn)
    if (isSQLite) {
      expect(vm.ddlPreview).toContain('"id" INTEGER PRIMARY KEY AUTOINCREMENT')
    }
    expect(vm.ddlPreview).not.toContain('drop_later')
  })

  it('validates and generates index, foreign key, CHECK, and copy DDL paths', async () => {
    const wrapper = mountDesigner()
    await flushMounted()
    const vm = getVm(wrapper)

    vm.tableName = 'unit_orders'
    vm.addColumn()
    vm.columns[1].columnName = 'user_id'
    vm.columns[1].dataType = 'BIGINT'
    vm.columns[1].columnSize = null

    vm.addIndex()
    await nextTick()
    expect(vm.ddlValidationMessage).toBe('请完善索引名称和索引列')
    vm.indices[0].indexName = 'idx_unit_orders_user'
    vm.indices[0].columnNames = ['user_id']

    vm.addFk()
    await nextTick()
    expect(vm.ddlValidationMessage).toBe('请完善外键列和引用表/列')
    vm.foreignKeys[0].constraintName = 'fk_unit_orders_user'
    vm.foreignKeys[0].columnName = 'user_id'
    vm.foreignKeys[0].referencedTableName = 'users'
    vm.foreignKeys[0].referencedColumnName = 'id'

    vm.addCheck()
    await nextTick()
    expect(vm.ddlValidationMessage).toBe('请填写 CHECK 检查表达式')
    vm.checkConstraints[0].constraintName = 'chk_unit_orders_user'
    vm.checkConstraints[0].checkClause = 'user_id > 0'
    await nextTick()

    expect(vm.canExecuteDdl).toBe(true)
    expect(vm.ddlPreview).toContain('CREATE INDEX `idx_unit_orders_user` ON `unit_orders` (`user_id`)')
    expect(vm.ddlPreview).toContain('FOREIGN KEY (`user_id`) REFERENCES `users`(`id`)')
    expect(vm.ddlPreview).toContain('CHECK (user_id > 0)')

    await vm.copyDdl()
    expect(mocks.clipboardWriteMock).toHaveBeenCalledWith(expect.stringContaining('CREATE TABLE `unit_orders`'))
    expect(mocks.messageSuccessMock).toHaveBeenCalledWith('DDL 已复制到剪贴板')
  })

  it('keeps alter mode disabled with no changes and saves ALTER without closing the designer', async () => {
    const wrapper = mountDesigner({
      mode: 'alter',
      existingTable: {
        tableName: 'unit_existing',
        tableComment: '',
        columns: [{
          columnName: 'id',
          dataType: 'BIGINT',
          columnSize: 20,
          decimalDigits: null,
          nullable: false,
          defaultValue: '',
          columnComment: '',
          primaryKey: true,
          autoIncrement: true
        }],
        indices: []
      }
    })
    await flushMounted()
    const vm = getVm(wrapper)

    expect(vm.ddlPreviewMode).toBe('changes')
    expect(vm.ddlPreview).toBe('-- 没有变更')
    expect(vm.displayedDdlPreview).toBe('-- 没有变更')
    expect(vm.canCopyDdl).toBe(false)
    expect(vm.canExecuteDdl).toBe(false)

    vm.ddlPreviewMode = 'full'
    await nextTick()

    expect(vm.fullDdlPreview).toContain('CREATE TABLE `unit_existing`')
    expect(vm.displayedDdlPreview).toBe(vm.fullDdlPreview)
    expect(vm.canCopyDdl).toBe(true)
    expect(vm.canExecuteDdl).toBe(false)

    await vm.copyDdl()
    expect(mocks.clipboardWriteMock).toHaveBeenCalledWith(expect.stringContaining('CREATE TABLE `unit_existing`'))

    vm.tableComment = 'existing table'
    await nextTick()
    expect(vm.canExecuteDdl).toBe(true)
    expect(vm.ddlPreview).toContain("ALTER TABLE `unit_existing` COMMENT='existing table';")
    expect(vm.displayedDdlPreview).toContain('CREATE TABLE `unit_existing`')

    await vm.executeDdl()

    expect(mocks.executeSqlMock).toHaveBeenCalledWith(expect.objectContaining({
      sql: "ALTER TABLE `unit_existing` COMMENT='existing table';"
    }))
    expect(mocks.executeSqlMock.mock.calls[0][0].sql).not.toContain('CREATE TABLE')
    expect(mocks.messageSuccessMock).toHaveBeenCalledWith('保存成功')
    expect(wrapper.emitted('executed')).toHaveLength(1)
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('loads only PostgreSQL sequences referenced by this table column defaults', async () => {
    mocks.getSequencesMock.mockResolvedValue([
      {
        sequencename: 'child_id_seq',
        start_value: 100,
        increment_by: 5,
        min_value: 100,
        max_value: 9999,
        cycle: false
      },
      {
        sequencename: 'other_table_seq',
        start_value: 1,
        increment_by: 1,
        min_value: 1,
        max_value: 9999,
        cycle: false
      }
    ])
    const wrapper = mountDesigner({
      mode: 'alter',
      dbType: 'POSTGRESQL',
      database: 'postgres',
      schemaName: 'audit_schema',
      existingTable: {
        tableName: 'child_record',
        tableComment: '',
        columns: [{
          columnName: 'id',
          dataType: 'BIGINT',
          columnSize: null,
          decimalDigits: null,
          nullable: false,
          defaultValue: 'nextval(\'"audit_schema"."child_id_seq"\'::regclass)',
          columnComment: '',
          primaryKey: true,
          autoIncrement: false
        }],
        indices: []
      }
    })
    await flushMounted()
    const vm = getVm(wrapper)

    await vi.waitFor(() => expect(vm.sequences).toEqual([{
      sequenceName: 'child_id_seq',
      startValue: 100,
      increment: 5,
      minValue: 100,
      maxValue: 9999,
      cycle: false,
      cacheSize: null
    }]))
    expect(mocks.getSequencesMock).toHaveBeenCalledWith(7, 'audit_schema')
  })

  it('drops a PostgreSQL trigger from the target schema with quoted special identifiers', async () => {
    const trigger = {
      triggerName: 'same "Trigger"',
      timing: 'BEFORE',
      event: 'INSERT',
      body: 'EXECUTE FUNCTION noop()',
      status: 'ENABLED'
    }
    const wrapper = mountDesigner({
      mode: 'alter',
      dbType: 'POSTGRESQL',
      database: 'analytics',
      schemaName: 'target "Schema"',
      existingTable: {
        tableName: 'same "Table"',
        tableComment: '',
        columns: [{
          columnName: 'id', dataType: 'BIGINT', columnSize: null, decimalDigits: null,
          nullable: false, defaultValue: null, columnComment: '', primaryKey: true, autoIncrement: false
        }],
        indices: [],
        triggers: [trigger]
      }
    })
    await flushMounted()
    const vm = getVm(wrapper)

    await vm.dropTrigger(trigger)

    const expectedSql = 'DROP TRIGGER "same ""Trigger""" ON "target ""Schema"""."same ""Table""";'
    expect(mocks.confirmMock).toHaveBeenCalledWith(
      `确认执行以下删除语句？\n\n${expectedSql}`,
      '删除触发器',
      { type: 'warning' }
    )
    expect(mocks.executeSqlMock).toHaveBeenCalledWith({
      dataSourceId: 7,
      databaseName: 'analytics',
      schemaName: 'target "Schema"',
      sql: expectedSql
    })
    expect(mocks.executeSqlMock.mock.calls[0][0].sql).not.toContain('"source schema".')
    expect(mocks.executeSqlMock.mock.calls[0][0].sql).not.toContain('"public".')
    expect(vm.triggers).toEqual([])
    expect(wrapper.emitted('executed')).toHaveLength(1)
  })

  it('uses SQLite-compatible DDL for create and alter (add/drop/rename/modify rebuild)', async () => {
    const wrapper = mountDesigner({
      dbType: 'SQLITE',
      mode: 'create',
    })
    await flushMounted()
    const vm = getVm(wrapper)

    vm.tableName = 'unit_sqlite'
    await nextTick()

    expect(vm.ddlPreview).toContain('CREATE TABLE "unit_sqlite"')
    expect(vm.ddlPreview).toContain('"id" INTEGER PRIMARY KEY AUTOINCREMENT')
    expect(vm.ddlPreview).not.toContain('PRIMARY KEY ("id")')

    const baseExistingTable = {
      tableName: 'unit_sqlite',
      tableComment: '',
      columns: [
        { columnName: 'id', dataType: 'INTEGER', columnSize: null, decimalDigits: null, nullable: false, defaultValue: null, columnComment: '', primaryKey: true, autoIncrement: true },
        { columnName: 'name', dataType: 'TEXT', columnSize: null, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false },
      ],
      indices: [],
    }

    // Add column uses native ADD COLUMN
    const addWrapper = mountDesigner({ dbType: 'SQLITE', mode: 'alter', existingTable: baseExistingTable })
    await flushMounted()
    const addVm = getVm(addWrapper)
    addVm.addColumn()
    addVm.columns[2].columnName = 'age'
    addVm.columns[2].dataType = 'INTEGER'
    await nextTick()
    expect(addVm.ddlPreview).toContain('ALTER TABLE "unit_sqlite" ADD COLUMN "age" INTEGER;')

    // Drop column uses native DROP COLUMN
    const dropWrapper = mountDesigner({ dbType: 'SQLITE', mode: 'alter', existingTable: baseExistingTable })
    await flushMounted()
    const dropVm = getVm(dropWrapper)
    dropVm.columns[1]._status = 'deleted'
    await nextTick()
    expect(dropVm.ddlPreview).toContain('ALTER TABLE "unit_sqlite" DROP COLUMN "name";')

    // Rename existing column uses native RENAME COLUMN
    const renameWrapper = mountDesigner({ dbType: 'SQLITE', mode: 'alter', existingTable: baseExistingTable })
    await flushMounted()
    const renameVm = getVm(renameWrapper)
    renameVm.columns[1]._status = 'modified'
    renameVm.columns[1]._origColumnName = 'name'
    renameVm.columns[1].columnName = 'full_name'
    await nextTick()
    expect(renameVm.ddlPreview).toContain('ALTER TABLE "unit_sqlite" RENAME COLUMN "name" TO "full_name";')

    // Modifying type/nullable/default triggers table rebuild
    const modifyWrapper = mountDesigner({ dbType: 'SQLITE', mode: 'alter', existingTable: baseExistingTable })
    await flushMounted()
    const modifyVm = getVm(modifyWrapper)
    modifyVm.columns[1]._status = 'modified'
    modifyVm.columns[1].dataType = 'REAL'
    await nextTick()
    expect(modifyVm.ddlPreview).toContain('CREATE TABLE "unit_sqlite_new_')
    expect(modifyVm.ddlPreview).toContain('INSERT INTO "unit_sqlite_new_')
    expect(modifyVm.ddlPreview).toContain('DROP TABLE "unit_sqlite";')
    expect(modifyVm.ddlPreview).toContain('ALTER TABLE "unit_sqlite_new_')
  })
})
