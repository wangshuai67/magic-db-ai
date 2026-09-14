import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

const source = readFileSync(
  resolve(__dirname, '../../components/workbench/AiUnifiedPanel.vue'),
  'utf8',
).replace(/\r\n/g, '\n')
const workbenchSource = readFileSync(
  resolve(__dirname, '../../views/WorkbenchView.vue'),
  'utf8',
).replace(/\r\n/g, '\n')

describe('AI floating dock entry modal', () => {
  it('renders a centered teleported modal with two icon+text+desc entries', () => {
    expect(source).toContain('<teleport to="body">')
    expect(source).toContain('class="ai-dock-modal-mask"')
    expect(source).toContain('class="ai-dock-entry-title">AI SQL 助手')
    expect(source).toContain('class="ai-dock-entry-title">AI 问数')
    expect(source).toContain('class="ai-dock-entry-desc"')
    expect((source.match(/ai-dock-entry-desc/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })

  it('opens the modal while collapsed and directly folds an active AI panel', () => {
    expect(source).toContain('dockMenuVisible.value = true')
    expect(source).toMatch(/if \(!props\.collapsed\) \{\s*closeDockMenu\(\)\s*emit\('toggle'\)\s*return\s*\}/)
    // 拖动位移仍然不触发弹窗
    expect(source).toContain('if (movedDist > DRAG_THRESHOLD) return')
  })

  it('面板展开时 dock 移到面板左缘外侧，不再遮挡发送按钮（2026-09-10 e2e 实测遮挡事故）', () => {
    // dockStyle：用户拖过位置（dockPos）优先；展开（!collapsed）时 right = 面板宽 + 24px；
    // 折叠时保持 CSS 默认 right/bottom。
    expect(source).toContain("if (!props.collapsed) {")
    expect(source).toContain("return { right: `calc(${props.width}px + 24px)` }")
    // 折叠路径仍返回空对象（CSS 默认定位）
    expect(source).toMatch(/if \(!props\.collapsed\) \{\s*return \{ right: `calc\(\$\{props\.width\}px \+ 24px\)` \}\s*\}\s*return \{\}/)
  })

  it('AI SQL 助手 keeps the existing behavior of emitting toggle', () => {
    expect(source).toMatch(/function openSqlAssistant\(\) \{\s*closeDockMenu\(\)\s*emit\('toggle'\)\s*\}/)
  })

  it('AI 问数 navigates to the AskData route', () => {
    expect(source).toMatch(/function openAskData\(\) \{\s*closeDockMenu\(\)\s*router\.push\('\/ask-data'\)\s*\}/)
  })

  it('keeps the AI shell in the workspace Grid column without viewport offsets', () => {
    const shellRule = workbenchSource.match(/\.ai-shell\s*\{([\s\S]*?)\n\}/)?.[1]
    const collapsedRule = workbenchSource.match(/\.ai-shell\.collapsed\s*\{([\s\S]*?)\n\}/)?.[1]

    expect(shellRule).toBeDefined()
    expect(shellRule).toContain('position: relative;')
    expect(shellRule).toContain('width: auto;')
    expect(shellRule).toContain('height: 100%;')
    expect(shellRule).toContain('min-height: 0;')
    expect(shellRule).not.toContain('position: fixed;')
    expect(shellRule).not.toContain('top: 58px;')
    expect(shellRule).not.toContain('right: 12px;')
    expect(shellRule).not.toContain('bottom: 12px;')
    expect(collapsedRule).toBeDefined()
    expect(collapsedRule).toContain('height: auto;')
    expect(collapsedRule).toContain('min-height: 0;')
    expect(collapsedRule).not.toMatch(/^\s*(?:top|right|bottom)\s*:/m)
  })

  it('stretches the AI panel to its Grid row with only a square left divider', () => {
    const rightPanelRule = source.match(/\.right-panel-unified\s*\{([\s\S]*?)\n\}/)?.[1]
    const edgeBorders = rightPanelRule?.match(/^\s*border-(?:top|right|bottom|left):.*$/gm) ?? []

    expect(rightPanelRule).toBeDefined()
    expect(rightPanelRule).toContain('height: 100%;')
    expect(rightPanelRule).toContain('max-height: 100%;')
    expect(rightPanelRule).toContain('min-height: 0;')
    expect(rightPanelRule).toContain('max-width: calc(100vw - 24px);')
    expect(rightPanelRule).not.toContain('calc(100vh')
    expect(rightPanelRule).toContain('border: 0;')
    expect(edgeBorders).toEqual(['  border-left: 1px solid var(--border-color, #e5e7eb);'])
    expect(rightPanelRule).toContain('border-radius: 0;')
    expect(rightPanelRule).toContain('box-shadow: none;')
  })

  it('keeps the fixed Dock and its owning AI panel always mounted', () => {
    const aiPanelOpeningTag = workbenchSource.match(/<AiUnifiedPanel[\s\S]*?>/)?.[0]
    const dockOpeningTag = source.match(/<div\s+class="ai-floating-dock"[\s\S]*?>/)?.[0]
    const dockRule = source.match(/\.ai-floating-dock\s*\{([\s\S]*?)\n\}/)?.[1]

    expect(aiPanelOpeningTag).toBeDefined()
    expect(aiPanelOpeningTag).not.toMatch(/\bv-(?:if|show)=/)
    expect(source).toContain('data-testid="ai-dock-button"')
    expect(source).toContain('data-testid="sql-files-dock-button"')
    expect(source).toContain(':class="{ active: sqlFilesActive }"')
    expect(source).toContain("emit('toggle-sql-files')")
    expect(dockOpeningTag).toBeDefined()
    expect(dockOpeningTag).not.toMatch(/\bv-(?:if|show)=/)
    expect(dockRule).toBeDefined()
    expect(dockRule).toContain('position: fixed;')
  })

  it('closes the modal on mask click, Escape, outside pointerdown and panel expand', () => {
    expect(source).toContain('@click.self="closeDockMenu"')
    expect(source).toContain("window.addEventListener('keydown', onDockMenuKeydown)")
    expect(source).toContain("window.removeEventListener('keydown', onDockMenuKeydown)")
    expect(source).toContain("e.key === 'Escape'")
    expect(source).toContain("window.addEventListener('pointerdown', onGlobalPointerDown, true)")
    expect(source).toContain('watch(() => props.collapsed')
  })
})
