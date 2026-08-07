import { i18n } from '../i18n'

/**
 * 取 i18n 文案，失败时退回给定字面量。
 *
 * 直接走 i18n 单例而不是 `useI18n()` / `getCurrentInstance()`，有两个原因：
 * 1. 常量表（如 `tool-center/catalog.ts`）不在组件上下文里，拿不到 setup 实例；
 * 2. 相当多单测直接 `mount()` 组件而不装 i18n 插件，用组件上下文取 `$t` 会整片抛错。
 *
 * 在 `computed` / render 里调用时会读到 `i18n.global.locale` 这个 ref，
 * 因此切换语言能正常触发重新求值——但前提是调用点本身是响应式的：
 * 写在模块顶层的常量数组只会求值一次，必须包进 computed。
 */
export function translateOr(key: string, fallback: string): string {
  if (!key) return fallback
  try {
    const text = i18n.global.t(key)
    // 缺 key 时 vue-i18n 回传 key 本身，这种情况按"没翻译"处理。
    return text && text !== key ? String(text) : fallback
  } catch {
    return fallback
  }
}

/**
 * 带占位符的版本，例如 `t('a.b', { name: 'x' })`。
 * 插值失败时退回字面量，不把半成品文案吐到界面上。
 */
export function translateOrWith(
  key: string,
  fallback: string,
  named: Record<string, unknown>
): string {
  if (!key) return fallback
  try {
    const text = i18n.global.t(key, named)
    return text && text !== key ? String(text) : fallback
  } catch {
    return fallback
  }
}
