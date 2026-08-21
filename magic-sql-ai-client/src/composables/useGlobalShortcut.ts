import { onMounted, onBeforeUnmount } from 'vue'
import { useShortcutStore, type KeyBinding } from '../stores/shortcuts'

type ShortcutHandler = (event: KeyboardEvent) => void

export interface GlobalShortcutOptions {
  allowInMonaco?: boolean
  allowShiftVariant?: boolean
  onModifierRelease?: (event: KeyboardEvent) => void
}

interface ShortcutRegistration {
  handler: ShortcutHandler
  options: GlobalShortcutOptions
}

export function useGlobalShortcut() {
  const store = useShortcutStore()
  const handlers = new Map<string, ShortcutRegistration>()

  function register(id: string, handler: ShortcutHandler, options: GlobalShortcutOptions = {}) {
    handlers.set(id, { handler, options })
  }

  function unregister(id: string) {
    handlers.delete(id)
  }

  function matchesBinding(incoming: KeyBinding, binding: KeyBinding, allowShiftVariant: boolean): boolean {
    const sameBase = Boolean(incoming.ctrlKey) === Boolean(binding.ctrlKey)
      && Boolean(incoming.altKey) === Boolean(binding.altKey)
      && incoming.key.toLowerCase() === binding.key.toLowerCase()
    if (!sameBase) return false
    return allowShiftVariant || Boolean(incoming.shiftKey) === Boolean(binding.shiftKey)
  }

  function onKeydown(e: KeyboardEvent) {
    const incoming = store.eventToBinding(e)
    const monacoFocused = !!document.querySelector('.monaco-editor.focused')

    for (const def of store.definitions) {
      if (def.scope !== 'global') continue
      const registration = handlers.get(def.id)
      if (!registration || (monacoFocused && !registration.options.allowInMonaco)) continue
      const binding = store.getBinding(def.id)
      if (matchesBinding(incoming, binding, registration.options.allowShiftVariant === true)) {
        e.preventDefault()
        e.stopPropagation()
        registration.handler(e)
        return
      }
    }
  }

  function onKeyup(e: KeyboardEvent) {
    if (e.key !== 'Control' && e.key !== 'Meta') return
    handlers.forEach(({ options }) => options.onModifierRelease?.(e))
  }

  onMounted(() => {
    document.addEventListener('keydown', onKeydown, true)
    document.addEventListener('keyup', onKeyup, true)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('keydown', onKeydown, true)
    document.removeEventListener('keyup', onKeyup, true)
  })

  return { register, unregister }
}
