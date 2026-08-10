import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import AiMessageContent from '../components/ai/AiMessageContent.vue'
import AiQuickResponseCard from '../components/ai/AiQuickResponseCard.vue'
import AiResultDialog from '../components/ai/AiResultDialog.vue'
import { renderSafeMarkdown } from '../utils/safeMarkdown'

vi.mock('../composables/useAiAnimation', () => ({
  useStreamingText: (source: unknown) => ({ displayText: source })
}))

const malicious = [
  '**正常粗体** 和 `safe_code`',
  '<img src=x onerror="alert(1)">',
  '<script>alert(2)</script>',
  '<iframe srcdoc="<script>alert(3)</script>"></iframe>',
  '<svg onload="alert(4)"><a href="javascript:alert(5)">svg</a></svg>',
  '[坏链接](javascript:alert(6))',
  '<a href="javascript:alert(7)" onclick="alert(8)">原始链接</a>'
].join('\n')

function expectSanitized(html: string) {
  expect(html).not.toMatch(/<script|<img|<iframe|<svg/i)
  expect(html).not.toMatch(/onerror|onclick|onload|srcdoc/i)
  expect(html).not.toMatch(/href=["']?javascript:/i)
  expect(html).toContain('<strong>正常粗体</strong>')
  expect(html).toContain('<code>safe_code</code>')
}

describe('AI Markdown 安全渲染', () => {
  it('只保留允许标签和安全链接，移除可执行 HTML 与危险协议', () => {
    const html = renderSafeMarkdown(`${malicious}\n\n[官网](https://example.com) [相对链接](/docs) [邮件](mailto:a@example.com)`)
    expectSanitized(html)
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('href="/docs"')
    expect(html).toContain('href="mailto:a@example.com"')
  })

  it('AiMessageContent、AiQuickResponseCard、AiResultDialog 均使用安全输出', () => {
    const message = mount(AiMessageContent, { props: { content: malicious } })
    expectSanitized(message.find('.ai-text-content').html())

    const quick = mount(AiQuickResponseCard, {
      props: { visible: true, actionType: 'explain', content: malicious, loading: false },
      global: { stubs: { ElIcon: true, Transition: false } }
    })
    expectSanitized(quick.find('.ai-quick-markdown').html())

    const dialog = mount(AiResultDialog, {
      props: { visible: true, title: 'AI 体检', content: malicious, loading: false },
      global: { stubs: { ElIcon: true, Transition: false } }
    })
    expectSanitized(dialog.find('.ai-result-dialog-md').html())
  })

  it('所有 AI v-html 入口都依赖 shared helper，静态 SVG 图标除外', () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const src = resolve(here, '..')
    for (const relative of [
      'components/askdata/cards/BaseAnswerCard.vue',
      'components/askdata/cards/AnalysisCard.vue',
      'views/WorkbenchView.vue',
      'views/ConnectionsView.vue',
      'components/ai/AiMessageContent.vue',
      'components/ai/AiQuickResponseCard.vue',
      'components/ai/AiResultDialog.vue',
      'components/ai/AiResponseDocument.vue',
      'components/workbench/ResultAiDrawer.vue',
      'components/workbench/AiInsightPanel.vue'
    ]) {
      expect(readFileSync(resolve(src, relative), 'utf8'), relative).toContain('renderSafeMarkdown')
    }
  })
})
