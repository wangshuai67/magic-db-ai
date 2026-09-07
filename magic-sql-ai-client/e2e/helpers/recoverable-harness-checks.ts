export type SetHarnessStage = (stage: string) => void

export async function recordHarnessFailureAndRecover(
  failures: string[],
  dbType: string,
  stage: string,
  error: unknown,
  recover: () => Promise<unknown>,
): Promise<void> {
  failures.push(`harness ${dbType}: ${stage}失败（${error instanceof Error ? error.message : String(error)}）`)
  try {
    await recover()
  } catch (recoveryError) {
    failures.push(`harness ${dbType}: 页面恢复失败（${recoveryError instanceof Error ? recoveryError.message : String(recoveryError)}）`)
  }
}

export async function runRecoverableHarnessChecks<T>(
  items: readonly T[],
  initialStage: string,
  execute: (item: T, setStage: SetHarnessStage) => Promise<void>,
  onHarnessFailure: (item: T, stage: string, error: unknown) => Promise<void>,
): Promise<void> {
  for (const item of items) {
    let stage = initialStage
    try {
      await execute(item, nextStage => {
        stage = nextStage
      })
    } catch (error) {
      await onHarnessFailure(item, stage, error)
    }
  }
}
