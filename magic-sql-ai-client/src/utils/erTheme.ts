export interface ErThemePalette {
  edge: string
  edgeLabel: string
  edgeLabelBackground: string
  canvasBackground: string
}

function readThemeVariable(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

export function resolveErThemePalette(): ErThemePalette {
  return {
    edge: readThemeVariable('--text-muted', '#718096'),
    edgeLabel: readThemeVariable('--text-secondary', '#a0aec0'),
    edgeLabelBackground: readThemeVariable('--bg-panel', '#222830'),
    canvasBackground: readThemeVariable('--bg-panel', '#222830'),
  }
}

export function observeErTheme(onChange: (palette: ErThemePalette) => void): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => undefined
  }

  const root = document.documentElement
  const observer = new MutationObserver(() => onChange(resolveErThemePalette()))
  observer.observe(root, {
    attributes: true,
    attributeFilter: ['data-theme', 'data-accent'],
  })

  return () => observer.disconnect()
}
