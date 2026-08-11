export interface UiLegibilityState {
  bodyFontFamily?: string
  cjkFallbackDeclared?: boolean
  bundledCjkFontFaceCount?: number
  cjkGlyphSample?: string
  cjkGlyphInkPixels?: number[]
  cjkGlyphUniqueSignatures?: number
  cjkGlyphMaxDuplicateCount?: number
  visibleCjkTextNodeCount?: number
  visibleCjkGlyphCount?: number
  visibleCjkMissingFallbackSamples?: Array<Record<string, unknown>>
  visibleCjkTofuSamples?: Array<Record<string, unknown>>
  [key: string]: unknown
}

export function validateUiLegibility(uiState: UiLegibilityState | null | undefined): void
export function resolveDefaultExecutable(options?: Record<string, unknown>): string
export function validateAuthenticationResult(result: Record<string, unknown>): void
export function validateBackendResult(result: Record<string, unknown> | null | undefined): void
export function validateMainWindowState(result: Record<string, unknown>): void
export function validateSmokeQueryResult(result: Record<string, unknown> | null | undefined): void
export function validateCloseResult(result: Record<string, unknown>): void
export function runInstalledElectronSmoke(): Promise<Record<string, unknown>>
export function isDirectExecution(entryPath?: string): boolean
