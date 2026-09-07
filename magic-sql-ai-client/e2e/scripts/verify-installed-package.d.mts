export interface WindowsPackagePaths {
  installerPath: string
  installDir: string
  profileDir: string
  artifactDir: string
  executablePath: string
  uninstallerPath: string
  desktopShortcut: string
  startMenuShortcut: string
  root: string
  exists(path: string): boolean
}

export function buildUninstallArgs(installDir: string): string[]

export function resolveWindowsPackagePaths(options?: {
  rootDir?: string
  version?: string
  runRoot?: string
  exists?: (path: string) => boolean
}): WindowsPackagePaths

export function verifyInstalledPackage(options?: {
  platform?: string
  paths?: WindowsPackagePaths
  runSmoke?: () => Promise<Record<string, any>>
}): Promise<Record<string, any>>
