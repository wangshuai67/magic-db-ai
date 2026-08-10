import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(process.cwd(), 'electron/main.cjs'), 'utf8')
const start = source.indexOf('function startElectronApp()')
const end = source.indexOf('} // end startElectronApp', start)
const startupSource = source.slice(start, end)

describe('Electron startup critical path', () => {
  it('creates the splash BrowserWindow during a normal startup', () => {
    const retryLoop = startupSource.indexOf('for (;;)')
    expect(start).toBeGreaterThanOrEqual(0)
    expect(retryLoop).toBeGreaterThan(0)
    expect(startupSource.slice(0, retryLoop)).toContain('createSplashWindow()')
  })

  it('creates splash on retry when it does not already exist', () => {
    const retryStart = startupSource.indexOf("emitStartupState('retry-cleanup'")
    const retryEnd = startupSource.indexOf('    }\n\n    //', retryStart)
    const retrySource = startupSource.slice(retryStart, retryEnd)

    expect(retryStart).toBeGreaterThan(0)
    expect(retrySource).toContain('createSplashWindow()')
  })

  it('defers tray creation until after backend readiness', () => {
    const onSpawnedStart = startupSource.indexOf('const onSpawned = () => {')
    const retryLoop = startupSource.indexOf('for (;;)', onSpawnedStart)
    const onSpawnedSource = startupSource.slice(onSpawnedStart, retryLoop)
    const backendReady = startupSource.indexOf('startupGate?.markBackendReady()')
    const deferredTray = startupSource.indexOf('if (!tray && !isQuitting) createTray()')

    expect(onSpawnedSource).not.toContain('createTray()')
    expect(backendReady).toBeGreaterThan(0)
    expect(deferredTray).toBeGreaterThan(backendReady)
  })
})
