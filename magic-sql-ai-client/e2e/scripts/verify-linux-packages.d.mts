export const EXPECTED_JRE: Readonly<{
  implementor: string
  version: string
  os: string
  arch: string
}>

export const EXPECTED_DEB_DEPENDENCIES: readonly string[]
export const EXPECTED_RPM_DEPENDENCIES: readonly string[]

export function missingPackageDependencies(text: string, expected: readonly string[]): string[]

export function expectedLinuxArtifacts(version: string): {
  appImage: string
  deb: string
  rpm: string
}

export function parseJavaRelease(text: string): Record<string, string>

export function validateJavaRuntimeProperties(text: string): {
  properties: Record<string, string>
  errors: string[]
}

export function buildRpmExtractionScript(
  version: string,
  owner?: { uid?: number; gid?: number },
): string

export function readElfMachine(filePath: string): {
  class: 'ELF64' | 'ELF32' | 'unknown'
  machine: number
} | null

export function validateLinuxPayload(rootDir: string): {
  rootDir: string
  resourcesDir: string
  executable: string
  java: string
  appAsar: string
  backendRuntime: string
  backendIndex: string
  bridge: string
  desktop: string
  release: Record<string, string>
  errors: string[]
}

export function verifyLinuxPackages(options?: {
  artifactsDir?: string
  version?: string
}): Promise<{
  version: string
  artifacts: Record<string, string>
  digests: Record<string, Record<string, string>>
}>
