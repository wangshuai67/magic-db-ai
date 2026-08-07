import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { getSettings, updateSettings } from '../api/settings'
import { DEFAULT_LOCALE, normalizeLocale, setI18nLocale, type AppLocale } from '../i18n'
import {
  DEFAULT_SETTINGS,
  QUERY_TIMEOUT_SEC_MAX,
  QUERY_TIMEOUT_SEC_MIN,
  MAX_RESULT_RUNS_MAX,
  MAX_RESULT_RUNS_MIN,
  RESULT_ROW_LIMIT_MAX,
  RESULT_ROW_LIMIT_MIN,
  SUPPORTED_ACCENT_COLORS,
  SUPPORTED_DANGEROUS_SQL_POLICIES,
  SUPPORTED_DENSITIES,
  SUPPORTED_KEYWORD_CASES,
  SUPPORTED_THEME_MODES,
  SUPPORTED_WALLPAPERS
} from '../settings/settingsSchema'

export type UiTheme = 'dark' | 'light'
export type UiThemeMode = 'dark' | 'light' | 'auto'

const mediaDark = typeof window !== 'undefined'
  ? window.matchMedia('(prefers-color-scheme: dark)')
  : null

function systemTheme(): UiTheme {
  return mediaDark?.matches ? 'dark' : 'light'
}

export type DangerousSqlConfirm = 'always' | 'prod-only' | 'never'
export type KeywordCase = 'upper' | 'lower' | 'preserve'
export type AccentColor = 'blue' | 'purple' | 'cyan' | 'green' | 'amber' | 'orange' | 'red' | 'pink'
export type Wallpaper = 'none' | 'aurora' | 'nebula' | 'mesh' | 'frost' | 'particles' | 'custom'

// Debounce helper for backend save
function debounce<T extends (...args: any[]) => void>(fn: T, ms: number) {
  let timer: ReturnType<typeof setTimeout> | null = null
  return (...args: Parameters<T>) => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => fn(...args), ms)
  }
}

