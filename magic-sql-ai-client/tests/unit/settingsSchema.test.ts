import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../../src/settings/settingsSchema'

describe('DEFAULT_SETTINGS', () => {
  it('uses the packaged first-run dark purple appearance', () => {
    expect(DEFAULT_SETTINGS.themeMode).toBe('dark')
    expect(DEFAULT_SETTINGS.accentColor).toBe('purple')
  })
})
