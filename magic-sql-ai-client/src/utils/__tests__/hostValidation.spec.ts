import { describe, it, expect } from 'vitest'
import {
  isValidIPv4,
  isValidIPv6,
  isValidDomain,
  isValidHost,
  getHostValidationError
} from '../hostValidation'

describe('hostValidation', () => {
  describe('isValidIPv4', () => {
    it('should accept valid IPv4 addresses', () => {
      expect(isValidIPv4('127.0.0.1')).toBe(true)
      expect(isValidIPv4('192.0.2.1')).toBe(true)
      expect(isValidIPv4('198.51.100.1')).toBe(true)
      expect(isValidIPv4('255.255.255.255')).toBe(true)
      expect(isValidIPv4('0.0.0.0')).toBe(true)
    })

    it('should reject invalid IPv4 addresses', () => {
      expect(isValidIPv4('256.1.1.1')).toBe(false)
      expect(isValidIPv4('192.0.2')).toBe(false)
      expect(isValidIPv4('192.0.2.1.1')).toBe(false)
      expect(isValidIPv4('192.0.-1.1')).toBe(false)
      expect(isValidIPv4('192.0.2.01')).toBe(false) // 前导零
      expect(isValidIPv4('a.b.c.d')).toBe(false)
    })
  })

  describe('isValidIPv6', () => {
    it('should accept valid IPv6 addresses', () => {
      expect(isValidIPv6('[::1]')).toBe(true)
      expect(isValidIPv6('[2001:db8::1]')).toBe(true)
      expect(isValidIPv6('[fe80::1]')).toBe(true)
      expect(isValidIPv6('[2001:0db8:85a3:0000:0000:8a2e:0370:7334]')).toBe(true)
      expect(isValidIPv6('[::ffff:192.0.2.1]')).toBe(false) // IPv4-mapped 暂不支持
    })

    it('should reject invalid IPv6 addresses', () => {
      expect(isValidIPv6('::1')).toBe(false) // 缺少方括号
      expect(isValidIPv6('[gggg::1]')).toBe(false) // g 不是十六进制
      expect(isValidIPv6('[:::]')).toBe(false) // 三个冒号
      expect(isValidIPv6('[2001:db8::1::2]')).toBe(false) // 两个 ::
      expect(isValidIPv6('[]')).toBe(false) // 空地址
      expect(isValidIPv6('[12345::1]')).toBe(false) // 超过 4 位
    })
  })

  describe('isValidDomain', () => {
    it('should accept valid domain names', () => {
      expect(isValidDomain('example.com')).toBe(true)
      expect(isValidDomain('sub.example.com')).toBe(true)
      expect(isValidDomain('my-host.example.com')).toBe(true)
      expect(isValidDomain('localhost')).toBe(true)
      expect(isValidDomain('db-server-01.internal.company.com')).toBe(true)
    })

    it('should reject invalid domain names', () => {
      expect(isValidDomain('my--host.com')).toBe(false) // 连续横杠
      expect(isValidDomain('-example.com')).toBe(false) // 横杠开头
      expect(isValidDomain('example-.com')).toBe(false) // 横杠结尾
      expect(isValidDomain('.example.com')).toBe(false) // 点开头
      expect(isValidDomain('example.com.')).toBe(false) // 点结尾
      expect(isValidDomain('exam ple.com')).toBe(false) // 包含空格
      expect(isValidDomain('')).toBe(false) // 空字符串
    })
  })

  describe('isValidHost', () => {
    it('should accept valid hosts (IPv4/IPv6/domain)', () => {
      // IPv4
      expect(isValidHost('192.0.2.1')).toBe(true)
      expect(isValidHost('127.0.0.1')).toBe(true)

      // IPv6
      expect(isValidHost('[::1]')).toBe(true)
      expect(isValidHost('[2001:db8::1]')).toBe(true)

      // Domain
      expect(isValidHost('example.com')).toBe(true)
      expect(isValidHost('localhost')).toBe(true)
    })

    it('should reject invalid hosts', () => {
      expect(isValidHost('256.1.1.1')).toBe(false) // 无效 IPv4
      expect(isValidHost('[gggg::1]')).toBe(false) // 无效 IPv6
      expect(isValidHost('my--host.com')).toBe(false) // 无效域名
      expect(isValidHost('')).toBe(false) // 空字符串
    })

    it('should handle whitespace', () => {
      expect(isValidHost('  192.0.2.1  ')).toBe(true)
      expect(isValidHost('  example.com  ')).toBe(true)
    })
  })

  describe('getHostValidationError', () => {
    it('should return null for valid hosts', () => {
      expect(getHostValidationError('192.0.2.1')).toBeNull()
      expect(getHostValidationError('[::1]')).toBeNull()
      expect(getHostValidationError('example.com')).toBeNull()
    })

    it('should return specific error for IPv4', () => {
      const error = getHostValidationError('256.1.1.1')
      expect(error).toContain('IPv4')
      expect(error).toContain('0-255')
    })

    it('should return specific error for IPv6', () => {
      const error = getHostValidationError('[gggg::1]')
      expect(error).toContain('IPv6')
    })

    it('should return specific error for domain with consecutive hyphens', () => {
      const error = getHostValidationError('my--host.com')
      expect(error).toContain('连续横杠')
    })

    it('should return error for empty host', () => {
      const error = getHostValidationError('')
      expect(error).toContain('请输入主机地址')
    })
  })
})
