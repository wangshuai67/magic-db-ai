import { describe, expect, it } from 'vitest'
// @ts-expect-error CommonJS 模块无类型声明
import { isReloadShortcut } from '../../electron/reloadShortcuts.cjs'

// 打包版白屏回归：history 路由 + loadFile 下，任何原生刷新都会请求
// 不存在的 dist/<route> 导致整窗空白。所有刷新快捷键必须被判定命中，
// 由主进程改走 loadMainWindowContent()（见主进程 before-input-event）。
describe('isReloadShortcut（刷新快捷键拦截，防白屏）', () => {
  it.each([
    ['Ctrl+R', { key: 'r', control: true }],
    ['Cmd+R', { key: 'r', meta: true }],
    ['Ctrl+Shift+R（强制刷新，曾是白屏旁路）', { key: 'r', control: true, shift: true }],
    ['Cmd+Shift+R', { key: 'R', meta: true, shift: true }],
    ['F5（曾是白屏旁路）', { key: 'F5' }],
    ['Shift+F5', { key: 'F5', shift: true }],
    ['Ctrl+F5', { key: 'F5', control: true }],
  ])('命中 %s', (_name, input) => {
    expect(isReloadShortcut({ type: 'keyDown', alt: false, ...input })).toBe(true)
  })

  it.each([
    ['keyUp 不拦截', { type: 'keyUp', key: 'r', control: true }],
    ['普通输入 r', { type: 'keyDown', key: 'r' }],
    ['Shift+R 输入大写字母', { type: 'keyDown', key: 'R', shift: true }],
    ['Alt+F4 不拦截', { type: 'keyDown', key: 'F4', alt: true }],
  ])('不拦截：%s', (_name, input) => {
    expect(isReloadShortcut({ alt: false, control: false, meta: false, shift: false, ...input })).toBe(false)
  })

  it('不排除 Alt 会把 AltGr（报成 Ctrl+Alt）的正常输入误判成刷新', () => {
    expect(isReloadShortcut({ type: 'keyDown', key: 'r', control: true, alt: true })).toBe(false)
  })

  it('容忍缺失字段（key 为空不抛异常）', () => {
    expect(isReloadShortcut({ type: 'keyDown' })).toBe(false)
    expect(isReloadShortcut(undefined)).toBe(false)
  })
})
