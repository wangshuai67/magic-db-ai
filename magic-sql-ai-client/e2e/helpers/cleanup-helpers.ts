export interface CleanupAction {
  label: string
  run: () => Promise<void>
}

export interface CleanupFailure {
  label: string
  error: string
}

export interface CleanupResultLike {
  success: boolean
  message?: string
}

export function mongoDropCollectionScript(collectionName: string): string {
  const normalized = collectionName.trim()
  if (!normalized) throw new Error('MongoDB collection name is required for cleanup')
  return `db.runCommand({ drop: ${JSON.stringify(normalized)} })`
}

const MISSING_OBJECT_PATTERNS = [
  /ORA-00942/i,
  /does not exist/i,
  /doesn't exist/i,
  /unknown table/i,
  /unknown_table/i,
  /cannot drop.+because it does not exist/i,
  /table.+not found/i,
  /not found.+table/i,
  /namespace(?:notfound| not found)/i,
  /ns not found/i,
  /\u4e0d\u5b58\u5728/,
]

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function isMissingObjectError(error: unknown): boolean {
  const message = errorMessage(error)
  return MISSING_OBJECT_PATTERNS.some(pattern => pattern.test(message))
}

export async function collectCleanupFailures(actions: readonly CleanupAction[]): Promise<CleanupFailure[]> {
  const failures: CleanupFailure[] = []
  for (const action of actions) {
    try {
      await action.run()
    } catch (error) {
      failures.push({ label: action.label, error: errorMessage(error) })
    }
  }
  return failures
}

export function formatCleanupFailures(context: string, failures: readonly CleanupFailure[]): string {
  const details = failures.map((failure, index) => `${index + 1}. ${failure.label}: ${failure.error}`).join('\n')
  return `${context} cleanup failed (${failures.length}):\n${details}`
}

export async function runCleanupActions(actions: readonly CleanupAction[], context = 'E2E'): Promise<void> {
  const failures = await collectCleanupFailures(actions)
  if (failures.length) throw new Error(formatCleanupFailures(context, failures))
}

export async function runSuccessfulCleanup(
  label: string,
  action: () => Promise<CleanupResultLike>,
): Promise<void> {
  const result = await action()
  if (!result?.success) {
    throw new Error(`${label} returned success=false: ${result?.message || 'no message'}`)
  }
}

export async function runCleanupAllowingMissingObject(
  label: string,
  action: () => Promise<CleanupResultLike>,
): Promise<void> {
  try {
    const result = await action()
    if (result?.success) return
    if (isMissingObjectError(result?.message)) return
    throw new Error(`${label} returned success=false: ${result?.message || 'no message'}`)
  } catch (error) {
    if (isMissingObjectError(error)) return
    throw error
  }
}

export function rethrowWithCleanupFailures(
  context: string,
  primaryError: unknown,
  cleanupFailures: readonly string[],
): never {
  if (!cleanupFailures.length) throw primaryError
  const primaryMessage = errorMessage(primaryError)
  throw new Error(`${context} failed: ${primaryMessage}; cleanup also failed (${cleanupFailures.length}): ${cleanupFailures.join('; ')}`)
}
