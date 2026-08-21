import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import { describe, expect, it } from 'vitest'
import SavedQueriesPanel from '../../components/workbench/SavedQueriesPanel.vue'
import type { LocalSqlRoot } from '../../utils/localSqlFiles'
import type { SavedQuery } from '../../utils/workbenchHelpers'

const Passthrough = defineComponent({
  setup(_, { slots }) {
    return () => h('span', slots.default?.())
  },
})

const InputStub = defineComponent({
  name: 'ElInput',
  props: { modelValue: { type: String, default: '' }, placeholder: String },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => h('input', {
      class: 'search-input-stub',
      value: props.modelValue,
      placeholder: props.placeholder,
      onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLInputElement).value),
    })
  },
})

const DropdownStub = defineComponent({
  name: 'ElDropdown',
  emits: ['command'],
  setup(_, { slots }) {
    return () => h('div', { class: 'dropdown-stub' }, [slots.default?.(), slots.dropdown?.()])
  },
})

const queries: SavedQuery[] = [
  {
    id: 1,
    name: 'Older report',
    sql: 'select * from audit_log',
    connectionId: 1,
    database: 'analytics',
    schemaName: 'public',
    updatedAt: 100,
  },
  {
    id: 2,
    name: 'Latest sales',
    sql: 'select * from orders',
    connectionId: 2,
    database: 'warehouse',
    schemaName: 'finance',
    updatedAt: 300,
  },
]

const localRoots: LocalSqlRoot[] = [{
  rootPath: 'C:/team/sql',
  name: 'team-sql',
  entries: [
    {
      name: 'reports',
      relativePath: 'reports',
      kind: 'directory',
      children: [
        { name: 'daily.sql', relativePath: 'reports/daily.sql', kind: 'file', size: 1536, mtimeMs: 10 },
      ],
    },
    { name: 'setup.sql', relativePath: 'setup.sql', kind: 'file', size: 25, mtimeMs: 20 },
  ],
}]

function mountPanel() {
  return mount(SavedQueriesPanel, {
    props: {
      visible: true,
      width: 420,
      queries,
      localRoots,
      connections: [
        { id: 1, name: 'Primary MySQL' },
        { id: 2, name: 'Sales PostgreSQL' },
      ],
    },
    global: {
      stubs: {
        DIcon: true,
        ElIcon: Passthrough,
        ElInput: InputStub,
        ElDropdown: DropdownStub,
        ElDropdownMenu: Passthrough,
        ElDropdownItem: Passthrough,
      },
    },
  })
}

function savedRowNames(wrapper: ReturnType<typeof mountPanel>) {
  return wrapper.findAll('.saved-query-row .saved-query-name').map(item => item.text())
}

function localFileNames(wrapper: ReturnType<typeof mountPanel>) {
  return wrapper.findAll('.local-file-row:not(.is-directory) .saved-query-name').map(item => item.text())
}

