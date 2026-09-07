import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const viteConfig = readFileSync(resolve(__dirname, '../../vite.config.ts'), 'utf-8')
const ignoredBlock = viteConfig.match(/ignored:\s*\[([\s\S]*?)\]/)?.[1]
const ignoredPatterns = ignoredBlock
  ? [...ignoredBlock.matchAll(/['"]([^'"]+)['"]/g)].map((match) => match[1])
  : []

describe('Vite watcher ignored paths', () => {
  it('ignores Playwright temp and report directories without broad e2e or HTML exclusions', () => {
    expect(ignoredBlock).toBeDefined()
    expect(ignoredPatterns).toContain('**/e2e/temp')
    expect(ignoredPatterns).toContain('**/e2e/temp/**')
    expect(ignoredPatterns).toContain('**/e2e/report*')
    expect(ignoredPatterns).toContain('**/e2e/report*/**')
    expect(ignoredPatterns).not.toContain('**/e2e/**')
    expect(ignoredPatterns).not.toContain('**/*index.html')
  })
})