export const useUiStore = defineStore('ui', () => {
  const locale = ref<AppLocale>(DEFAULT_SETTINGS.locale)
  const themeMode = ref<UiThemeMode>(DEFAULT_SETTINGS.themeMode)
  const theme = ref<UiTheme>(DEFAULT_SETTINGS.themeMode === 'auto' ? systemTheme() : DEFAULT_SETTINGS.themeMode)
  const accentColor = ref<AccentColor>(DEFAULT_SETTINGS.accentColor)
  const wallpaper = ref<Wallpaper>(DEFAULT_SETTINGS.wallpaper)
  const wallpaperOpacity = ref(DEFAULT_SETTINGS.wallpaperOpacity)
  const customWallpaper = ref('')
  const density = ref<'compact' | 'cozy'>(DEFAULT_SETTINGS.density)
  const fontSize = ref(DEFAULT_SETTINGS.fontSize)

  // 查询与结果
  const queryTimeoutSec = ref(DEFAULT_SETTINGS.queryTimeoutSec)
  const resultRowLimit = ref(DEFAULT_SETTINGS.resultRowLimit)
  const autoCalculateTotalRows = ref(DEFAULT_SETTINGS.autoCalculateTotalRows)
  const maxResultRuns = ref(DEFAULT_SETTINGS.maxResultRuns)
  const autoCommit = ref(DEFAULT_SETTINGS.autoCommit)
  const sqlStopOnError = ref(DEFAULT_SETTINGS.sqlStopOnError)

  // 编辑器
  const editorTabSize = ref<2 | 4>(DEFAULT_SETTINGS.editorTabSize)
  const keywordCase = ref<KeywordCase>(DEFAULT_SETTINGS.keywordCase)
  const autoSave = ref(DEFAULT_SETTINGS.autoSave)
  const sqlSyntaxCheck = ref(DEFAULT_SETTINGS.sqlSyntaxCheck)
  const sqlSnippetSuggestions = ref(DEFAULT_SETTINGS.sqlSnippetSuggestions)

  // SQL 安全
  const dangerousSqlConfirm = ref<DangerousSqlConfirm>(DEFAULT_SETTINGS.dangerousSqlConfirm)
  const prodProtection = ref(DEFAULT_SETTINGS.prodProtection)

  // AI
  const aiDefaultProvider = ref(DEFAULT_SETTINGS.aiDefaultProvider)
  const aiStreaming = ref(DEFAULT_SETTINGS.aiStreaming)
  const aiShowCost = ref(DEFAULT_SETTINGS.aiShowCost)
  const aiTemperature = ref(DEFAULT_SETTINGS.aiTemperature)

  // 日期时间
  const dateTimeDisplayFormat = ref(DEFAULT_SETTINGS.dateTimeDisplayFormat)

  function applyEffective(effective: UiTheme) {
    theme.value = effective
    document.documentElement.setAttribute('data-theme', effective)
  }

  function applyTheme(value: UiThemeMode) {
    themeMode.value = value
    localStorage.setItem('ui.themeMode', value)
    applyEffective(value === 'auto' ? systemTheme() : value)
  }

  function applyLocale(value: AppLocale) {
    const next = normalizeLocale(value)
    locale.value = next
    localStorage.setItem('ui.locale', next)
    setI18nLocale(next)
  }

  function applyAccent(color: AccentColor) {
    accentColor.value = color
    if (color === 'blue') {
      document.documentElement.removeAttribute('data-accent')
    } else {
      document.documentElement.setAttribute('data-accent', color)
    }
  }

  function applyWallpaper(value: Wallpaper) {
    wallpaper.value = value
    if (value === 'none') {
      document.documentElement.removeAttribute('data-wallpaper')
    } else {
      document.documentElement.setAttribute('data-wallpaper', value)
    }
  }

  function applyWallpaperOpacity(value: number) {
    document.documentElement.style.setProperty('--wallpaper-opacity', `${value}%`)
  }

  function applyCustomWallpaper(base64: string) {
    if (base64) {
      document.documentElement.style.setProperty('--custom-wallpaper', `url("${base64}")`)
    } else {
      document.documentElement.style.removeProperty('--custom-wallpaper')
    }
  }

  function syncDensity(value: 'compact' | 'cozy') {
    document.documentElement.setAttribute('data-density', value)
  }

  function syncFontSize(value: number) {
    document.documentElement.style.setProperty('--ui-font-size', `${value}px`)
  }

  function syncAppearance() {
    syncDensity(density.value)
    syncFontSize(fontSize.value)
    applyWallpaper(wallpaper.value)
    applyWallpaperOpacity(wallpaperOpacity.value)
    applyCustomWallpaper(customWallpaper.value)
  }

  function handleSystemChange() {
    if (themeMode.value === 'auto') applyEffective(systemTheme())
  }

  function loadNum(key: string, min: number, max: number, fallback: number): number {
    const v = localStorage.getItem(key)
    if (v === null) return fallback
    const n = Number(v)
    if (Number.isNaN(n) || n < min || n > max) return fallback
    return n
  }
  function loadStr<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
    const v = localStorage.getItem(key)
    return allowed.includes(v as T) ? (v as T) : fallback
  }
  function loadBool(key: string, fallback: boolean): boolean {
    const v = localStorage.getItem(key)
    if (v === null) return fallback
    return v === 'true'
  }

  function applyFromJson(json: Record<string, any>) {
    locale.value = normalizeLocale(json.locale)
    if (SUPPORTED_THEME_MODES.includes(json.themeMode)) {
      themeMode.value = json.themeMode
    }
    if (json.accentColor) accentColor.value = json.accentColor
    if (SUPPORTED_WALLPAPERS.includes(json.wallpaper)) {
      wallpaper.value = json.wallpaper
    }
    if (typeof json.wallpaperOpacity === 'number') wallpaperOpacity.value = json.wallpaperOpacity
    if (SUPPORTED_DENSITIES.includes(json.density)) density.value = json.density
    if (typeof json.fontSize === 'number') fontSize.value = json.fontSize
    if (typeof json.queryTimeoutSec === 'number') queryTimeoutSec.value = json.queryTimeoutSec
    if (typeof json.resultRowLimit === 'number') resultRowLimit.value = json.resultRowLimit
    if (typeof json.autoCalculateTotalRows === 'boolean') autoCalculateTotalRows.value = json.autoCalculateTotalRows
    if (typeof json.maxResultRuns === 'number') maxResultRuns.value = json.maxResultRuns
    if (typeof json.autoCommit === 'boolean') autoCommit.value = json.autoCommit
    if (typeof json.sqlStopOnError === 'boolean') sqlStopOnError.value = json.sqlStopOnError
    if (json.editorTabSize === 2 || json.editorTabSize === 4) editorTabSize.value = json.editorTabSize
    if (SUPPORTED_KEYWORD_CASES.includes(json.keywordCase)) keywordCase.value = json.keywordCase
    if (typeof json.autoSave === 'boolean') autoSave.value = json.autoSave
    if (typeof json.sqlSyntaxCheck === 'boolean') sqlSyntaxCheck.value = json.sqlSyntaxCheck
    if (typeof json.sqlSnippetSuggestions === 'boolean') sqlSnippetSuggestions.value = json.sqlSnippetSuggestions
    if (SUPPORTED_DANGEROUS_SQL_POLICIES.includes(json.dangerousSqlConfirm)) dangerousSqlConfirm.value = json.dangerousSqlConfirm
    if (typeof json.prodProtection === 'boolean') prodProtection.value = json.prodProtection
    if (json.aiDefaultProvider) aiDefaultProvider.value = json.aiDefaultProvider
    if (typeof json.aiStreaming === 'boolean') aiStreaming.value = json.aiStreaming
    if (typeof json.aiShowCost === 'boolean') aiShowCost.value = json.aiShowCost
    if (typeof json.aiTemperature === 'number') aiTemperature.value = json.aiTemperature
    if (typeof json.dateTimeDisplayFormat === 'string') dateTimeDisplayFormat.value = json.dateTimeDisplayFormat
  }

  function buildJson(): Record<string, any> {
    return {
      locale: locale.value,
      themeMode: themeMode.value,
      accentColor: accentColor.value,
      wallpaper: wallpaper.value,
      wallpaperOpacity: wallpaperOpacity.value,
      density: density.value,
      fontSize: fontSize.value,
      queryTimeoutSec: queryTimeoutSec.value,
      resultRowLimit: resultRowLimit.value,
      autoCalculateTotalRows: autoCalculateTotalRows.value,
      maxResultRuns: maxResultRuns.value,
      autoCommit: autoCommit.value,
      sqlStopOnError: sqlStopOnError.value,
      editorTabSize: editorTabSize.value,
      keywordCase: keywordCase.value,
      autoSave: autoSave.value,
      sqlSyntaxCheck: sqlSyntaxCheck.value,
      sqlSnippetSuggestions: sqlSnippetSuggestions.value,
      dangerousSqlConfirm: dangerousSqlConfirm.value,
      prodProtection: prodProtection.value,
      aiDefaultProvider: aiDefaultProvider.value,
      aiStreaming: aiStreaming.value,
      aiShowCost: aiShowCost.value,
      aiTemperature: aiTemperature.value,
      dateTimeDisplayFormat: dateTimeDisplayFormat.value
    }
  }

  async function init() {
    // 自定义壁纸只保存在本机；无论后端设置是否可用都要恢复。
    try {
      customWallpaper.value = localStorage.getItem('ui.customWallpaper') || ''
    } catch {
      customWallpaper.value = ''
    }

    // Try load from backend first
    let loadedFromBackend = false
    try {
      const res = await getSettings('global')
      // request 拦截器已解包为 res.data（裸 JSON 字符串）；兼容旧 mock 的 { data } 形状
      const jsonStr = typeof res === 'string' ? res : ((res as any)?.data ?? '{}')
      const json = JSON.parse(jsonStr)
      if (Object.keys(json).length > 0) {
        applyFromJson(json)
        loadedFromBackend = true
      }
    } catch {
      // Backend unavailable, fallback to localStorage
    }

    // Fallback to localStorage if backend empty or failed
    if (!loadedFromBackend) {
      const savedMode = localStorage.getItem('ui.themeMode')
      const legacyTheme = localStorage.getItem('ui.theme')
      const initialMode: UiThemeMode =
        savedMode === 'dark' || savedMode === 'light' || savedMode === 'auto'
          ? savedMode
          : legacyTheme === 'dark' || legacyTheme === 'light'
            ? legacyTheme
            : DEFAULT_SETTINGS.themeMode

      density.value = loadStr('ui.density', SUPPORTED_DENSITIES, DEFAULT_SETTINGS.density)
      fontSize.value = loadNum('ui.fontSize', 12, 16, DEFAULT_SETTINGS.fontSize)
      wallpaper.value = loadStr<Wallpaper>('ui.wallpaper', SUPPORTED_WALLPAPERS, DEFAULT_SETTINGS.wallpaper)
      wallpaperOpacity.value = loadNum('ui.wallpaperOpacity', 50, 100, DEFAULT_SETTINGS.wallpaperOpacity)

      // 下限是 0（不超时），别改回 1：历史上填 0 会被判越界回落到默认 30s，
      // 于是「不超时」这个选项在设置页保存后自己失效了。
      queryTimeoutSec.value = loadNum(
        'ui.queryTimeoutSec',
        QUERY_TIMEOUT_SEC_MIN,
        QUERY_TIMEOUT_SEC_MAX,
        DEFAULT_SETTINGS.queryTimeoutSec
      )
      resultRowLimit.value = loadNum(
        'ui.resultRowLimit',
        RESULT_ROW_LIMIT_MIN,
        RESULT_ROW_LIMIT_MAX,
        DEFAULT_SETTINGS.resultRowLimit
      )
      autoCalculateTotalRows.value = loadBool(
        'ui.autoCalculateTotalRows',
        DEFAULT_SETTINGS.autoCalculateTotalRows
      )
      maxResultRuns.value = loadNum(
        'ui.maxResultRuns',
        MAX_RESULT_RUNS_MIN,
        MAX_RESULT_RUNS_MAX,
        DEFAULT_SETTINGS.maxResultRuns
      )
      autoCommit.value = loadBool('ui.autoCommit', DEFAULT_SETTINGS.autoCommit)
      sqlStopOnError.value = loadBool('ui.sqlStopOnError', DEFAULT_SETTINGS.sqlStopOnError)
      editorTabSize.value = loadNum('ui.editorTabSize', 2, 4, DEFAULT_SETTINGS.editorTabSize) === 4 ? 4 : 2
      keywordCase.value = loadStr<KeywordCase>('ui.keywordCase', SUPPORTED_KEYWORD_CASES, DEFAULT_SETTINGS.keywordCase)
      autoSave.value = loadBool('ui.autoSave', DEFAULT_SETTINGS.autoSave)
      sqlSyntaxCheck.value = loadBool('ui.sqlSyntaxCheck', DEFAULT_SETTINGS.sqlSyntaxCheck)
      sqlSnippetSuggestions.value = loadBool('ui.sqlSnippetSuggestions', DEFAULT_SETTINGS.sqlSnippetSuggestions)
      dangerousSqlConfirm.value = loadStr<DangerousSqlConfirm>(
        'ui.dangerousSqlConfirm',
        SUPPORTED_DANGEROUS_SQL_POLICIES,
        DEFAULT_SETTINGS.dangerousSqlConfirm
      )
      prodProtection.value = loadBool('ui.prodProtection', DEFAULT_SETTINGS.prodProtection)
      aiDefaultProvider.value = localStorage.getItem('ui.aiDefaultProvider') || DEFAULT_SETTINGS.aiDefaultProvider
      aiStreaming.value = loadBool('ui.aiStreaming', DEFAULT_SETTINGS.aiStreaming)
      aiShowCost.value = loadBool('ui.aiShowCost', DEFAULT_SETTINGS.aiShowCost)
      aiTemperature.value = loadNum('ui.aiTemperature', 0, 1, DEFAULT_SETTINGS.aiTemperature)

      applyLocale(loadStr<AppLocale>('ui.locale', ['zh-CN', 'en-US'] as const, DEFAULT_LOCALE))
      applyTheme(initialMode)
      applyAccent(loadStr<AccentColor>('ui.accentColor', SUPPORTED_ACCENT_COLORS, DEFAULT_SETTINGS.accentColor))
    } else {
      applyLocale(locale.value)
      applyTheme(themeMode.value)
      applyAccent(accentColor.value)
    }

    syncAppearance()

    if (mediaDark?.addEventListener) {
      mediaDark.addEventListener('change', handleSystemChange)
    } else if (mediaDark?.addListener) {
      mediaDark.addListener(handleSystemChange)
    }
  }

  // Backend save (debounced 500ms)
  const saveToBackend = debounce(async () => {
    try {
      await updateSettings(JSON.stringify(buildJson()), 'global')
    } catch {
      // Silently ignore backend save errors
    }
  }, 500)

  function saveToLocal(key: string, value: string) {
    localStorage.setItem(key, value)
  }

  watch(density, v => { saveToLocal('ui.density', v); syncDensity(v); saveToBackend() })
  watch(locale, v => { saveToLocal('ui.locale', v); setI18nLocale(v); saveToBackend() })
  watch(accentColor, v => { saveToLocal('ui.accentColor', v); saveToBackend() })
  watch(wallpaper, v => { saveToLocal('ui.wallpaper', v); applyWallpaper(v); saveToBackend() })
  watch(wallpaperOpacity, v => {
    saveToLocal('ui.wallpaperOpacity', String(v))
    applyWallpaperOpacity(v)
    saveToBackend()
  })
  watch(customWallpaper, v => {
    try {
      if (v) localStorage.setItem('ui.customWallpaper', v)
      else localStorage.removeItem('ui.customWallpaper')
    } catch {
      /* ignore quota errors */
    }
    applyCustomWallpaper(v)
  })
  watch(fontSize, v => { saveToLocal('ui.fontSize', String(v)); syncFontSize(v); saveToBackend() })
  watch(queryTimeoutSec, v => { saveToLocal('ui.queryTimeoutSec', String(v)); saveToBackend() })
  watch(resultRowLimit, v => { saveToLocal('ui.resultRowLimit', String(v)); saveToBackend() })
  watch(autoCalculateTotalRows, v => { saveToLocal('ui.autoCalculateTotalRows', String(v)); saveToBackend() })
  watch(maxResultRuns, v => { saveToLocal('ui.maxResultRuns', String(v)); saveToBackend() })
  watch(autoCommit, v => { saveToLocal('ui.autoCommit', String(v)); saveToBackend() })
  watch(sqlStopOnError, v => { saveToLocal('ui.sqlStopOnError', String(v)); saveToBackend() })
  watch(editorTabSize, v => { saveToLocal('ui.editorTabSize', String(v)); saveToBackend() })
  watch(keywordCase, v => { saveToLocal('ui.keywordCase', v); saveToBackend() })
  watch(autoSave, v => { saveToLocal('ui.autoSave', String(v)); saveToBackend() })
  watch(sqlSyntaxCheck, v => { saveToLocal('ui.sqlSyntaxCheck', String(v)); saveToBackend() })
  watch(sqlSnippetSuggestions, v => { saveToLocal('ui.sqlSnippetSuggestions', String(v)); saveToBackend() })
  watch(dangerousSqlConfirm, v => { saveToLocal('ui.dangerousSqlConfirm', v); saveToBackend() })
  watch(prodProtection, v => { saveToLocal('ui.prodProtection', String(v)); saveToBackend() })
  watch(aiDefaultProvider, v => { saveToLocal('ui.aiDefaultProvider', v); saveToBackend() })
  watch(aiStreaming, v => { saveToLocal('ui.aiStreaming', String(v)); saveToBackend() })
  watch(aiShowCost, v => { saveToLocal('ui.aiShowCost', String(v)); saveToBackend() })
  watch(aiTemperature, v => { saveToLocal('ui.aiTemperature', String(v)); saveToBackend() })
  watch(dateTimeDisplayFormat, v => { saveToLocal('ui.dateTimeDisplayFormat', v); saveToBackend() })

  return {
    locale,
    theme,
    themeMode,
    accentColor,
    wallpaper,
    wallpaperOpacity,
    customWallpaper,
    density,
    fontSize,
    queryTimeoutSec,
    resultRowLimit,
    autoCalculateTotalRows,
    maxResultRuns,
    autoCommit,
    sqlStopOnError,
    editorTabSize,
    keywordCase,
    autoSave,
    sqlSyntaxCheck,
    sqlSnippetSuggestions,
    dangerousSqlConfirm,
    prodProtection,
    aiDefaultProvider,
    aiStreaming,
    aiShowCost,
    aiTemperature,
    dateTimeDisplayFormat,
    init,
    applyLocale,
    applyTheme,
    applyAccent,
    applyWallpaper,
    applyWallpaperOpacity,
    applyCustomWallpaper
  }
})