describe('SavedQueriesPanel', () => {
  it('maps width prop to the panel style and reacts to updates', async () => {
    const wrapper = mountPanel()

    expect(wrapper.get('.saved-queries-panel').attributes('style')).toContain('width: 420px')
    await wrapper.setProps({ width: 512 })
    expect(wrapper.get('.saved-queries-panel').attributes('style')).toContain('width: 512px')
  })

  it('renders saved SQL and each local root as separate groups', () => {
    const wrapper = mountPanel()

    expect(wrapper.get('[data-testid="saved-query-group"]').text()).toContain('已保存 SQL')
    expect(wrapper.get('.local-sql-root').text()).toContain('team-sql')
    expect(wrapper.get('.local-root-path').text()).toBe('C:/team/sql')
    expect(savedRowNames(wrapper)).toEqual(['Latest sales', 'Older report'])
    expect(wrapper.findAll('.saved-query-row .saved-query-context').map(item => item.text())).toEqual([
      'Sales PostgreSQL / warehouse / finance',
      'Primary MySQL / analytics / public',
    ])
    expect(localFileNames(wrapper)).toEqual(['daily.sql', 'setup.sql'])
  })

  it.each([
    ['name', 'older'],
    ['sql', 'audit_log'],
    ['connectionName', 'primary mysql'],
    ['database', 'analytics'],
    ['schema', 'public'],
  ])('searches saved SQL by %s', async (_field, search) => {
    const wrapper = mountPanel()

    await wrapper.find('.search-input-stub').setValue(search)
    await nextTick()

    expect(savedRowNames(wrapper)).toEqual(['Older report'])
    expect(localFileNames(wrapper)).toEqual([])
  })

  it.each([
    ['fileName', 'daily.sql'],
    ['relativePath', 'reports/daily'],
  ])('searches local files by %s and retains matching parent directories', async (_field, search) => {
    const wrapper = mountPanel()

    await wrapper.find('.search-input-stub').setValue(search)
    await nextTick()

    expect(savedRowNames(wrapper)).toEqual([])
    expect(wrapper.find('.local-file-row.is-directory').text()).toContain('reports')
    expect(localFileNames(wrapper)).toEqual(['daily.sql'])
  })

  it('shows formatted size only on local files', () => {
    const wrapper = mountPanel()

    expect(wrapper.findAll('.local-file-size').map(item => item.text())).toEqual(['1.5 KB', '25 B'])
    expect(wrapper.findAll('.saved-query-row .local-file-size')).toHaveLength(0)
  })

  it('emits semantic saved-query and title-bar events', async () => {
    const wrapper = mountPanel()
    const firstRow = wrapper.findAll('.saved-query-row')[0]

    await firstRow.trigger('click')
    await firstRow.trigger('keydown', { key: 'Enter' })
    await firstRow.findAll('.saved-query-more')[0].trigger('click')
    await firstRow.findAll('.saved-query-more')[1].trigger('click')
    expect(wrapper.emitted('preview-saved-query')).toEqual([[queries[1]]])
    expect(wrapper.emitted('open-saved-query')).toEqual([[queries[1]], [queries[1]], [queries[1]]])

    const dropdown = wrapper.findAllComponents({ name: 'ElDropdown' })[0]
    dropdown.vm.$emit('command', 'rename')
    dropdown.vm.$emit('command', 'delete')
    await nextTick()
    expect(wrapper.emitted('rename-saved-query')).toEqual([[queries[1]]])
    expect(wrapper.emitted('delete-saved-query')).toEqual([[queries[1]]])

    await wrapper.get('[data-testid="local-root-add"]').trigger('click')
    await wrapper.get('[data-testid="saved-query-refresh"]').trigger('click')
    await wrapper.get('[data-testid="saved-query-new"]').trigger('click')
    expect(wrapper.emitted('add-local-root')).toEqual([[]])
    expect(wrapper.emitted('refresh-all')).toEqual([[]])
    expect(wrapper.emitted('new-query')).toEqual([[]])
  })

  it('opens local files on row click and keeps preview as an explicit action', async () => {
    const wrapper = mountPanel()
    const dailyRow = wrapper.findAll('.local-file-row').find(row => row.text().includes('daily.sql'))!

    await dailyRow.get('.local-file-main').trigger('click')
    await dailyRow.findAll('.saved-query-more')[0].trigger('click')
    await dailyRow.findAll('.saved-query-more')[1].trigger('click')
    expect(wrapper.emitted('preview-local-file')).toEqual([[localRoots[0], localRoots[0].entries[0].children![0]]])
    expect(wrapper.emitted('open-local-file')).toEqual([
      [localRoots[0], localRoots[0].entries[0].children![0]],
      [localRoots[0], localRoots[0].entries[0].children![0]],
    ])

    const rootActions = wrapper.get('.local-root-actions').findAll('.saved-query-more')
    await rootActions[0].trigger('click')
    await rootActions[1].trigger('click')
    expect(wrapper.emitted('refresh-local-root')).toEqual([[localRoots[0]]])
    expect(wrapper.emitted('remove-local-root')).toEqual([[localRoots[0]]])
  })

  it('collapses saved, root, and nested directory groups', async () => {
    const wrapper = mountPanel()

    await wrapper.get('[data-testid="saved-query-group"] .sql-file-group-header').trigger('click')
    expect(wrapper.get('[data-testid="saved-query-group"] .sql-file-group-content').attributes('style')).toContain('display: none')

    await wrapper.get('.local-directory-main').trigger('click')
    expect(localFileNames(wrapper)).toEqual(['setup.sql'])

    await wrapper.get('.local-root-toggle').trigger('click')
    expect(wrapper.get('.local-file-tree').attributes('style')).toContain('display: none')
  })

  it('emits close/resize and renders empty or filtered-empty states', async () => {
    const wrapper = mountPanel()
    await wrapper.get('[data-testid="saved-query-close"]').trigger('click')
    await wrapper.get('.saved-queries-resizer').trigger('mousedown')
    expect(wrapper.emitted('close')).toEqual([[]])
    expect(wrapper.emitted('resize')).toHaveLength(1)

    await wrapper.find('.search-input-stub').setValue('missing query')
    expect(wrapper.get('.saved-queries-empty').text()).toContain('未找到匹配的 SQL 文件')

    await wrapper.setProps({ queries: [], localRoots: [] })
    await wrapper.find('.search-input-stub').setValue('')
    expect(wrapper.get('.saved-queries-empty').text()).toContain('暂无 SQL 文件')
  })
})
