import { ref, computed } from 'vue'

export type AiOperationType =
  | 'explain'
  | 'optimize'
  | 'rewrite'
  | 'generate'
  | 'fix'
  | 'inline-generate'
  | 'chat'

export type AiOperationState = 'idle' | 'loading' | 'success' | 'error' | 'cancelled'

export interface AiOperation {
  id: string
  type: AiOperationType
  state: AiOperationState
  label: string
  error?: string
  abortCtrl?: AbortController
  startTime: number
  endTime?: number
}

const operations = ref<Map<string, AiOperation>>(new Map())
const activeOperationId = ref<string>('')

export function useAiOperation() {
  const activeOperation = computed(() => {
    if (!activeOperationId.value) return null
    return operations.value.get(activeOperationId.value) || null
  })

  const isLoading = computed(() => activeOperation.value?.state === 'loading')

  const loadingLabel = computed(() => {
    const op = activeOperation.value
    if (!op || op.state !== 'loading') return ''
    return op.label
  })

  function startOperation(
    type: AiOperationType,
    label: string,
    abortCtrl?: AbortController
  ): string {
    const id = `${type}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    const op: AiOperation = {
      id,
      type,
      state: 'loading',
      label,
      abortCtrl,
      startTime: Date.now()
    }
    operations.value.set(id, op)
    activeOperationId.value = id
    return id
  }

  function succeedOperation(id: string) {
    const op = operations.value.get(id)
    if (!op) return
    op.state = 'success'
    op.endTime = Date.now()
    if (activeOperationId.value === id) {
      activeOperationId.value = ''
    }
  }

  function failOperation(id: string, error: string) {
    const op = operations.value.get(id)
    if (!op) return
    op.state = 'error'
    op.error = error
    op.endTime = Date.now()
    if (activeOperationId.value === id) {
      activeOperationId.value = ''
    }
  }

  function cancelOperation(id: string) {
    const op = operations.value.get(id)
    if (!op) return
    op.state = 'cancelled'
    op.endTime = Date.now()
    op.abortCtrl?.abort()
    if (activeOperationId.value === id) {
      activeOperationId.value = ''
    }
  }

  function cancelActive() {
    const op = activeOperation.value
    if (op && op.state === 'loading') {
      cancelOperation(op.id)
    }
  }

  function isOperationCancelled(id: string): boolean {
    return operations.value.get(id)?.state === 'cancelled'
  }

  function clearOldOperations(maxAgeMs = 300000) {
    const now = Date.now()
    for (const [id, op] of operations.value) {
      if (op.endTime && now - op.endTime > maxAgeMs) {
        operations.value.delete(id)
      }
    }
  }

  return {
    operations,
    activeOperation,
    activeOperationId,
    isLoading,
    loadingLabel,
    startOperation,
    succeedOperation,
    failOperation,
    cancelOperation,
    cancelActive,
    isOperationCancelled,
    clearOldOperations
  }
}
