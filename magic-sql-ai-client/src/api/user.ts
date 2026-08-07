import request from '../utils/request'

export interface LocalAuthStatus {
  initialized: boolean
  hasPassword: boolean
  username: string
  displayName: string
  workspace: LocalWorkspace
}

export interface LocalAuthSession {
  user: LocalUser
  workspace: LocalWorkspace
}

export interface LocalUser {
  id: number
  tenantId: number
  username: string
  displayName: string
  email?: string
  avatar?: string
  role: 'owner' | 'admin' | 'member' | 'viewer'
  hasPassword: boolean
}

export interface LocalWorkspace {
  id: number
  name: string
  type: 'local' | 'team' | 'enterprise'
  memberCount?: number
}

export interface LocalAccountSetupPayload {
  username: string
  password?: string
  displayName?: string
  workspaceName?: string
}

export interface LocalLoginPayload {
  username: string
  password: string
}

export interface LocalPasswordUpdatePayload {
  currentPassword?: string
  password: string
}

export function getLocalAuthStatus() {
  return request.get<LocalAuthStatus>('/users/bootstrap', { silentErrorNotification: true })
}

export function setupLocalAccount(data: LocalAccountSetupPayload) {
  return request.post<LocalAuthSession>('/users/setup', data)
}

export function loginLocalAccount(data: LocalLoginPayload) {
  return request.post<LocalAuthSession>('/users/login', data)
}

export function getLocalSession() {
  return request.get<LocalAuthSession>('/users/me', { silentErrorNotification: true })
}

export function updateLocalPassword(data: LocalPasswordUpdatePayload) {
  return request.post<LocalAuthSession>('/users/password', data)
}
