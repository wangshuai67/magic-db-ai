import { onMounted, onBeforeUnmount } from 'vue'
import { useShortcutStore } from '../stores/shortcuts'

type ShortcutHandler = () => void

export function useGlobalShortcut() {
  const store = useShortcutStore()
  const handlers = new Map<string, ShortcutHandler>()

  function register(id: string, handler: ShortcutHandler) {
    handlers.set(id, handler)
  }

  function unregister(id: string) {
    handlers.delete(id)
  }

  function onKeydown(e: KeyboardEvent) {
    const monacoFocused = !!document.querySelector('.monaco-editor.focused')
    if (monacoFocused) return

    const incoming = store.eventToBinding(e)

    for (const def of store.definitions) {
      if (def.scope !== 'global') continue
      const binding = store.getBinding(def.id)
      if (store.hasCollision(incoming, binding)) {
        e.preventDefault()
        e.stopPropagation()
        handlers.get(def.id)?.()
        return
      }
    }
  }

  onMounted(() => document.addEventListener('keydown', onKeydown, true))
  onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown, true))

  return { register, unregister }
}