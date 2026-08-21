import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
// @ts-expect-error CommonJS module has no declaration file
import {
  MAX_SCAN_DEPTH,
  readSqlFile,
  resolveSqlFilePath,
  scanSqlDirectory,
  writeSqlFile,
} from '../../electron/localSqlFiles.cjs'

const testDirectory = path.dirname(fileURLToPath(import.meta.url))
const electronDirectory = path.resolve(testDirectory, '../../electron')

function flattenRelativePaths(nodes: Array<{ relativePath: string, children?: unknown[] }>): string[] {
  return nodes.flatMap((node) => [
    node.relativePath,
    ...flattenRelativePaths((node.children || []) as Array<{ relativePath: string, children?: unknown[] }>),
  ])
}

describe('Electron local SQL files helper', () => {
  let rootPath: string

  beforeEach(async () => {
    rootPath = await mkdtemp(path.join(tmpdir(), 'magicdb-local-sql-'))
  })

  afterEach(async () => {
    await rm(rootPath, { recursive: true, force: true })
  })

  it('recursively scans SQL files, prunes empty/ignored directories, and sorts directories first numerically', async () => {
    await Promise.all([
      mkdir(path.join(rootPath, 'folder10')),
      mkdir(path.join(rootPath, 'folder2')),
      mkdir(path.join(rootPath, 'empty')),
      writeFile(path.join(rootPath, 'query10.sql'), 'select 10'),
      writeFile(path.join(rootPath, 'Query2.SQL'), 'select 2'),
      writeFile(path.join(rootPath, 'notes.txt'), 'not sql'),
    ])
    await Promise.all([
      writeFile(path.join(rootPath, 'folder10', 'inside.SQL'), 'select 10'),
      writeFile(path.join(rootPath, 'folder2', 'inside.sql'), 'select 2'),
    ])

    for (const skippedName of ['.GIT', 'node_modules', 'target', 'build', 'dist', '.idea', '.vscode']) {
      const skippedPath = path.join(rootPath, skippedName)
      await mkdir(skippedPath)
      await writeFile(path.join(skippedPath, 'hidden.sql'), 'select hidden')
    }

    const tree = await scanSqlDirectory(rootPath)

    expect(tree.map((node: { name: string }) => node.name)).toEqual([
      'folder2',
      'folder10',
      'Query2.SQL',
      'query10.sql',
    ])
    expect(tree[0]).toMatchObject({
      name: 'folder2',
      relativePath: 'folder2',
      kind: 'directory',
      children: [{ name: 'inside.sql', relativePath: 'folder2/inside.sql', kind: 'file' }],
    })
    expect(tree[2]).toMatchObject({ kind: 'file', size: 8 })
    expect(tree[2].mtimeMs).toBeGreaterThan(0)
  })

  it('scans through depth 10 but does not descend beyond it', async () => {
    let currentPath = rootPath
    for (let depth = 1; depth <= MAX_SCAN_DEPTH; depth += 1) {
      currentPath = path.join(currentPath, `d${depth}`)
      await mkdir(currentPath)
    }
    await writeFile(path.join(currentPath, 'depth10.sql'), 'select 10')
    const tooDeepPath = path.join(currentPath, 'd11')
    await mkdir(tooDeepPath)
    await writeFile(path.join(tooDeepPath, 'depth11.sql'), 'select 11')

    const relativePaths = flattenRelativePaths(await scanSqlDirectory(rootPath))

    expect(relativePaths).toContain(`${Array.from({ length: 10 }, (_, index) => `d${index + 1}`).join('/')}/depth10.sql`)
    expect(relativePaths.some((relativePath) => relativePath.includes('depth11.sql'))).toBe(false)
  })

  it('removes a UTF-8 BOM and reports byte truncation without reading the full file', async () => {
    const bytes = Buffer.concat([
      Buffer.from([0xEF, 0xBB, 0xBF]),
      Buffer.from('SELECT 12345', 'utf8'),
    ])
    await writeFile(path.join(rootPath, 'bom.sql'), bytes)

    const partial = await readSqlFile(rootPath, 'bom.sql', 3 + Buffer.byteLength('SELECT'))
    const complete = await readSqlFile(rootPath, 'bom.sql', bytes.length)

    expect(partial).toMatchObject({ content: 'SELECT', size: bytes.length, truncated: true })
    expect(partial.mtimeMs).toBeGreaterThan(0)
    expect(complete).toMatchObject({ content: 'SELECT 12345', size: bytes.length, truncated: false })
    await expect(readSqlFile(rootPath, 'bom.sql', -1)).rejects.toThrow(/maxBytes/)
  })

  it('rejects absolute paths, traversal, and non-SQL files', async () => {
    expect(() => resolveSqlFilePath(rootPath, path.join(rootPath, 'inside.sql'))).toThrow(/absolute/)
    expect(() => resolveSqlFilePath(rootPath, '../outside.sql')).toThrow(/traversal/)
    expect(() => resolveSqlFilePath(rootPath, 'nested/../../outside.sql')).toThrow(/traversal/)
    await expect(readSqlFile(rootPath, 'notes.txt', 100)).rejects.toThrow(/\.sql/)
  })

  it('writes UTF-8 content to existing and new SQL files under the root', async () => {
    await mkdir(path.join(rootPath, 'nested'))
    await writeFile(path.join(rootPath, 'existing.sql'), 'old', 'utf8')

    const existingResult = await writeSqlFile(rootPath, 'existing.sql', 'SELECT 中文;')
    const newResult = await writeSqlFile(rootPath, 'nested/new.SQL', 'SELECT 2;')

    expect(await readFile(path.join(rootPath, 'existing.sql'), 'utf8')).toBe('SELECT 中文;')
    expect(await readFile(path.join(rootPath, 'nested', 'new.SQL'), 'utf8')).toBe('SELECT 2;')
    expect(existingResult.size).toBe(Buffer.byteLength('SELECT 中文;'))
    expect(newResult).toMatchObject({ size: Buffer.byteLength('SELECT 2;') })
    await expect(writeSqlFile(rootPath, '../outside.sql', 'SELECT 3;')).rejects.toThrow(/traversal/)
    await expect(writeSqlFile(rootPath, 'nested/not-sql.txt', 'SELECT 4;')).rejects.toThrow(/\.sql/)
  })
})

