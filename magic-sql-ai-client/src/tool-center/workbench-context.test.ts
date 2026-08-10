import { describe, expect, it } from 'vitest'
import { TOOL_CATALOG } from './catalog'
import {
  inferredWorkbenchToolScopes,
  toolsForWorkbenchNode,
  workbenchToolScopeForNode,
} from './workbench-context'
import type { ToolItem } from './types'

function tool(id: string) {
  const item = TOOL_CATALOG.find(candidate => candidate.id === id)
  if (!item) throw new Error(`Missing tool in catalog: ${id}`)
  return item
}

describe('workbench-context', () => {
  it.each([
    [{ nodeKind: 'conn', dbType: 'MYSQL' }, 'connection'],
    [{ nodeKind: 'database', dbType: 'MYSQL' }, 'database'],
    [{ nodeKind: 'schema', dbType: 'POSTGRESQL' }, 'schema'],
    [{ nodeKind: 'table', dbType: 'MYSQL' }, 'table'],
    [{ nodeKind: 'dbObject', objectKind: 'view', dbType: 'MYSQL' }, 'view'],
    [{ nodeKind: 'dbObject', objectKind: 'function', dbType: 'MYSQL' }, 'function'],
    [{ nodeKind: 'dbObject', objectKind: 'procedure', dbType: 'MYSQL' }, 'procedure'],
    [{ nodeKind: 'dbObject', objectKind: 'trigger', dbType: 'MYSQL' }, 'trigger'],
    [{ nodeKind: 'dbObject', objectKind: 'query', dbType: 'MYSQL' }, 'query'],
  ])('resolves relational tree node %j to %s', (node, scope) => {
    expect(workbenchToolScopeForNode(node)).toBe(scope)
  })

  it('resolves Redis database and key scopes', () => {
    expect(workbenchToolScopeForNode({ nodeKind: 'database', dbType: 'REDIS' })).toBe('redis-database')
    expect(workbenchToolScopeForNode({ nodeKind: 'dbObject', objectKind: 'key', dbType: 'REDIS' })).toBe('redis-key')
    expect(workbenchToolScopeForNode({ nodeKind: 'conn', dbType: 'REDIS' })).toBe('connection')
  })

  it('resolves Kafka cluster, topic, and consumer group scopes', () => {
    expect(workbenchToolScopeForNode({ nodeKind: 'conn', dbType: 'KAFKA' })).toBe('kafka-cluster')
    expect(workbenchToolScopeForNode({ nodeKind: 'dbObject', objectKind: 'kafkaTopic', dbType: 'KAFKA' })).toBe('kafka-topic')
    expect(workbenchToolScopeForNode({ nodeKind: 'dbObject', objectKind: 'kafkaConsumerGroup', dbType: 'KAFKA' })).toBe('kafka-consumer-group')
  })

  it('shows table-only data generator on table nodes', () => {
    expect(toolsForWorkbenchNode({ nodeKind: 'table' }, [tool('data-generator')])).toHaveLength(1)
    expect(toolsForWorkbenchNode({ nodeKind: 'schema' }, [tool('data-generator')])).toHaveLength(0)
  })

  it('shows server monitor only on connection nodes', () => {
    expect(toolsForWorkbenchNode({ nodeKind: 'conn' }, [tool('server-monitor')])).toHaveLength(1)
    expect(toolsForWorkbenchNode({ nodeKind: 'database' }, [tool('server-monitor')])).toHaveLength(0)
  })

  it.each(['function', 'procedure', 'trigger', 'query'] as const)(
    'makes SQL snippets available for %s nodes',
    objectKind => {
      expect(toolsForWorkbenchNode(
        { nodeKind: 'dbObject', objectKind },
        [tool('sql-snippets')],
      )).toHaveLength(1)
    },
  )

  it('does not expose development tools in context menus', () => {
    expect(toolsForWorkbenchNode({ nodeKind: 'conn' }, [{
      id: 'dev-tool',
      name: 'Dev tool',
      description: '',
      iconName: 'tools',
      category: 'ops',
      status: 'dev',
      launchType: 'embedded',
      contextScopes: ['connection'],
    }])).toHaveLength(0)
  })

  it('infers plugin scopes from embedded, dialog, and route targets', () => {
    expect(inferredWorkbenchToolScopes({ embeddedKey: 'sqlSnippets' })).toContain('function')
    expect(inferredWorkbenchToolScopes({ embeddedKey: 'execPlan' })).toContain('query')
    expect(inferredWorkbenchToolScopes({ dialogKey: 'dataMigration' })).toContain('table')
    expect(inferredWorkbenchToolScopes({ route: '/schema-compare' })).toContain('schema')
  })

  it('prefers explicit plugin scopes over inferred targets', () => {
    const pluginTool: ToolItem = {
      id: 'plugin-custom',
      name: 'Custom plugin',
      description: '',
      iconName: 'tools',
      category: 'aibi',
      status: 'live',
      launchType: 'embedded',
      embeddedKey: 'sqlSnippets',
      contextScopes: ['redis-key'],
    }

    expect(toolsForWorkbenchNode(
      { nodeKind: 'dbObject', objectKind: 'key', dbType: 'REDIS' },
      [pluginTool],
    )).toHaveLength(1)
    expect(toolsForWorkbenchNode(
      { nodeKind: 'dbObject', objectKind: 'function', dbType: 'MYSQL' },
      [pluginTool],
    )).toHaveLength(0)
  })
})
