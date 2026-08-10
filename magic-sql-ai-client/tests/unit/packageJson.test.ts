import { describe, it, expect } from 'vitest'
import pkg from '../../package.json'

describe('package.json build config', () => {
  it('has valid build configuration', () => {
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(Number(pkg.version.split('.')[0])).toBeGreaterThanOrEqual(1)
    expect(pkg.description).toBeDefined()
    expect(pkg.author).toBeDefined()
    expect(pkg.homepage).toBeDefined()
    expect(pkg.build).toBeDefined()
    expect(pkg.build.appId).toBe('com.magicsqlai.app')
    expect(pkg.build.productName).toBe('MagicDB Studio')
    expect(pkg.build.directories?.output).toBe('dist-electron')
  })

  it('builds macOS for both Intel and Apple Silicon', () => {
    const macTargets = pkg.build.mac.target
    expect(macTargets).toHaveLength(1)
    expect(macTargets[0].target).toBe('dmg')
    expect(macTargets[0].arch).toContain('x64')
    expect(macTargets[0].arch).toContain('arm64')
  })

  it('builds Linux with AppImage, deb and rpm for x64', () => {
    const linuxTargets = pkg.build.linux.target
    const targetNames = linuxTargets.map((t: { target: string; arch: string[] }) => t.target)

    expect(targetNames).toContain('AppImage')
    expect(targetNames).toContain('deb')
    expect(targetNames).toContain('rpm')

    for (const target of linuxTargets) {
      expect(target.arch).toContain('x64')
    }
  })

  it('has Linux package metadata for deb/rpm', () => {
    expect(pkg.build.linux.category).toBeDefined()
    expect(pkg.build.linux.maintainer).toBeDefined()
    expect(pkg.build.linux.vendor).toBeDefined()
  })

  it('builds Windows with nsis and zip for x64', () => {
    const winTargets = pkg.build.win.target
    const targetNames = winTargets.map((target: { target: string; arch: string[] }) => target.target)

    expect(targetNames).toContain('nsis')
    expect(targetNames).toContain('zip')
    for (const target of winTargets) {
      expect(target.arch).toContain('x64')
    }
    expect(pkg.build.win.artifactName).toBe('Magic-DB-AI-Portable-${version}-win-${arch}.${ext}')
    expect(pkg.build.nsis.artifactName).toBe('Magic-DB-AI-Setup-${version}.${ext}')
  })

  it('configures an assisted, per-user and non-elevated NSIS installer', () => {
    const nsis = pkg.build.nsis
    expect(nsis).toBeDefined()
    // oneClick=false：启用辅助向导，用户可见并可改安装目录，不再静默装到默认盘
    expect(nsis.oneClick).toBe(false)
    // perMachine=false：默认当前用户安装（本身不隐藏范围页，靠 customInstallMode）
    expect(nsis.perMachine).toBe(false)
    // allowElevation=false：禁止从安装器提权，正常安装全程无 UAC
    expect(nsis.allowElevation).toBe(false)
    // 关闭 electron-builder 内置目录页，改由 installer.nsh 的自定义目录页处理根目录补全
    expect(nsis.allowToChangeInstallationDirectory).toBe(false)
    // packElevateHelper=false：不打包 elevate.exe（perMachine=false 下生效，需产物验证）
    expect(nsis.packElevateHelper).toBe(false)
    // runAfterFinish=false：安装完成后不自动启动
    expect(nsis.runAfterFinish).toBe(false)
    // deleteAppDataOnUninstall=false：卸载保留用户数据（真实数据在 ~/.magic-sql-ai）
    expect(nsis.deleteAppDataOnUninstall).toBe(false)
    // createDesktopShortcut=true：FRESH_INSTALL 策略，首装创建、升级不重复覆盖
    expect(nsis.createDesktopShortcut).toBe(true)
    // 创建开始菜单快捷方式
    expect(nsis.createStartMenuShortcut).toBe(true)
    // 注入自定义 include（customInstallMode 隐藏范围页 + 阶段二目录逻辑）
    expect(nsis.include).toBe('build/installer.nsh')
  })
})
