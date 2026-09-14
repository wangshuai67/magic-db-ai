import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  isTreeLeaf,
  filterTreeNode,
  treeIcon,
  treeIconfontClass,
  treeIconClass,
  quoteIdentifier,
  qualifyObjectName,
  type NavNode
} from './useWorkbenchTree'
import { Coin, Connection, Document, Folder, Grid, Key, List, SetUp, Tickets, View, WarningFilled } from '@element-plus/icons-vue'

describe('useWorkbenchTree - 节点工具函数', () => {
  it('isTreeLeaf - 判断叶子节点', () => {
    expect(isTreeLeaf({ nodeKind: 'meta' } as NavNode)).toBe(true)
    expect(isTreeLeaf({ nodeKind: 'meta', metaKey: 'partitions' } as NavNode)).toBe(false)
    expect(isTreeLeaf({ nodeKind: 'dbObject' } as NavNode)).toBe(true)
    expect(isTreeLeaf({ nodeKind: 'loadMore' } as NavNode)).toBe(true)
    expect(isTreeLeaf({ nodeKind: 'table', isLeaf: true } as NavNode)).toBe(true)
    expect(isTreeLeaf({ nodeKind: 'conn' } as NavNode)).toBe(false)
    expect(isTreeLeaf({ nodeKind: 'folder', folderKind: 'tables' } as NavNode)).toBe(false)
  })

  it('filterTreeNode - 表文件夹可搜索未加载批次', () => {
    const folder: NavNode = { id: 'tables', name: '表 (500)', nodeKind: 'folder', folderKind: 'tables', connId: 1,
      allTables: ['first_table', 'target_after_200'] }
    expect(filterTreeNode('target_after_200', folder)).toBe(true)
    expect(filterTreeNode('missing', folder)).toBe(false)
  })
  it('filterTreeNode - 搜索过滤', () => {
    const node: NavNode = { id: '1', name: 'users_table', nodeKind: 'table', connId: 1 }
    expect(filterTreeNode('users', node)).toBe(true)
    expect(filterTreeNode('USERS', node)).toBe(true)
    expect(filterTreeNode('orders', node)).toBe(false)
    expect(filterTreeNode('', node)).toBe(true)
  })
})

describe('useWorkbenchTree - 节点图标', () => {
  const node = (over: Partial<NavNode>): NavNode =>
    ({ id: 'x', name: 'n', connId: 1, ...over }) as NavNode

  it('treeIcon - 每种 nodeKind 都返回有效的 Element Plus 图标组件', () => {
    const cases: Array<[NavNode['nodeKind'], unknown]> = [
      ['conn', Connection],
      ['database', Coin],
      ['schema', Coin],
      ['folder', Folder],
      ['table', Grid],
      ['meta', List],
      ['dbObject', List],
      ['loadMore', Document],
      ['key', Key],
      ['packageGroup', Folder],
    ]

    for (const [nodeKind, expected] of cases) {
      const icon = treeIcon(node({ nodeKind }))
      expect(icon).toBeTruthy()
      expect(icon).toBe(expected)
    }
  })

  it('treeIcon - dbObject 按 objectKind 保留视觉语义', () => {
    const obj = (objectKind: NavNode['objectKind']) => treeIcon(node({ nodeKind: 'dbObject', objectKind }))
    expect(obj('table')).toBe(Grid)
    expect(obj('view')).toBe(View)
    expect(obj('function')).toBe(SetUp)
    expect(obj('procedure')).toBe(Document)
    expect(obj('package')).toBe(Document)
    expect(obj('package_body')).toBe(Document)
    expect(obj('trigger')).toBe(WarningFilled)
    expect(obj('query')).toBe(Tickets)
    expect(obj('key')).toBe(Key)
    expect(obj('kafkaCluster')).toBe(List)
    expect(obj('kafkaTopic')).toBe(List)
    expect(obj('kafkaConsumerGroup')).toBe(List)
  })

  it('treeIconfontClass - 兼容导出不再返回基础 iconfont 类名', () => {
    for (const candidate of [
      node({ nodeKind: 'database' }),
      node({ nodeKind: 'folder', name: '表 (12)' }),
      node({ nodeKind: 'dbObject', objectKind: 'key' }),
      node({ nodeKind: 'conn' }),
    ]) {
      expect(treeIconfontClass(candidate)).toBeNull()
    }
  })

  it('treeIconClass - 保留节点类别配色语义', () => {
    expect(treeIconClass(node({ nodeKind: 'conn' }))).toBe('is-conn')
    expect(treeIconClass(node({ nodeKind: 'database' }))).toBe('is-db')
    expect(treeIconClass(node({ nodeKind: 'schema' }))).toBe('is-db')
    expect(treeIconClass(node({ nodeKind: 'key' }))).toBe('is-meta')
    expect(treeIconClass(node({ nodeKind: 'loadMore' }))).toBe('is-load-more')
    expect(treeIconClass(node({ nodeKind: 'dbObject', objectKind: 'table' }))).toBe('is-table')
    expect(treeIconClass(node({ nodeKind: 'dbObject', objectKind: 'key' }))).toBe('is-meta')
    expect(treeIconClass(node({ nodeKind: 'dbObject', objectKind: 'procedure' }))).toBe('is-procedure')
    expect(treeIconClass(node({ nodeKind: 'dbObject', objectKind: 'package_body' }))).toBe('is-procedure')
  })
})

