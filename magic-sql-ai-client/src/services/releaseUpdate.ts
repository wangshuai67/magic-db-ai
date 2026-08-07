import { APP_VERSION, OFFICIAL_SITE_URL } from '../constants/appMeta'

export interface ReleaseManifest {
  version: string
  versionLabel: string
  publishedAt: string
  downloadUrl: string
  notes?: string
}

export function compareAppVersions(left: string, right: string): number {
  const a = left.split('.').map(part => Number(part))
  const b = right.split('.').map(part => Number(part))
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index++) {
    const av = Number.isFinite(a[index]) ? a[index] : 0
    const bv = Number.isFinite(b[index]) ? b[index] : 0
    if (av > bv) return 1
    if (av < bv) return -1
  }
  return 0
}

export function isNewerRelease(version: string, currentVersion = APP_VERSION): boolean {
  return compareAppVersions(version, currentVersion) > 0
}

export async function fetchLatestRelease(
  fetchImpl: typeof fetch = fetch,
  now = Date.now()
): Promise<ReleaseManifest> {
  const response = await fetchImpl(`${OFFICIAL_SITE_URL}/release.json?t=${now}`, {
    cache: 'no-store'
  })
  if (!response.ok) throw new Error(`Release manifest request failed: ${response.status}`)
  const manifest = await response.json() as Partial<ReleaseManifest>
  if (!manifest.version || !manifest.versionLabel || !manifest.downloadUrl || !manifest.publishedAt) {
    throw new Error('Release manifest is incomplete')
  }
  return manifest as ReleaseManifest
}
