/**
 * 连接表单主机地址校验工具
 *
 * 用于验证 IPv4、IPv6、域名的合法性
 */

/**
 * 校验 IPv4 地址
 * @example isValidIPv4('192.0.2.1') // true
 * @example isValidIPv4('256.1.1.1') // false
 */
export function isValidIPv4(host: string): boolean {
  const parts = host.split('.')
  if (parts.length !== 4) return false

  return parts.every(part => {
    const num = parseInt(part, 10)
    return !isNaN(num) && num >= 0 && num <= 255 && String(num) === part
  })
}

/**
 * 校验 IPv6 地址（带方括号）
 * @example isValidIPv6('[::1]') // true
 * @example isValidIPv6('[2001:db8::1]') // true
 * @example isValidIPv6('[gggg::1]') // false
 */
export function isValidIPv6(host: string): boolean {
  // 必须以 [ 开头，] 结尾
  if (!host.startsWith('[') || !host.endsWith(']')) return false

  const address = host.slice(1, -1)
  if (!address) return false

  // IPv6 可能包含 :: 缩写
  const hasDoubleColon = address.includes('::')

  // :: 只能出现一次
  if (hasDoubleColon && address.indexOf('::') !== address.lastIndexOf('::')) {
    return false
  }

  // 移除 :: 后分割
  const parts = address.replace('::', ':').split(':').filter(Boolean)

  // 没有 :: 时必须是 8 组，有 :: 时必须少于 8 组
  if (!hasDoubleColon && parts.length !== 8) return false
  if (hasDoubleColon && parts.length >= 8) return false

  // 每组必须是 1-4 位十六进制数
  return parts.every(part => {
    if (part.length === 0 || part.length > 4) return false
    return /^[0-9a-fA-F]+$/.test(part)
  })
}

/**
 * 校验域名
 * @example isValidDomain('example.com') // true
 * @example isValidDomain('my--host.com') // false (连续横杠)
 * @example isValidDomain('sub.example.com') // true
 */
export function isValidDomain(host: string): boolean {
  if (!host || host.length > 253) return false

  // 不能以横杠或点开头/结尾
  if (host.startsWith('-') || host.endsWith('-')) return false
  if (host.startsWith('.') || host.endsWith('.')) return false

  const labels = host.split('.')
  if (labels.length < 1) return false

  return labels.every(label => {
    // 每个标签长度 1-63
    if (label.length === 0 || label.length > 63) return false

    // 不能以横杠开头或结尾
    if (label.startsWith('-') || label.endsWith('-')) return false

    // 不能包含连续横杠
    if (label.includes('--')) return false

    // 只能包含字母、数字、横杠
    return /^[a-zA-Z0-9-]+$/.test(label)
  })
}

/**
 * 校验主机地址（IPv4 / IPv6 / 域名）
 * @example isValidHost('192.0.2.1') // true
 * @example isValidHost('[::1]') // true
 * @example isValidHost('example.com') // true
 * @example isValidHost('my--host.com') // false
 */
export function isValidHost(host: string): boolean {
  if (!host) return false

  const trimmed = host.trim()

  // IPv6（带方括号）
  if (trimmed.startsWith('[')) {
    return isValidIPv6(trimmed)
  }

  // IPv4
  if (/^\d+\.\d+\.\d+\.\d+$/.test(trimmed)) {
    return isValidIPv4(trimmed)
  }

  // 域名
  return isValidDomain(trimmed)
}

/**
 * 获取主机校验错误信息
 */
export function getHostValidationError(host: string): string | null {
  if (!host) return '请输入主机地址'

  const trimmed = host.trim()

  if (trimmed.startsWith('[')) {
    if (!isValidIPv6(trimmed)) {
      return '主机格式不合法（IPv6 格式错误，例如 [::1] 或 [2001:db8::1]）'
    }
    return null
  }

  if (/^\d+\.\d+\.\d+\.\d+$/.test(trimmed)) {
    if (!isValidIPv4(trimmed)) {
      return '主机格式不合法（IPv4 地址范围应为 0-255）'
    }
    return null
  }

  if (!isValidDomain(trimmed)) {
    if (trimmed.includes('--')) {
      return '主机格式不合法（域名不能包含连续横杠）'
    }
    if (trimmed.startsWith('-') || trimmed.endsWith('-')) {
      return '主机格式不合法（域名不能以横杠开头或结尾）'
    }
    return '主机格式不合法（请输入有效的 IP 地址或域名）'
  }

  return null
}