describe('Electron local SQL files IPC contract', () => {
  const mainSource = readFile(path.join(electronDirectory, 'main.cjs'), 'utf8')
  const preloadSource = readFile(path.join(electronDirectory, 'preload.cjs'), 'utf8')

  it('registers only the four dedicated SQL file IPC handlers', async () => {
    const [main, preload] = await Promise.all([mainSource, preloadSource])

    expect(main).toContain("require('./localSqlFiles.cjs')")
    expect(main).toContain("ipcMain.handle('sql-files:select-directory'")
    expect(main).toContain("ipcMain.handle('sql-files:scan'")
    expect(main).toContain("ipcMain.handle('sql-files:read'")
    expect(main).toContain("ipcMain.handle('sql-files:write'")
    expect(main).toContain("properties: ['openDirectory']")
    expect(main).toContain('tree: await scanSqlDirectory(rootPath)')
    expect(main).toContain('...await readSqlFile(rootPath, relativePath, maxBytes)')
    expect(main).toContain('...await writeSqlFile(rootPath, relativePath, content)')

    expect(preload).toContain("selectSqlDirectory: () => ipcRenderer.invoke('sql-files:select-directory')")
    expect(preload).toContain("scanSqlDirectory: (rootPath) => ipcRenderer.invoke('sql-files:scan', rootPath)")
    expect(preload).toContain("readSqlFile: (rootPath, relativePath, maxBytes) => ipcRenderer.invoke('sql-files:read', rootPath, relativePath, maxBytes)")
    expect(preload).toContain("writeSqlFile: (rootPath, relativePath, content) => ipcRenderer.invoke('sql-files:write', rootPath, relativePath, content)")
  })
})
