import request from '../utils/request'
import type { WorkbenchToolScope } from '../tool-center/types'

export interface PluginMarketItem {
  pluginKey: string
  name: string
  version: string
  description?: string
  author?: string
  category: string
  iconName?: string
  entryType?: string
  entryRef?: string
  downloadUrl?: string
  checksumSha256?: string
  installed?: boolean
  installedPluginId?: number
  installedStatus?: string
}

export interface PluginToolItem {
  id: string
  pluginKey: string
  name: string
  description?: string
  iconName?: string
  category: string
  status: string
  launchType: string
  route?: string
  dialogKey?: string
  embeddedKey?: string
  entryType?: string
  entryRef?: string
  remoteUrl?: string
  installedStatus?: string
  contextScopes?: readonly WorkbenchToolScope[]
}

export function listPluginMarket() {
  return request.get<PluginMarketItem[]>('/plugins/market')
}

export function installMarketPlugin(pluginKey: string) {
  return request.post(`/plugins/market/${encodeURIComponent(pluginKey)}/install`)
}

export function listInstalledPluginTools() {
  return request.get<PluginToolItem[]>('/plugins/tools/catalog')
}

export function togglePluginStatus(id: number, status: 'ENABLED' | 'DISABLED') {
  return request.post(`/plugins/${id}/status`, null, { params: { status } })
}

export function uninstallPlugin(id: number) {
  return request.delete(`/plugins/${id}`)
}
