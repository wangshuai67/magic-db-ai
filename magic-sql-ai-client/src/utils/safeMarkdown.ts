import { marked } from 'marked'

const ALLOWED_TAGS = new Set([
  'p', 'br', 'strong', 'em', 'del', 'code', 'pre', 'blockquote',
  'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'a'
])

/** 将不可信 AI Markdown 渲染为严格 allowlist HTML。 */
export function renderSafeMarkdown(markdown: string): string {
  const source = String(markdown || '')
  if (!source) return ''
  if (typeof DOMParser === 'undefined') return escapeHtml(source)

  const rendered = marked(source, { breaks: true, gfm: true })
  if (typeof rendered !== 'string') return escapeHtml(source)

  const document = new DOMParser().parseFromString(`<div>${rendered}</div>`, 'text/html')
  const root = document.body.firstElementChild
  if (!root) return ''

  for (const element of Array.from(root.querySelectorAll('*'))) {
    const tag = element.tagName.toLowerCase()
    if (!ALLOWED_TAGS.has(tag)) {
      element.remove()
      continue
    }

    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase()
      if (tag !== 'a' || (name !== 'href' && name !== 'title')) {
        element.removeAttribute(attribute.name)
      }
    }

    if (tag === 'a') {
      const href = element.getAttribute('href')
      if (href && !isAllowedHref(href)) element.removeAttribute('href')
    }
  }

  return root.innerHTML
}

function isAllowedHref(href: string): boolean {
  const value = href.trim()
  if (!value) return false
  if (/^(?:https?:\/\/|mailto:|#|\?|\.{1,2}\/)/i.test(value)) return true
  if (/^\/(?!\/)/.test(value)) return true
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//')) return false
  return true
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
