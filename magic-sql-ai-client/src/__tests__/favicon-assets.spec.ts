import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('favicon assets', () => {
  it('references the production favicon instead of the Vite placeholder', () => {
    const indexHtml = readFileSync(join(process.cwd(), 'index.html'), 'utf8')

    expect(indexHtml).toContain('<link rel="icon" type="image/x-icon" href="/favicon.ico" />')
    expect(indexHtml).not.toContain('/vite.svg')
  })

  it('publishes the packaged brand icon byte-for-byte', () => {
    const favicon = readFileSync(join(process.cwd(), 'public/favicon.ico'))
    const brandIcon = readFileSync(join(process.cwd(), 'build/icon.ico'))

    expect([...favicon.subarray(0, 4)]).toEqual([0, 0, 1, 0])
    expect(favicon.equals(brandIcon)).toBe(true)
  })
})
