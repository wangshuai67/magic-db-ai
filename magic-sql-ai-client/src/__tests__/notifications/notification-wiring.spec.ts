import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import packageJson from '../../../package.json'

const clientRoot = resolve(__dirname, '../../..')
const repoRoot = resolve(clientRoot, '..')

// official-site/ is release infrastructure and is excluded from the public snapshot, so this
// assertion has nothing to read in a clone. It still runs in the development repo, where the
// manifest exists and drifting out of sync is a real defect.
const hasReleaseManifest = existsSync(resolve(repoRoot, 'official-site/release.json'))

function readClient(relativePath: string): string {
  return readFileSync(resolve(clientRoot, relativePath), 'utf8')
}

describe('notification center wiring', () => {
  it('renders the notification center in the top-right action area', () => {
    const layout = readClient('src/layouts/MainLayout.vue')
    const center = readClient('src/components/NotificationCenter.vue')

    expect(layout).toContain('<NotificationCenter />')
    expect(layout).toContain("import NotificationCenter from '../components/NotificationCenter.vue'")
    expect(center).toContain('aria-label="消息通知"')
    expect(center).toContain('title="消息通知"')
    expect(center).not.toContain('<el-tooltip content="消息通知"')
    expect(center).toContain('releaseCheckTimer = setInterval(() => void checkLatestRelease(), RELEASE_CHECK_INTERVAL_MS)')
    expect(center).toContain('异步任务、下载和版本更新会出现在这里')
  })

  it('publishes created export tasks for background completion tracking', () => {
    const source = readClient('src/components/tools/BigDataExport.vue')

    expect(source).toContain("id: `export-task:${created.taskId}`")
    expect(source).toContain("type: 'open-tool'")
    expect(source).toContain("toolId: 'export-tasks'")
    expect(source).toContain("label: translateOr('bigDataExport.viewTasks', '查看任务')")
    expect(source).toContain("translateOr('bigDataExport.asyncTaskCreated', '异步导出任务已创建')")
    expect(source).toContain("translateOr('bigDataExport.taskCreated', '导出任务已创建')")
  })

  it.skipIf(!hasReleaseManifest)('keeps the public release manifest synchronized with package.json', () => {
    const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'official-site/release.json'), 'utf8'))
    const headers = readFileSync(resolve(repoRoot, 'official-site/_headers'), 'utf8')

    expect(manifest.version).toBe(packageJson.version)
    expect(headers).toContain('Access-Control-Allow-Origin: *')
    expect(headers).toContain('/release.json')
  })
})