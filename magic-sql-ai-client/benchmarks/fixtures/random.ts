function seedToUint32(seed: string | number): number {
  const text = String(seed)
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export interface DeterministicRandom {
  next(): number
  integer(minInclusive: number, maxInclusive: number): number
  pick<T>(values: readonly T[]): T
  token(length: number): string
}

export function createDeterministicRandom(seed: string | number): DeterministicRandom {
  let state = seedToUint32(seed)

  const next = (): number => {
    state = (state + 0x6D2B79F5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }

  return {
    next,
    integer(minInclusive, maxInclusive) {
      if (!Number.isInteger(minInclusive) || !Number.isInteger(maxInclusive) || minInclusive > maxInclusive) {
        throw new RangeError('integer bounds must be valid integers in ascending order')
      }
      return Math.floor(next() * (maxInclusive - minInclusive + 1)) + minInclusive
    },
    pick<T>(values: readonly T[]): T {
      if (values.length === 0) {
        throw new RangeError('Cannot pick from an empty collection')
      }
      return values[Math.floor(next() * values.length)] as T
    },
    token(length: number): string {
      if (!Number.isInteger(length) || length < 1) {
        throw new RangeError('token length must be a positive integer')
      }
      const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
      return Array.from({ length }, () => alphabet[Math.floor(next() * alphabet.length)]).join('')
    },
  }
}

export function assertPositiveInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${label} must be a positive integer`)
  }
}

export function assertNonNegativeInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative integer`)
  }
}
