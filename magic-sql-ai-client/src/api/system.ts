import request from '../utils/request'

export function getSystemLogs(lines = 200) {
  return request.get<string[]>(`/system/logs?lines=${lines}`)
}

export function setLogLevel(level: string) {
  return request.post<void>(`/system/log-level?level=${level}`)
}
