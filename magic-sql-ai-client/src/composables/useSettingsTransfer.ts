import { nextTick } from 'vue'
import { updateSettings, getSqlSafetySettings, updateSqlSafetySettings, getRuntimeSettings, updateRuntimeSettings } from '../api/settings'
import { type AccentColor, type DangerousSqlConfirm, type KeywordCase, type UiThemeMode, type Wallpaper } from '../stores/ui'
import { useUiStore } from '../stores/ui'
import { useShortcutStore } from '../stores/shortcuts'
import type { AppLocale } from '../i18n'
import {
  DEFAULT_SETTINGS,
  MAX_RESULT_RUNS_MAX,
  MAX_RESULT_RUNS_MIN,
  QUERY_TIMEOUT_SEC_MAX,
  QUERY_TIMEOUT_SEC_MIN,
  RESULT_ROW_LIMIT_MAX,
  RESULT_ROW_LIMIT_MIN,
  SUPPORTED_ACCENT_COLORS,
  SUPPORTED_DANGEROUS_SQL_POLICIES,
  SUPPORTED_DENSITIES,
  SUPPORTED_KEYWORD_CASES,
  SUPPORTED_THEME_MODES,
  SUPPORTED_WALLPAPERS,
  parseBoolSetting,
  parseNumberSetting,
  pickString
} from '../settings/settingsSchema'

