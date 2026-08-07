import request from '../utils/request'

// SSH 隧道配置（profile）管理。
// 后端契约：列表走 GET /api/ssh-profile/list；单条 GET /api/ssh-profile/:id；
// 新增 POST /api/ssh-profile；更新 PUT、删除 DELETE /api/ssh-profile/:id。
// 注意基路径没有 GET 映射，从基路径 GET 会返回 405「不支持的请求方法: GET」。
//   - VO 永不回传明文 secret，只回 hasPassword/hasPrivateKey/hasPassphrase 标记
//   - PUT body 中 secret 字段为空串表示「保留已保存的值」
//   - DELETE 存在数据源引用时返回 409 + message

export type SshAuthType = 'password' | 'key'

export interface SshProfile {
  id: number
  name: string
  host: string
  port: number
  username: string
  authType: SshAuthType
  hasPassword: boolean
  hasPrivateKey: boolean
  hasPassphrase: boolean
  /** 连接超时（秒） */
  timeout: number
  /** 被数据源引用的次数 */
  usageCount: number
}

export interface SshProfilePayload {
  name: string
  host: string
  port: number
  username: string
  authType: SshAuthType
  /** 编辑时传空串表示保留已保存密码 */
  password?: string
  /** 编辑时传空串表示保留已保存私钥 */
  privateKey?: string
  /** 编辑时传空串表示保留已保存私钥口令 */
  passphrase?: string
  timeout?: number
}

export function getSshProfileList() {
  return request.get<SshProfile[]>('/ssh-profile/list')
}

export function getSshProfileDetail(id: number) {
  return request.get<SshProfile>(`/ssh-profile/${id}`)
}

export function createSshProfile(data: SshProfilePayload) {
  return request.post<SshProfile>('/ssh-profile', data)
}

export function updateSshProfile(id: number, data: SshProfilePayload) {
  return request.put<SshProfile>(`/ssh-profile/${id}`, data)
}

// 删除走 errorMode:'silent'：409（存在引用）的 message 由调用方本地承接展示，
// 避免全局通知与本地提示重复弹出。
export function deleteSshProfile(id: number) {
  return request.delete(`/ssh-profile/${id}`, { errorMode: 'silent' })
}

// 对象式门面：与上面的函数式导出同一份契约，供习惯 api.xxx() 调用形态的
// 消费方（如连接表单 ConnectionsView）直接使用。
export const sshProfileApi = {
  list: getSshProfileList,
  get: getSshProfileDetail,
  create: createSshProfile,
  update: updateSshProfile,
  remove: deleteSshProfile
}
