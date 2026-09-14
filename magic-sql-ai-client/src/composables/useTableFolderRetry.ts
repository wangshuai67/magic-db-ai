import { ref } from 'vue'

export function useTableFolderRetry<T, R>(load: (node: T) => Promise<R>, isCurrent: (node: T) => boolean, apply: (node: T, result: R) => void) {
  const pending = ref(false)
  async function retry(node: T) {
    if (pending.value) return
    pending.value = true
    try {
      const result = await load(node)
      if (isCurrent(node)) apply(node, result)
    } finally {
      pending.value = false
    }
  }
  return { pending, retry }
}
