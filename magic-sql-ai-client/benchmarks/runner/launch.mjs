import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'

const clientRoot = resolve(import.meta.dirname, '../..')
const bundleDirectory = await mkdtemp(join(tmpdir(), 'magicdb-benchmark-runner-'))

try {
  await build({
    configFile: false,
    root: clientRoot,
    logLevel: 'silent',
    build: {
      ssr: resolve(import.meta.dirname, 'cli.ts'),
      outDir: bundleDirectory,
      emptyOutDir: true,
      minify: false,
      rollupOptions: {
        output: {
          entryFileNames: 'benchmark-runner.mjs',
          format: 'esm',
        },
      },
    },
  })
  await import(pathToFileURL(join(bundleDirectory, 'benchmark-runner.mjs')).href)
} finally {
  await rm(bundleDirectory, { recursive: true, force: true })
}
