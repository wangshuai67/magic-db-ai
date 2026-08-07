export const CONNECTION_CENTER_EVENT = 'magicdb:open-connection-center'

/**
 * 连接中心打开后的初始动作。
 * - list：仅打开列表
 * - create：直接弹出新建连接表单
 * - import-*：复用连接中心「更多」菜单里的同名导入入口
 */
export type ConnectionCenterMode =
  | 'list'
  | 'create'
  | 'import-url'
  | 'import-navicat'
  | 'import-dbeaver'
  | 'import-datagrip'
  | 'import-json'

export interface ConnectionCenterRequest {
  mode: ConnectionCenterMode
  requestId: number
}

/** 请求打开「连接中心」对话框（由 MainLayout 监听并渲染）。 */
export function requestConnectionCenter(mode: ConnectionCenterMode = 'list') {
  window.dispatchEvent(new CustomEvent<ConnectionCenterRequest>(CONNECTION_CENTER_EVENT, {
    detail: { mode, requestId: Date.now() }
  }))
}
