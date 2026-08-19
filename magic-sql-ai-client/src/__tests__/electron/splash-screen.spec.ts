import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const splashHtml = readFileSync(resolve(process.cwd(), 'electron/splash.html'), 'utf8')
const splashPreload = readFileSync(resolve(process.cwd(), 'electron/splash-preload.cjs'), 'utf8')
const mainSource = readFileSync(resolve(process.cwd(), 'electron/main.cjs'), 'utf8')

function emittedStages() {
  const stages = new Set()
  for (const match of mainSource.matchAll(/emitStartupState\('([^']+)'/g)) {
    stages.add(match[1])
  }
  return [...stages]
}

describe('splash screen (traditional tech-style)', () => {
  it('renders a progress bar, percentage and stage label instead of the old skeleton layout', () => {
    expect(splashHtml).toContain('id="progress-fill"')
    expect(splashHtml).toContain('id="progress-percent"')
    expect(splashHtml).toContain('id="stage-label"')
    // 旧的骨架屏布局必须移除
    expect(splashHtml).not.toContain('class="shell"')
    expect(splashHtml).not.toContain('nav-dot')
    expect(splashHtml).not.toContain('code-line')
  })

  it('uses the packaged transparent RGBA app logo instead of an opaque white-canvas logo', () => {
    const logoPath = resolve(process.cwd(), 'electron/assets/logo.png')
    const logoPng = readFileSync(logoPath)

    expect(splashHtml).toContain('<img src="./assets/logo.png" alt="MagicDB Studio">')
    expect(splashHtml).not.toContain('logo2.png')
    expect(logoPng.subarray(1, 4).toString('ascii')).toBe('PNG')
    // PNG IHDR color type 6 = truecolor with an alpha channel.
    expect(logoPng[25]).toBe(6)
  })

  it('maps every startup stage emitted by the main process to progress and a Chinese label', () => {
    const stages = emittedStages()
    expect(stages.length).toBeGreaterThan(0)
    for (const stage of stages) {
      expect(splashHtml).toContain(`'${stage}':`)
    }
    // 进度映射与中文说明一一对应
    const progressBlock = splashHtml.slice(
      splashHtml.indexOf('STAGE_PROGRESS'),
      splashHtml.indexOf('STAGE_LABELS'),
    )
    const labelBlock = splashHtml.slice(splashHtml.indexOf('STAGE_LABELS'))
    for (const stage of stages) {
      expect(progressBlock).toContain(`'${stage}':`)
      expect(labelBlock).toContain(`'${stage}':`)
    }
  })

  it('keeps the failure actions wired to the startupSplash bridge', () => {
    for (const id of ['retry-startup', 'reset-local-data', 'open-log', 'open-install', 'exit-app']) {
      expect(splashHtml).toContain(`id="${id}"`)
    }
    for (const api of ['onState', 'retry', 'resetLocalData', 'openLogDir', 'openInstallDir', 'exit']) {
      expect(splashHtml).toContain(`startupSplash.${api}`)
    }
    expect(splashPreload).toContain("resetLocalData: () => ipcRenderer.invoke('startup:resetLocalData')")
    expect(splashHtml).toContain('id="startup-error"')
  })

  it('shows reset only for the controlled error and disables every splash action during recovery', () => {
    expect(splashHtml).toContain("state.errorCode === 'DATASOURCE_SECRET_MIGRATION_REQUIRED'")
    expect(splashHtml).toContain("document.body.classList.toggle('datasource-secret-recovery', canResetLocalData)")
    expect(splashHtml).toContain('#reset-local-data { display: none; }')
    expect(splashHtml).toContain("const actionButtons = [...document.querySelectorAll('#startup-actions button')]")
    expect(splashHtml).toContain('for (const button of actionButtons) button.disabled = disabled')

    const clickStart = splashHtml.indexOf("resetLocalDataButton.addEventListener('click'")
    const invoke = splashHtml.indexOf('await window.startupSplash.resetLocalData()', clickStart)
    const disable = splashHtml.lastIndexOf('setRecoveryActionsDisabled(true)', invoke)
    const enable = splashHtml.indexOf('setRecoveryActionsDisabled(false)', invoke)
    expect(disable).toBeGreaterThan(clickStart)
    expect(invoke).toBeGreaterThan(disable)
    expect(enable).toBeGreaterThan(invoke)
  })

  it('creates a small centered non-resizable splash window with the app version', () => {
    const start = mainSource.indexOf('function createSplashWindow()')
    const end = mainSource.indexOf('function closeSplashWindow()', start)
    const block = mainSource.slice(start, end)
    expect(block).toContain('width: 620')
    expect(block).toContain('height: 400')
    expect(block).toContain('resizable: false')
    expect(block).toContain('center: true')
    expect(block).toContain('query: { v: app.getVersion() }')
  })

  it('keeps the splash visible until the startup gate fires (window + backend ready)', () => {
    // ready-to-show 只标记 windowReady，不得提前关启动页或显示主窗口
    const readyStart = mainSource.indexOf("mainWindow.once('ready-to-show'")
    const readyBlock = mainSource.slice(readyStart, readyStart + 400)
    expect(readyBlock).toContain('startupGate?.markWindowReady()')
    expect(readyBlock).not.toContain('closeSplashWindow()')
    expect(readyBlock).not.toContain('mainWindow.show()')

    // 闸门回调统一关闭启动页并显示主窗口
    const gateStart = mainSource.indexOf('createStartupGate(() => {')
    const gateBlock = mainSource.slice(gateStart, gateStart + 400)
    expect(gateBlock).toContain('closeSplashWindow()')
    expect(gateBlock).toContain('mainWindow.show()')
  })
})
