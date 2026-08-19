import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// @ts-expect-error build script is an ESM CLI without a declaration file
import { parseArgs } from '../../../scripts/build-jre.mjs'

const source = readFileSync(resolve(process.cwd(), 'scripts/build-jre.mjs'), 'utf8')

describe('cross-architecture JRE linking', () => {
  it('accepts separate target and host JDK paths', () => {
    expect(parseArgs([
      'arm64',
      '--jdk', '/target/arm64-jdk',
      '--linker-jdk', '/host/x64-jdk',
    ], {})).toMatchObject({
      arch: 'arm64',
      jdk: '/target/arm64-jdk',
      linkerJdk: '/host/x64-jdk',
    })
  })

  it('links against target JDK jmods instead of host JDK modules', () => {
    expect(source).toContain("'--module-path', path.join(targetJdkHome, 'jmods')")
    expect(source).toContain('runJlink(jdkHome, linkerJdkHome, outDir)')
  })
})
