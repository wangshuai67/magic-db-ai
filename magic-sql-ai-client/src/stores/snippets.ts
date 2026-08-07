import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

export interface SqlSnippet {
  id: string
  name: string
  sql: string
  createdAt: number
}

const STORAGE_KEY = 'magicsql.snippets'

const DEFAULT_SNIPPETS: SqlSnippet[] = [
  {
    id: 'snip-time-window',
    name: '按时间窗口查询',
    sql: "WHERE created_at >= CURRENT_DATE - INTERVAL '7' DAY",
    createdAt: Date.now()
  },
  {
    id: 'snip-pagination',
    name: '分页查询（MySQL）',
    sql: 'LIMIT 20 OFFSET 0;',
    createdAt: Date.now()
  },
  {
    id: 'snip-left-join',
    name: 'LEFT JOIN 模板',
    sql: 'LEFT JOIN table_b b ON a.id = b.a_id',
    createdAt: Date.now()
  },
  {
    id: 'snip-insert-select',
    name: 'INSERT INTO SELECT',
    sql: 'INSERT INTO target_table (col1, col2)\nSELECT col1, col2 FROM source_table;',
    createdAt: Date.now()
  },
  {
    id: 'snip-exists',
    name: 'EXISTS 子查询',
    sql: 'WHERE EXISTS (SELECT 1 FROM related_table r WHERE r.parent_id = t.id)',
    createdAt: Date.now()
  }
]

export const useSnippetStore = defineStore('snippets', () => {
  const snippets = ref<SqlSnippet[]>([])

  function loadFromLocalStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as SqlSnippet[]
        if (Array.isArray(parsed) && parsed.length > 0) {
          snippets.value = parsed
          return
        }
      }
    } catch {
      // ignore parse errors
    }
    snippets.value = DEFAULT_SNIPPETS.map(s => ({ ...s }))
  }

  function persistToLocalStorage() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snippets.value))
    } catch {
      // localStorage may be full
    }
  }

  function addSnippet(name: string, sql: string) {
    const snippet: SqlSnippet = {
      id: `snip-${Date.now()}`,
      name,
      sql,
      createdAt: Date.now()
    }
    snippets.value.unshift(snippet)
    persistToLocalStorage()
    return snippet
  }

  function removeSnippet(id: string) {
    snippets.value = snippets.value.filter(s => s.id !== id)
    persistToLocalStorage()
  }

  function searchSnippets(keyword: string): SqlSnippet[] {
    const q = keyword.trim().toLowerCase()
    if (!q) return snippets.value
    return snippets.value.filter(
      s => s.name.toLowerCase().includes(q) || s.sql.toLowerCase().includes(q)
    )
  }

  watch(snippets, () => persistToLocalStorage(), { deep: true })

  // Load on init
  loadFromLocalStorage()

  return {
    snippets,
    addSnippet,
    removeSnippet,
    searchSnippets,
    loadFromLocalStorage,
    persistToLocalStorage
  }
})