export function useSettingsTransfer() {
  const ui = useUiStore()
  const shortcutStore = useShortcutStore()

  async function exportSettingsSnapshot(): Promise<Record<string, string>> {
    const snapshot: Record<string, string> = {
      'ui.locale': ui.locale,
      'ui.themeMode': ui.themeMode,
      'ui.theme': ui.theme,
      'ui.accentColor': ui.accentColor,
      'ui.density': ui.density,
      'ui.fontSize': String(ui.fontSize),
      'ui.wallpaper': ui.wallpaper,
      'ui.wallpaperOpacity': String(ui.wallpaperOpacity),
      'ui.customWallpaper': ui.customWallpaper,
      'ui.queryTimeoutSec': String(ui.queryTimeoutSec),
      'ui.resultRowLimit': String(ui.resultRowLimit),
      'ui.autoCalculateTotalRows': String(ui.autoCalculateTotalRows),
      'ui.maxResultRuns': String(ui.maxResultRuns),
      'ui.autoCommit': String(ui.autoCommit),
      'ui.sqlStopOnError': String(ui.sqlStopOnError),
      'ui.editorTabSize': String(ui.editorTabSize),
      'ui.keywordCase': ui.keywordCase,
      'ui.autoSave': String(ui.autoSave),
      'ui.sqlSyntaxCheck': String(ui.sqlSyntaxCheck),
      'ui.sqlSnippetSuggestions': String(ui.sqlSnippetSuggestions),
      'ui.dangerousSqlConfirm': ui.dangerousSqlConfirm,
      'ui.prodProtection': String(ui.prodProtection),
      'ui.aiDefaultProvider': ui.aiDefaultProvider,
      'ui.aiStreaming': String(ui.aiStreaming),
      'ui.aiShowCost': String(ui.aiShowCost),
      'ui.aiTemperature': String(ui.aiTemperature),
      'shortcuts.overrides': JSON.stringify(shortcutStore.overrides)
    }

    // 导出 SQL 安全配置
    try {
      const safetyRes = await getSqlSafetySettings()
      const safety = (safetyRes as any)?.data ?? safetyRes
      snapshot['sqlSafety.guardEnabled'] = String(safety.guardEnabled ?? false)
      snapshot['sqlSafety.readOnlyDefault'] = String(safety.readOnlyDefault ?? false)
    } catch {
      // SQL 安全配置读取失败，跳过
    }

    // 导出运行时配置
    try {
      const runtimeRes = await getRuntimeSettings()
      const runtime = (runtimeRes as any)?.data ?? runtimeRes
      snapshot['runtime.backendMaxHeapMode'] = runtime.settings?.backendMaxHeapMode ?? 'auto'
      snapshot['runtime.backendMaxHeapMb'] = String(runtime.settings?.backendMaxHeapMb ?? '')
    } catch {
      // 运行时配置读取失败，跳过
    }

    return snapshot
  }

  function backendSettingsSnapshot(): Record<string, unknown> {
    return {
      locale: ui.locale,
      themeMode: ui.themeMode,
      accentColor: ui.accentColor,
      wallpaper: ui.wallpaper,
      wallpaperOpacity: ui.wallpaperOpacity,
      density: ui.density,
      fontSize: ui.fontSize,
      queryTimeoutSec: ui.queryTimeoutSec,
      resultRowLimit: ui.resultRowLimit,
      autoCalculateTotalRows: ui.autoCalculateTotalRows,
      maxResultRuns: ui.maxResultRuns,
      autoCommit: ui.autoCommit,
      sqlStopOnError: ui.sqlStopOnError,
      editorTabSize: ui.editorTabSize,
      keywordCase: ui.keywordCase,
      autoSave: ui.autoSave,
      sqlSyntaxCheck: ui.sqlSyntaxCheck,
      sqlSnippetSuggestions: ui.sqlSnippetSuggestions,
      dangerousSqlConfirm: ui.dangerousSqlConfirm,
      prodProtection: ui.prodProtection,
      aiDefaultProvider: ui.aiDefaultProvider,
      aiStreaming: ui.aiStreaming,
      aiShowCost: ui.aiShowCost,
      aiTemperature: ui.aiTemperature
    }
  }

  async function persistCurrentSettings() {
    await Promise.all([
      updateSettings(JSON.stringify(backendSettingsSnapshot()), 'global'),
      updateSettings(JSON.stringify(shortcutStore.overrides), 'shortcuts')
    ])
  }

  async function applyImportedSettings(settings: Record<string, unknown>) {
    const has = (key: string) => Object.prototype.hasOwnProperty.call(settings, key)
    const read = (key: string) => settings[key]

    if (has('ui.locale')) {
      const locale = pickString<AppLocale>(read('ui.locale'), ['zh-CN', 'en-US'])
      if (locale) ui.applyLocale(locale)
    }
    if (has('ui.themeMode')) {
      const themeMode = pickString<UiThemeMode>(read('ui.themeMode'), SUPPORTED_THEME_MODES)
      if (themeMode) ui.applyTheme(themeMode)
    }
    if (has('ui.accentColor')) {
      const accent = pickString<AccentColor>(read('ui.accentColor'), SUPPORTED_ACCENT_COLORS)
      if (accent) ui.applyAccent(accent)
    }
    if (has('ui.density')) {
      const density = pickString<typeof SUPPORTED_DENSITIES[number]>(read('ui.density'), SUPPORTED_DENSITIES)
      if (density) ui.density = density
    }
    if (has('ui.fontSize')) {
      const fontSize = parseNumberSetting(read('ui.fontSize'), 12, 16)
      if (fontSize !== null) ui.fontSize = fontSize
    }
    if (has('ui.customWallpaper')) {
      ui.customWallpaper = String(read('ui.customWallpaper') ?? '')
    }
    if (has('ui.wallpaperOpacity')) {
      const opacity = parseNumberSetting(read('ui.wallpaperOpacity'), 50, 100)
      if (opacity !== null) {
        ui.wallpaperOpacity = opacity
        ui.applyWallpaperOpacity(opacity)
      }
    }
    if (has('ui.wallpaper')) {
      const wallpaper = pickString<Wallpaper>(read('ui.wallpaper'), SUPPORTED_WALLPAPERS)
      if (wallpaper) ui.applyWallpaper(wallpaper)
    }
    if (has('ui.queryTimeoutSec')) {
      // 允许 0（不超时）；下限写 1 会让导入一份「不超时」的配置静默失效
      const timeout = parseNumberSetting(read('ui.queryTimeoutSec'), QUERY_TIMEOUT_SEC_MIN, QUERY_TIMEOUT_SEC_MAX)
      if (timeout !== null) ui.queryTimeoutSec = timeout
    }
    if (has('ui.resultRowLimit')) {
      const rowLimit = parseNumberSetting(read('ui.resultRowLimit'), RESULT_ROW_LIMIT_MIN, RESULT_ROW_LIMIT_MAX)
      if (rowLimit !== null) ui.resultRowLimit = rowLimit
    }
    if (has('ui.autoCalculateTotalRows')) {
      const autoTotal = parseBoolSetting(read('ui.autoCalculateTotalRows'))
      if (autoTotal !== null) ui.autoCalculateTotalRows = autoTotal
    }
    if (has('ui.maxResultRuns')) {
      const runs = parseNumberSetting(read('ui.maxResultRuns'), MAX_RESULT_RUNS_MIN, MAX_RESULT_RUNS_MAX)
      if (runs !== null) ui.maxResultRuns = runs
    }
    if (has('ui.autoCommit')) {
      const autoCommit = parseBoolSetting(read('ui.autoCommit'))
      if (autoCommit !== null) ui.autoCommit = autoCommit
    }
    if (has('ui.sqlStopOnError')) {
      const stopOnError = parseBoolSetting(read('ui.sqlStopOnError'))
      if (stopOnError !== null) ui.sqlStopOnError = stopOnError
    }
    if (has('ui.editorTabSize')) {
      const tabSize = parseNumberSetting(read('ui.editorTabSize'), 2, 4)
      if (tabSize !== null) ui.editorTabSize = tabSize === 4 ? 4 : 2
    }
    if (has('ui.keywordCase')) {
      const keywordCase = pickString<KeywordCase>(read('ui.keywordCase'), SUPPORTED_KEYWORD_CASES)
      if (keywordCase) ui.keywordCase = keywordCase
    }
    if (has('ui.autoSave')) {
      const autoSave = parseBoolSetting(read('ui.autoSave'))
      if (autoSave !== null) ui.autoSave = autoSave
    }
    if (has('ui.sqlSyntaxCheck')) {
      const sqlSyntaxCheck = parseBoolSetting(read('ui.sqlSyntaxCheck'))
      if (sqlSyntaxCheck !== null) ui.sqlSyntaxCheck = sqlSyntaxCheck
    }
    if (has('ui.sqlSnippetSuggestions')) {
      const sqlSnippetSuggestions = parseBoolSetting(read('ui.sqlSnippetSuggestions'))
      if (sqlSnippetSuggestions !== null) ui.sqlSnippetSuggestions = sqlSnippetSuggestions
    }
    if (has('ui.dangerousSqlConfirm')) {
      const policy = pickString<DangerousSqlConfirm>(read('ui.dangerousSqlConfirm'), SUPPORTED_DANGEROUS_SQL_POLICIES)
      if (policy) ui.dangerousSqlConfirm = policy
    }
    if (has('ui.prodProtection')) {
      const prodProtection = parseBoolSetting(read('ui.prodProtection'))
      if (prodProtection !== null) ui.prodProtection = prodProtection
    }
    if (has('ui.aiDefaultProvider')) ui.aiDefaultProvider = String(read('ui.aiDefaultProvider') || DEFAULT_SETTINGS.aiDefaultProvider)
    if (has('ui.aiStreaming')) {
      const streaming = parseBoolSetting(read('ui.aiStreaming'))
      if (streaming !== null) ui.aiStreaming = streaming
    }
    if (has('ui.aiShowCost')) {
      const showCost = parseBoolSetting(read('ui.aiShowCost'))
      if (showCost !== null) ui.aiShowCost = showCost
    }
    if (has('ui.aiTemperature')) {
      const temperature = parseNumberSetting(read('ui.aiTemperature'), 0, 1)
      if (temperature !== null) ui.aiTemperature = temperature
    }
    if (has('shortcuts.overrides')) {
      const raw = read('shortcuts.overrides')
      const parsed = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw
      shortcutStore.resetAll()
      if (parsed && typeof parsed === 'object') {
        for (const [id, binding] of Object.entries(parsed as Record<string, any>)) {
          if (binding && typeof binding.key === 'string') shortcutStore.setBinding(id, binding)
        }
      }
    }

    // 导入 SQL 安全配置
    if (has('sqlSafety.guardEnabled') || has('sqlSafety.readOnlyDefault')) {
      try {
        const guardEnabled = has('sqlSafety.guardEnabled') ? parseBoolSetting(read('sqlSafety.guardEnabled')) : undefined
        const readOnlyDefault = has('sqlSafety.readOnlyDefault') ? parseBoolSetting(read('sqlSafety.readOnlyDefault')) : undefined
        const body: any = {}
        if (guardEnabled !== null && guardEnabled !== undefined) body.guardEnabled = guardEnabled
        if (readOnlyDefault !== null && readOnlyDefault !== undefined) body.readOnlyDefault = readOnlyDefault
        if (Object.keys(body).length > 0) {
          await updateSqlSafetySettings(body)
        }
      } catch {
        // SQL 安全配置导入失败，继续
      }
    }

    // 导入运行时配置
    if (has('runtime.backendMaxHeapMode') || has('runtime.backendMaxHeapMb')) {
      try {
        const mode = String(read('runtime.backendMaxHeapMode') || 'auto')
        const heapMbRaw = read('runtime.backendMaxHeapMb')
        const heapMb = heapMbRaw && String(heapMbRaw).trim() !== '' ? Number(heapMbRaw) : null
        await updateRuntimeSettings({
          backendMaxHeapMode: mode as any,
          backendMaxHeapMb: heapMb
        })
      } catch {
        // 运行时配置导入失败，继续
      }
    }
  }

  function applyDefaultSettings() {
    ui.applyLocale(DEFAULT_SETTINGS.locale)
    ui.applyTheme(DEFAULT_SETTINGS.themeMode)
    ui.applyAccent(DEFAULT_SETTINGS.accentColor)
    ui.customWallpaper = ''
    ui.wallpaperOpacity = DEFAULT_SETTINGS.wallpaperOpacity
    ui.applyWallpaperOpacity(DEFAULT_SETTINGS.wallpaperOpacity)
    ui.applyWallpaper(DEFAULT_SETTINGS.wallpaper)
    ui.density = DEFAULT_SETTINGS.density
    ui.fontSize = DEFAULT_SETTINGS.fontSize
    ui.queryTimeoutSec = DEFAULT_SETTINGS.queryTimeoutSec
    ui.resultRowLimit = DEFAULT_SETTINGS.resultRowLimit
    ui.autoCalculateTotalRows = DEFAULT_SETTINGS.autoCalculateTotalRows
    ui.maxResultRuns = DEFAULT_SETTINGS.maxResultRuns
    ui.autoCommit = DEFAULT_SETTINGS.autoCommit
    ui.sqlStopOnError = DEFAULT_SETTINGS.sqlStopOnError
    ui.editorTabSize = DEFAULT_SETTINGS.editorTabSize
    ui.keywordCase = DEFAULT_SETTINGS.keywordCase
    ui.autoSave = DEFAULT_SETTINGS.autoSave
    ui.sqlSyntaxCheck = DEFAULT_SETTINGS.sqlSyntaxCheck
    ui.sqlSnippetSuggestions = DEFAULT_SETTINGS.sqlSnippetSuggestions
    ui.dangerousSqlConfirm = DEFAULT_SETTINGS.dangerousSqlConfirm
    ui.prodProtection = DEFAULT_SETTINGS.prodProtection
    ui.aiDefaultProvider = DEFAULT_SETTINGS.aiDefaultProvider
    ui.aiStreaming = DEFAULT_SETTINGS.aiStreaming
    ui.aiShowCost = DEFAULT_SETTINGS.aiShowCost
    ui.aiTemperature = DEFAULT_SETTINGS.aiTemperature
  }

  async function applyAndPersistImportedSettings(settings: Record<string, unknown>) {
    await applyImportedSettings(settings)
    await nextTick()
    await persistCurrentSettings()
  }

  async function resetToDefaultsAndPersist() {
    // 先写入默认值到 localStorage，再应用默认值。这样即使 ui store 当前值
    // 已是默认值、watch 不触发，localStorage 中也不会残留非默认值。
    const defaults: Record<string, string> = {
      'ui.locale': DEFAULT_SETTINGS.locale,
      'ui.themeMode': DEFAULT_SETTINGS.themeMode,
      'ui.theme': DEFAULT_SETTINGS.themeMode,
      'ui.accentColor': DEFAULT_SETTINGS.accentColor,
      'ui.density': DEFAULT_SETTINGS.density,
      'ui.fontSize': String(DEFAULT_SETTINGS.fontSize),
      'ui.wallpaper': DEFAULT_SETTINGS.wallpaper,
      'ui.wallpaperOpacity': String(DEFAULT_SETTINGS.wallpaperOpacity),
      'ui.queryTimeoutSec': String(DEFAULT_SETTINGS.queryTimeoutSec),
      'ui.resultRowLimit': String(DEFAULT_SETTINGS.resultRowLimit),
      'ui.autoCalculateTotalRows': String(DEFAULT_SETTINGS.autoCalculateTotalRows),
      'ui.maxResultRuns': String(DEFAULT_SETTINGS.maxResultRuns),
      'ui.autoCommit': String(DEFAULT_SETTINGS.autoCommit),
      'ui.sqlStopOnError': String(DEFAULT_SETTINGS.sqlStopOnError),
      'ui.editorTabSize': String(DEFAULT_SETTINGS.editorTabSize),
      'ui.keywordCase': DEFAULT_SETTINGS.keywordCase,
      'ui.autoSave': String(DEFAULT_SETTINGS.autoSave),
      'ui.sqlSyntaxCheck': String(DEFAULT_SETTINGS.sqlSyntaxCheck),
      'ui.sqlSnippetSuggestions': String(DEFAULT_SETTINGS.sqlSnippetSuggestions),
      'ui.dangerousSqlConfirm': DEFAULT_SETTINGS.dangerousSqlConfirm,
      'ui.prodProtection': String(DEFAULT_SETTINGS.prodProtection),
      'ui.aiDefaultProvider': DEFAULT_SETTINGS.aiDefaultProvider,
      'ui.aiStreaming': String(DEFAULT_SETTINGS.aiStreaming),
      'ui.aiShowCost': String(DEFAULT_SETTINGS.aiShowCost),
      'ui.aiTemperature': String(DEFAULT_SETTINGS.aiTemperature)
    }
    localStorage.removeItem('ui.customWallpaper')
    for (const [key, value] of Object.entries(defaults)) {
      localStorage.setItem(key, value)
    }
    applyDefaultSettings()
    shortcutStore.resetAll()

    // 重置 SQL 安全配置到默认值（false/false）
    try {
      await updateSqlSafetySettings({ guardEnabled: false, readOnlyDefault: false })
    } catch {
      // SQL 安全配置重置失败，继续
    }

    // 重置运行时配置到默认值（auto）
    try {
      await updateRuntimeSettings({ backendMaxHeapMode: 'auto', backendMaxHeapMb: null })
    } catch {
      // 运行时配置重置失败，继续
    }

    await nextTick()
    await persistCurrentSettings()
  }

  return {
    exportSettingsSnapshot,
    applyAndPersistImportedSettings,
    resetToDefaultsAndPersist
  }
}
