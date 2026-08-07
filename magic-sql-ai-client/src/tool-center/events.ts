export const TOOL_LAUNCH_EVENT = 'magicdb:launch-tool'

export interface ToolLaunchRequest {
  toolId: string
  requestId: number
}

export function requestToolLaunch(toolId: string) {
  window.dispatchEvent(new CustomEvent<ToolLaunchRequest>(TOOL_LAUNCH_EVENT, {
    detail: { toolId, requestId: Date.now() },
  }))
}
