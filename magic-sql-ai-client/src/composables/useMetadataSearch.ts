import { ref, watch, onScopeDispose, type Ref } from 'vue'
import type { DbObjectInfo } from '../types/databaseObject'

export type MetadataSearchKind = 'table' | 'view' | 'function' | 'procedure' | 'package' | 'trigger'
export interface MetadataSearchResult {
  name: string
  kind: MetadataSearchKind
  database: string
  schema?: string
  connId: number
}

export interface MetadataSearchSource {
  tables: string[]
  views: string[]
  functions: DbObjectInfo[]
  procedures: DbObjectInfo[]
  packages: DbObjectInfo[]
  triggers: string[]
}

export function searchMetadata(source: MetadataSearchSource, query: string, scope: Omit<MetadataSearchResult, 'name' | 'kind'>, limit = 100): MetadataSearchResult[] {
  const q = query.trim().toLocaleLowerCase()
  if (!q) return []
  const results: MetadataSearchResult[] = []
  const add = (name: string, kind: MetadataSearchKind) => {
    if (results.length < limit && name.toLocaleLowerCase().includes(q)) results.push({ name, kind, ...scope })
  }
  source.tables.forEach(name => add(name, 'table'))
  source.views.forEach(name => add(name, 'view'))
  source.functions.forEach(item => add(item.name, 'function'))
  source.procedures.forEach(item => add(item.name, 'procedure'))
  source.packages.forEach(item => add(item.name, 'package'))
  source.triggers.forEach(name => add(name, 'trigger'))
  return results
}

export function useMetadataSearch(query: Ref<string>, scope: Ref<Omit<MetadataSearchResult, 'name' | 'kind'> | null>, load: (scope: Omit<MetadataSearchResult, 'name' | 'kind'>, token: number) => Promise<MetadataSearchSource>, limit = 100) {
  const loading = ref(false)
  const error = ref<string>()
  const results = ref<MetadataSearchResult[]>([])
  let token = 0
  const run = async () => {
    const value = query.value.trim()
    const currentScope = scope.value
    const runToken = ++token
    results.value = []
    error.value = undefined
    loading.value = false
    if (!value || !currentScope) return
    loading.value = true
    try {
      const source = await load(currentScope, runToken)
      if (runToken !== token || scope.value !== currentScope || query.value.trim() !== value) return
      results.value = searchMetadata(source, value, currentScope, limit)
    } catch (e) {
      if (runToken === token) error.value = e instanceof Error ? e.message : String(e)
    } finally {
      if (runToken === token) loading.value = false
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  watch([query, scope], () => {
    token++
    clearTimeout(timer)
    results.value = []
    error.value = undefined
    loading.value = Boolean(query.value.trim() && scope.value)
    if (loading.value) timer = setTimeout(() => { void run() }, 200)
  }, { flush: 'sync' })
  onScopeDispose(() => { token++; clearTimeout(timer) })
  return { loading, error, results, refresh: run, clear: () => { token++; clearTimeout(timer); loading.value = false; results.value = []; error.value = undefined } }
}
