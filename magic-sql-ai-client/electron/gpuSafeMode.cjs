'use strict'

const GPU_SAFE_MODE_SWITCH = '--disable-gpu'
const NON_FAILURE_REASONS = new Set(['clean-exit'])

function isGpuSafeModeRequested(argv = process.argv) {
  return Array.isArray(argv) && argv.includes(GPU_SAFE_MODE_SWITCH)
}

function enableGpuSafeMode(app, { argv = process.argv, log = console.warn } = {}) {
  if (!isGpuSafeModeRequested(argv)) return false
  app.disableHardwareAcceleration()
  log('[Graphics] GPU safe mode enabled; hardware acceleration is disabled')
  return true
}

function buildGpuSafeModeRelaunchArgs(argv = process.argv) {
  const args = Array.isArray(argv) ? argv.slice(1) : []
  if (!args.includes(GPU_SAFE_MODE_SWITCH)) args.push(GPU_SAFE_MODE_SWITCH)
  return args
}

function isGpuChildProcessFailure(details) {
  return Boolean(
    details
      && details.type === 'GPU'
      && !NON_FAILURE_REASONS.has(details.reason),
  )
}

module.exports = {
  GPU_SAFE_MODE_SWITCH,
  isGpuSafeModeRequested,
  enableGpuSafeMode,
  buildGpuSafeModeRelaunchArgs,
  isGpuChildProcessFailure,
}
