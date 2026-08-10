import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useWorkbenchStore } from './workbench'

describe('workbench store', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('initial state is idle', () => {
    const store = useWorkbenchStore()
    expect(store.running).toBe(false)
    expect(store.activeConnection).toBeNull()
    expect(store.lastExecution).toBeNull()
  })

  it('setActiveConnection updates state', () => {
    const store = useWorkbenchStore()
    const conn = { id: 1, name: 'SQLite', dbType: 'SQLITE', status: 'online' } as any
    store.setActiveConnection(conn)
    expect(store.activeConnection).toEqual(conn)
  })

  it('recordExecution stores last execution', () => {
    const store = useWorkbenchStore()
    const exec = { elapsedMs: 12, rowCount: 3, success: true, finishedAt: Date.now() }
    store.recordExecution(exec)
    expect(store.lastExecution).toEqual(exec)
  })

  it('setRunning toggles running flag', () => {
    const store = useWorkbenchStore()
    store.setRunning(true)
    expect(store.running).toBe(true)
    store.setRunning(false)
    expect(store.running).toBe(false)
  })
})
