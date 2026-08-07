import * as monaco from 'monaco-editor'

/**
 * Monaco model lifecycle manager for per-tab undo stacks and view state.
 *
 * Each SQL editor tab gets its own ITextModel identified by a unique URI.
 * When tabs switch, the editor swaps models instead of using setValue(),
 * preserving each tab's independent undo history, cursor position, and decorations.
 */
const models = new Map<string, monaco.editor.ITextModel>()

/**
 * Get an existing model or create a new one for the given URI.
 */
export function getOrCreateModel(uri: string, content: string, language = 'sql'): monaco.editor.ITextModel {
  const existing = models.get(uri)
  if (existing && !existing.isDisposed()) return existing

  const monacoUri = monaco.Uri.parse(uri)
  // Check if Monaco already has a model for this URI
  const existingModel = monaco.editor.getModel(monacoUri)
  if (existingModel) {
    models.set(uri, existingModel)
    return existingModel
  }

  const model = monaco.editor.createModel(content, language, monacoUri)
  models.set(uri, model)
  return model
}

/**
 * Dispose a model for the given URI, freeing memory.
 */
export function disposeModel(uri: string): void {
  const model = models.get(uri)
  if (model && !model.isDisposed()) {
    model.dispose()
  }
  models.delete(uri)
}

/**
 * Dispose all models (e.g., on app teardown).
 */
export function disposeAllModels(): void {
  for (const model of models.values()) {
    if (!model.isDisposed()) model.dispose()
  }
  models.clear()
}

/**
 * Get a model by URI without creating one.
 */
export function getModel(uri: string): monaco.editor.ITextModel | null {
  return models.get(uri) ?? null
}
