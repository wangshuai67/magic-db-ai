import { describe, expect, it } from 'vitest'
import { shouldAutoFix } from '../utils/askDataRepair'
import type { AiQueryExecutionErrorKind } from '../composables/useAiQueryPipeline'

describe('shouldAutoFix', () => {
  it.each([
    ['syntax', true],
    ['object-not-found', true],
    ['timeout', false],
    ['permission', false],
    ['connection', false],
    ['cancelled', false],
    ['unknown', false]
  ] as Array<[AiQueryExecutionErrorKind, boolean]>)('%s → %s', (kind, expected) => {
    expect(shouldAutoFix({ kind })).toBe(expected)
  })
})