describe('useWorkbenchTree - 与 WorkbenchView 的接线', () => {
  const view = readFileSync('src/views/WorkbenchView.vue', 'utf-8')
  const mainEntry = readFileSync('src/main.ts', 'utf-8')

  it('对象树只渲染 treeIcon 组件，不再依赖基础 iconfont', () => {
    for (const name of ['isTreeLeaf', 'filterTreeNode', 'treeIcon', 'treeIconClass']) {
      expect(view).not.toContain(`function ${name}(`)
    }
    expect(view).toMatch(/import\s*\{[^}]*\btreeIcon\b[^}]*\}\s*from\s*'\.\.\/composables\/useWorkbenchTree'/s)
    expect(view).toContain('<component :is="treeIcon(data)" />')
    expect(view).not.toContain('treeIconfontClass')
    expect(view).not.toMatch(/\biconfont icon-/)
    expect(mainEntry).not.toContain("import './assets/font/iconfont.css'")
    expect(mainEntry).toContain("import './assets/font/iconfont-ui.css'")
  })
})

describe('useWorkbenchTree - 标识符引用', () => {
  it('quoteIdentifier - MySQL', () => {
    expect(quoteIdentifier('users', 'MYSQL')).toBe('`users`')
    expect(quoteIdentifier('user`s', 'MYSQL')).toBe('`user``s`')
  })

  it('quoteIdentifier - PostgreSQL', () => {
    expect(quoteIdentifier('users', 'POSTGRESQL')).toBe('"users"')
    expect(quoteIdentifier('user"s', 'POSTGRESQL')).toBe('"user""s"')
  })

  it('quoteIdentifier - SQL Server', () => {
    expect(quoteIdentifier('users', 'SQLSERVER')).toBe('[users]')
    expect(quoteIdentifier('user]s', 'SQLSERVER')).toBe('[user]]s]')
  })

  it('quoteIdentifier - Oracle (大写)', () => {
    expect(quoteIdentifier('users', 'ORACLE')).toBe('"USERS"')
    expect(quoteIdentifier('user"s', 'ORACLE')).toBe('"USER""S"')
  })

  it('qualifyObjectName - MySQL', () => {
    expect(qualifyObjectName('users', 'MYSQL')).toBe('`users`')
  })

  it('qualifyObjectName - PostgreSQL with schema', () => {
    expect(qualifyObjectName('users', 'POSTGRESQL', 'mydb', 'public')).toBe('"public"."users"')
  })

  it('qualifyObjectName - SQL Server with schema', () => {
    expect(qualifyObjectName('users', 'SQLSERVER', 'mydb', 'dbo')).toBe('[dbo].[users]')
  })
})

