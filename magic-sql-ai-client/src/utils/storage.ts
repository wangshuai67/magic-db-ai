/**
 * 统一 localStorage 工具
 * 提供安全的 get/set/remove、配额异常处理、JSON 解析/序列化
 */

export class QuotaExceededError extends Error {
  constructor(message = 'localStorage quota exceeded') {
    super(message)
    this.name = 'QuotaExceededError'
  }
}

export interface StorageSetOptions {
  /** 当配额不足时，尝试清理这些 key（按顺序）后重试 */
  fallbackCleanupKeys?: string[]
  /** 静默忽略错误（不抛异常） */
  silent?: boolean
}

function isQuotaError(e: unknown): boolean {
  if (e instanceof DOMException) {
    return (
      e.name === 'QuotaExceededError' ||
      e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      /quota/i.test(e.message)
    )
  }
  return false
}

export function storageGet<T = unknown>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return null
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

export function storageGetString(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function storageSet(key: string, value: unknown, opts?: StorageSetOptions): boolean {
  let raw: string
  try {
    raw = JSON.stringify(value)
  } catch {
    if (!opts?.silent) return false
    return false
  }
  try {
    localStorage.setItem(key, raw)
    return true
  } catch (e) {
    if (isQuotaError(e)) {
      // 尝试清理 fallback keys 后重试
      if (opts?.fallbackCleanupKeys && opts.fallbackCleanupKeys.length > 0) {
        for (const k of opts.fallbackCleanupKeys) {
          if (k === key) continue
          try {
            localStorage.removeItem(k)
          } catch { /* ignore */ }
        }
        try {
          localStorage.setItem(key, raw)
          return true
        } catch (e2) {
          if (!opts?.silent) throw new QuotaExceededError()
          return false
        }
      }
      if (!opts?.silent) throw new QuotaExceededError()
      return false
    }
    if (!opts?.silent) throw e
    return false
  }
}

export function storageSetString(key: string, value: string, opts?: StorageSetOptions): boolean {
  try {
    localStorage.setItem(key, value)
    return true
  } catch (e) {
    if (isQuotaError(e)) {
      if (opts?.fallbackCleanupKeys && opts.fallbackCleanupKeys.length > 0) {
        for (const k of opts.fallbackCleanupKeys) {
          if (k === key) continue
          try {
            localStorage.removeItem(k)
          } catch { /* ignore */ }
        }
        try {
          localStorage.setItem(key, value)
          return true
        } catch (e2) {
          if (!opts?.silent) throw new QuotaExceededError()
          return false
        }
      }
      if (!opts?.silent) throw new QuotaExceededError()
      return false
    }
    if (!opts?.silent) throw e
    return false
  }
}

export function storageRemove(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch { /* ignore */ }
}

/**
 * 按 key 前缀批量清理旧数据，保留最近 N 条
 * @param prefix key 前缀
 * @param keep 保留数量
 * @returns 清理掉的 key 数量
 */
export function storageTrimByPrefix(prefix: string, keep: number): number {
  try {
    const keys: { key: string; ts: number }[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k && k.startsWith(prefix)) {
        try {
          const raw = localStorage.getItem(k)
          if (raw) {
            const parsed = JSON.parse(raw)
            const ts = parsed?.updatedAt || parsed?.createdAt || parsed?.ts || 0
            keys.push({ key: k, ts })
          }
        } catch {
          keys.push({ key: k, ts: 0 })
        }
      }
    }
    keys.sort((a, b) => b.ts - a.ts)
    const toRemove = keys.slice(keep)
    for (const item of toRemove) {
      try {
        localStorage.removeItem(item.key)
      } catch { /* ignore */ }
    }
    return toRemove.length
  } catch {
    return 0
  }
}

/**
 * 计算所有 localStorage 已用字节数（近似值）
 */
export function storageUsedBytes(): number {
  let total = 0
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k) {
        const v = localStorage.getItem(k) || ''
        // key + value 的 UTF-16 字节数
        total += (k.length + v.length) * 2
      }
    }
  } catch {
    // ignore
  }
  return total
}
