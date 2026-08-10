import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve } from 'path'

const source = readFileSync(
  resolve(__dirname, '../../components/workbench/AiUnifiedPanel.vue'),
  'utf8',
)

describe('AI floating dock entry modal', () => {
  it('renders a centered teleported modal with two icon+text+desc entries', () => {
    expect(source).toContain('<teleport to="body">')
    expect(source).toContain('class="ai-dock-modal-mask"')
    expect(source).toContain('class="ai-dock-entry-title">AI SQL 助手')
    expect(source).toContain('class="ai-dock-entry-title">AI 问数')
    expect(source).toContain('class="ai-dock-entry-desc"')
    expect((source.match(/ai-dock-entry-desc/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })

  it('opens the modal on dock click instead of toggling the panel directly', () => {
    expect(source).toContain('dockMenuVisible.value = true')
    // 拖动位移仍然不触发弹窗
    expect(source).toContain('if (movedDist > DRAG_THRESHOLD) return')
  })

  it('AI SQL 助手 keeps the existing behavior of emitting toggle', () => {
    expect(source).toMatch(/function openSqlAssistant\(\) \{\s*closeDockMenu\(\)\s*emit\('toggle'\)\s*\}/)
  })

  it('AI 问数 navigates to the AskData route', () => {
    expect(source).toMatch(/function openAskData\(\) \{\s*closeDockMenu\(\)\s*router\.push\('\/ask-data'\)\s*\}/)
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
