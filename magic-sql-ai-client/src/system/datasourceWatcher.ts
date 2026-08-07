import { publishSystemNotification } from './publish'

type ConnectionStatus = 'online' | 'warning' | 'offline' | 'unknown'

export interface DatasourceStateLike {
  connectionStates: Map<number, { status: ConnectionStatus }>
}

export interface DatasourceStoreLike {
  dataSourceList: Array<{ id?: number; name?: string }>
  connectionStates: Map<number, { status: ConnectionStatus }>
  $subscribe(callback: (mutation: unknown, state: DatasourceStateLike) => void): () => void
}

export interface DatasourceWatcherOptions {
  now?: () => number
  throttleMs?: number
}

/**
 * 数据源断开/恢复监听：$subscribe 订阅连接树状态，
 * 只在 online→offline / offline→online 真实转换时发 kind:'system' 通知；
 * 启动时从 store 当前状态建立基线，后续首次见到的新连接也只记录不通知。
 * 返回停止函数：取消订阅，卸载后不再发通知。
 */
export function startDatasourceStatusWatcher(
  store: DatasourceStoreLike,
  options: DatasourceWatcherOptions = {}
): () => void {
  const known = new Map<number, ConnectionStatus>()
  for (const [id, connState] of store.connectionStates.entries()) {
    if (connState?.status) known.set(id, connState.status)
  }

  function connectionName(id: number): string {
    const found = store.dataSourceList.find(item => item.id === id)
    return found?.name || `连接 #${id}`
  }

  function onTransition(id: number, prev: ConnectionStatus, next: ConnectionStatus): void {
    const dedupeKey = `system:datasource:${id}`
    if (next === 'offline' && prev === 'online') {
      publishSystemNotification(
        {
          dedupeKey,
          kind: 'system',
          level: 'warning',
          status: 'failed',
          title: '数据源连接已断开',
          message: `${connectionName(id)} 连接已断开，元数据加载失败后将自动使用缓存或重试。`
        },
        options
      )
      return
    }
    if (next === 'online' && prev === 'offline') {
      // 恢复：同 dedupeKey upsert 覆盖原“断开”通知为成功，而不是再发一条新通知。
      publishSystemNotification(
        {
          dedupeKey,
          kind: 'system',
          level: 'success',
          status: 'completed',
          title: '数据源连接已恢复',
          message: `${connectionName(id)} 连接已恢复。`
        },
        options
      )
    }
  }

  const unsubscribe = store.$subscribe((_mutation, state) => {
    const states = state?.connectionStates
    if (!states || typeof states.entries !== 'function') return

    // 从快照消失的连接同步移除基线；之后即使复用相同 id，也按新增连接处理。
    for (const id of known.keys()) {
      if (!states.has(id)) known.delete(id)
    }

    for (const [id, connState] of states.entries()) {
      const next = connState?.status
      if (!next) continue
      const prev = known.get(id)
      if (prev === undefined) {
        // 首次填充只建立基线，避免启动或新增连接时误报。
        known.set(id, next)
        continue
      }
      if (prev === next) continue
      known.set(id, next)
      onTransition(id, prev, next)
    }
  })

  return () => {
    unsubscribe()
    known.clear()
  }
}
