import { describe, expect, it, vi } from 'vitest'
// @ts-expect-error CommonJS Electron module has no declaration file
import { GPU_SAFE_MODE_SWITCH, buildGpuSafeModeRelaunchArgs, enableGpuSafeMode, isGpuChildProcessFailure, isGpuSafeModeRequested } from '../../../electron/gpuSafeMode.cjs'

describe('Electron GPU safe mode', () => {
  it('disables hardware acceleration only when the safe-mode switch is present', () => {
    const disableHardwareAcceleration = vi.fn()
    const log = vi.fn()

    expect(enableGpuSafeMode({ disableHardwareAcceleration }, { argv: ['app.exe'], log })).toBe(false)
    expect(disableHardwareAcceleration).not.toHaveBeenCalled()

    expect(enableGpuSafeMode(
      { disableHardwareAcceleration },
      { argv: ['app.exe', GPU_SAFE_MODE_SWITCH], log },
    )).toBe(true)
    expect(disableHardwareAcceleration).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('hardware acceleration is disabled'))
  })

  it('builds relaunch arguments without losing existing app arguments or duplicating the switch', () => {
    const first = buildGpuSafeModeRelaunchArgs(['electron.exe', '.', '--inspect=9229'])
    expect(first).toEqual(['.', '--inspect=9229', GPU_SAFE_MODE_SWITCH])

    const second = buildGpuSafeModeRelaunchArgs(['MagicDB Studio.exe', GPU_SAFE_MODE_SWITCH])
    expect(second).toEqual([GPU_SAFE_MODE_SWITCH])
    expect(isGpuSafeModeRequested(['MagicDB Studio.exe', GPU_SAFE_MODE_SWITCH])).toBe(true)
  })

  it('escalates only abnormal GPU child-process exits', () => {
    expect(isGpuChildProcessFailure({ type: 'GPU', reason: 'crashed', exitCode: 1 })).toBe(true)
    expect(isGpuChildProcessFailure({ type: 'GPU', reason: 'clean-exit', exitCode: 0 })).toBe(false)
    expect(isGpuChildProcessFailure({ type: 'Utility', reason: 'crashed', exitCode: 1 })).toBe(false)
  })
})
