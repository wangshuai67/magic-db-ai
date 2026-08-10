import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const source = readFileSync(resolve(__dirname, '../../views/WorkbenchView.vue'), 'utf8')

describe('Workbench connection header actions', () => {
  it('uses a compact plus icon while preserving the accessible create action', () => {
    // i18n 迁移后：aria-label 使用 :aria-label="translateOr(...)" 绑定
    const button = source.match(
      /<el-button class="nav-connection-action nav-create-connection"[^>]*:aria-label="translateOr\('workbench\.navNewConnection'[^>]*@click="openNewConnection"[^>]*>([\s\S]*?)<\/el-button>/
    )

    expect(button, 'the new connection action should remain directly accessible').not.toBeNull()
    expect(button?.[1]).toContain('<Plus />')
  })

  it('uses a connection icon that does not imply opening or downloading a SQL file', () => {
    // i18n 迁移后：title 和 aria-label 都使用 translateOr 绑定
    const button = source.match(
      /<el-button class="nav-connection-action nav-import-connection"[^>]*:title="translateOr\('workbench\.navImportConnection'[^>]*:aria-label="translateOr\('workbench\.navImportConnection'[^>]*>([\s\S]*?)<\/el-button>/
    )

    expect(button, 'the import dropdown trigger should remain accessible').not.toBeNull()
    expect(button?.[1]).toContain('<Connection />')
    expect(button?.[1]).not.toContain('<FolderOpened />')
    expect(button?.[1]).not.toContain('<Download />')
    expect(source).not.toMatch(/^\s*FolderOpened,\s*$/m)
    expect(source).not.toMatch(/^\s*Download,\s*$/m)
  })

  it('uses low-saturation semantic colors while keeping refresh neutral', () => {
    expect(source).toContain('class="nav-connection-action nav-refresh-connection"')
    expect(source).toMatch(/\.nav-head-actions :deep\(\.nav-create-connection\) \{[\s\S]*?--nav-action-color: #4f9b73;[\s\S]*?--nav-action-hover-color: #3f9568;/)
    expect(source).toMatch(/\.nav-head-actions :deep\(\.nav-import-connection\) \{[\s\S]*?--nav-action-color: #7184b8;[\s\S]*?--nav-action-hover-color: #6177ad;/)
    expect(source).toMatch(/\.nav-head-actions :deep\(\.nav-refresh-connection\) \{[\s\S]*?--nav-action-color: var\(--text-muted\);[\s\S]*?--nav-action-hover-color: var\(--text-secondary\);/)
    expect(source).toMatch(/\.nav-head-actions :deep\(\.nav-connection-action\) \{[\s\S]*?border-color: transparent;[\s\S]*?background: transparent;/)
    expect(source).toMatch(/\.nav-head-actions :deep\(\.nav-connection-action:hover\),[\s\S]*?background: color-mix\(in srgb, var\(--nav-action-hover-color\) 10%, transparent\);[\s\S]*?color: var\(--nav-action-hover-color\);/)
  })
})
