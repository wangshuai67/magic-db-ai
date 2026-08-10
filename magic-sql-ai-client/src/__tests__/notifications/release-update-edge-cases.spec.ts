import { describe, expect, it, vi } from 'vitest'
import { fetchLatestRelease } from '../../services/releaseUpdate'

const completeManifest = {
  version: '2026.7.3001',
  versionLabel: '内测版 v2026.07.30-01',
  publishedAt: '2026-07-30',
  downloadUrl: 'https://example.test/download.html'
}

describe('release update edge cases', () => {
  it('rejects a non-2xx release manifest response without parsing its body', async () => {
    const json = vi.fn()
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json
    })

    await expect(fetchLatestRelease(fetchMock as unknown as typeof fetch, 456))
      .rejects.toThrow('Release manifest request failed: 503')
    expect(json).not.toHaveBeenCalled()
  })

  it.each([
    'version',
    'versionLabel',
    'publishedAt',
    'downloadUrl'
  ] as const)('rejects a manifest missing %s', async missingField => {
    const manifest: Record<string, string> = { ...completeManifest }
    delete manifest[missingField]
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue(manifest)
    })

    await expect(fetchLatestRelease(fetchMock as unknown as typeof fetch))
      .rejects.toThrow('Release manifest is incomplete')
  })
})
