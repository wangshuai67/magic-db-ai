import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(process.cwd(), 'src/components/tools/ToolLauncherDialog.vue'), 'utf8')

describe('ToolLauncherDialog BI dashboard host wiring', () => {
  it('keeps template binding, dialog state, and live tool key synchronized', () => {
    expect(source).toContain('v-model="toolDialogs.biDashboard"')
    expect(source).toContain('biDashboard: false')
    expect(source).toMatch(/LIVE_TOOL_KEYS[\s\S]*['"]biDashboard['"]/)
    expect(source).toContain("import BiDashboard from './BiDashboard.vue'")
  })
})
