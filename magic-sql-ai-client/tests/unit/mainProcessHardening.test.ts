import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

// main.cjs 是 Electron 主进程入口，无法在 vitest 中直接 require（会启动整个应用）。
// 这里对源码做结构化断言，精确锁定三项启动加固行为不回归：
//   1. spawn java 必须带 windowsHide（否则打包版启动弹出黑色控制台窗口）
//   2. 后端必须绑 127.0.0.1（否则含 SQL 执行能力的 API 暴露给整个局域网）
//   3. isDev 只依据 app.isPackaged（不受用户环境 NODE_ENV 影响）

const mainCjsPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../electron/main.cjs',
)
const source = readFileSync(mainCjsPath, 'utf8')
const runtimePathsSource = readFileSync(
  path.resolve(path.dirname(mainCjsPath), 'runtimePaths.cjs'),
  'utf8',
)
const datasourceSecretSource = readFileSync(
  path.resolve(path.dirname(mainCjsPath), 'datasourceSecret.cjs'),
  'utf8',
)

describe('main.cjs 后端启动加固', () => {
  it('spawn java 子进程设置 windowsHide: true（避免 conhost 黑窗）', () => {
    // 定位 startBackend 中 spawn(javaPath, ...) 的调用块
    const spawnBlock = source.match(/spawn\(javaPath,[\s\S]{0,1200}?\}\)/)
    expect(spawnBlock, '未找到 spawn(javaPath, ...) 调用').not.toBeNull()
    expect(spawnBlock![0]).toMatch(/windowsHide:\s*true/)
  })

  it('后端启动参数包含 --server.address=127.0.0.1（只绑回环地址）', () => {
    expect(source).toContain('`--server.address=127.0.0.1`')
    // 且必须与 --server.port 同处一个 args 数组（即真正传给 JVM）
    const argsBlock = source.match(/const args = \[[\s\S]*?\]/)
    expect(argsBlock, '未找到后端启动 args 数组').not.toBeNull()
    expect(argsBlock![0]).toContain('--server.address=127.0.0.1')
    expect(argsBlock![0]).toContain('--server.port=')
  })

  it('isDev 只依据 app.isPackaged，不读取 NODE_ENV', () => {
    const isDevLine = source.match(/const isDev = .+/)
    expect(isDevLine, '未找到 isDev 定义').not.toBeNull()
    expect(isDevLine![0]).toContain('app.isPackaged')
    expect(isDevLine![0]).not.toContain('NODE_ENV')
  })

  it('开发模式后端 cwd 使用外置 runtime 路径，而不是服务端源码目录', () => {
    const workingDirectoryBlock = source.match(/function getBackendWorkingDirectory\(\) \{[\s\S]*?\n\}/)
    expect(workingDirectoryBlock, '未找到 getBackendWorkingDirectory').not.toBeNull()
    expect(workingDirectoryBlock![0]).toContain('runtimePaths.backendWorkDir')
    expect(workingDirectoryBlock![0]).not.toContain('magic-sql-ai-server')
  })

  it('spawn 后端时传递六个统一运行目录变量', () => {
    const spawnBlock = source.match(/spawn\(javaPath,[\s\S]{0,1400}?\n\s*\}\)/)
    expect(spawnBlock, '未找到 spawn(javaPath, ...) 调用').not.toBeNull()
    expect(spawnBlock![0]).toContain('buildBackendDirectoryEnv(runtimePaths)')
    for (const variable of [
      'MAGIC_SQL_AI_HOME',
      'MAGIC_SQL_AI_DATA_DIR',
      'MAGIC_SQL_AI_LOG_DIR',
      'MAGIC_SQL_AI_BACKUP_DIR',
      'MAGIC_SQL_AI_EXPORT_DIR',
      'MAGIC_SQL_AI_DRIVER_DIR',
    ]) {
      expect(runtimePathsSource).toContain(variable)
    }
  })

  it('resolves and injects a persisted data source secret without a source fallback', () => {
    expect(source).toContain('resolveDataSourceSecret({')
    expect(source).toContain('MAGIC_SQL_AI_DATASOURCE_SECRET: datasourceSecret')
    expect(datasourceSecretSource).toContain("randomBytes(32).toString('base64url')")
    expect(datasourceSecretSource).toContain("path.join(userDataDir, 'runtime', SECRET_FILE_NAME)")
    expect(datasourceSecretSource).not.toContain('magic-sql-ai-local-dev-secret')
    expect(datasourceSecretSource).not.toContain('magic-sql-ai-electron-secret')
  })

  it('prefers authenticated graceful backend shutdown on quit', () => {
    expect(source).toContain('/api/system/shutdown')
    expect(source).toContain('X-Magic-Startup-Token')
    expect(source).toContain('requestBackendShutdown(backendPort, startupToken)')
    expect(source).toContain('waitForProcessExit(childProcess)')
  })

  it('keeps Windows taskkill as the graceful shutdown fallback', () => {
    expect(source).toContain("execFile('taskkill'")
    expect(source).toContain("['/pid', String(pid), '/T', '/F']")
    expect(source).toContain('Graceful shutdown unavailable or timed out')
  })

})
