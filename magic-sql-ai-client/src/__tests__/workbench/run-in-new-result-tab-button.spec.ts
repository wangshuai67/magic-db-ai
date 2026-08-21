import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf8')

describe('Workbench SQL toolbar', () => {
  it('does not render the run-in-new-result-tab button', () => {
    expect(source).not.toContain('sql-ico-run-new-tab')
    expect(source).not.toContain('@click="runFromEditorInNewResultTab(\'all\')"')
    expect(source).not.toContain("translateOr('workbench.runInNewResultTab'")
  })

  it('keeps the adjacent run-all and stop actions', () => {
    expect(source).toContain('class="sql-action-btn sql-ico-run-all"')
    expect(source).toContain('@click="runFromEditor(\'all\')"')
    expect(source).toContain('class="sql-action-btn sql-action-stop sql-ico-stop"')
    expect(source).toContain('@click="stopExecution"')
  })
})
