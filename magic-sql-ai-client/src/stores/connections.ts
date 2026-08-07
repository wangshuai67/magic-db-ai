import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

const LS_KEY = 'connections.meta.v1'
const RECENT_MAX = 10

interface ConnectionMetaState {
  favorites: number[]
  recent: number[]
  groups: Record<number, string>
  tags: Record<number, string[]>
}

function loadMeta(): ConnectionMetaState {
  try {
    const raw = localStorage.getItem(LS_KEY)
    if (!raw) return { favorites: [], recent: [], groups: {}, tags: {} }
    const parsed = JSON.parse(raw)
    return {
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
      recent: Array.isArray(parsed.recent) ? parsed.recent : [],
      groups: parsed.groups && typeof parsed.groups === 'object' ? parsed.groups : {},
      tags: parsed.tags && typeof parsed.tags === 'object' ? parsed.tags : {}
    }
  } catch {
    return { favorites: [], recent: [], groups: {}, tags: {} }
  }
}

export const useConnectionsStore = defineStore('connections', () => {
  const initial = loadMeta()
  const favorites = ref<Set<number>>(new Set(initial.favorites))
  const recent = ref<number[]>(initial.recent)
  const groups = ref<Record<number, string>>(initial.groups)
  const tags = ref<Record<number, string[]>>(initial.tags)

  function persist() {
    const payload: ConnectionMetaState = {
      favorites: Array.from(favorites.value),
      recent: recent.value,
      groups: groups.value,
      tags: tags.value
    }
    localStorage.setItem(LS_KEY, JSON.stringify(payload))
  }

  function isFavorite(id: number) {
    return favorites.value.has(id)
  }
  function toggleFavorite(id: number) {
    const next = new Set(favorites.value)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    favorites.value = next
  }
  function markUsed(id: number) {
    const list = recent.value.filter(x => x !== id)
    list.unshift(id)
    recent.value = list.slice(0, RECENT_MAX)
  }
  function setGroup(id: number, groupName: string) {
    const next = { ...groups.value }
    const g = groupName.trim()
    if (!g) delete next[id]
    else next[id] = g
    groups.value = next
  }
  function setTags(id: number, values: string[]) {
    const next = { ...tags.value }
    const cleaned = Array.from(new Set(values.map(v => v.trim()).filter(Boolean)))
    if (cleaned.length === 0) delete next[id]
    else next[id] = cleaned
    tags.value = next
  }
  function purge(id: number) {
    if (favorites.value.has(id)) toggleFavorite(id)
    recent.value = recent.value.filter(x => x !== id)
    const g = { ...groups.value }
    delete g[id]
    groups.value = g
    const t = { ...tags.value }
    delete t[id]
    tags.value = t
  }

  const allGroupNames = computed(() => {
    const set = new Set<string>()
    for (const v of Object.values(groups.value)) if (v) set.add(v)
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-CN'))
  })

  watch([favorites, recent, groups, tags], persist, { deep: true })

  return {
    favorites,
    recent,
    groups,
    tags,
    allGroupNames,
    isFavorite,
    toggleFavorite,
    markUsed,
    setGroup,
    setTags,
    purge
  }
})
