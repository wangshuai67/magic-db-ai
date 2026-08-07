import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { getDatabaseCapabilities } from '../api/databaseCapabilities'
import type {
  DatabaseCapability,
  DatabaseCapabilityFeature,
} from '../types/databaseCapability'
import {
  createDatabaseCapabilityIndex,
  databaseCapabilityReason,
  resolveDatabaseCapability,
  supportsDatabaseCapability,
} from '../utils/databaseCapabilities'

export type DatabaseCapabilityLoadState = 'idle' | 'loading' | 'ready' | 'error'

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim()
  return 'Database capability manifest could not be loaded.'
}

/**
 * Central client-side owner for the server capability manifest.
 *
 * Loading is single-flight to avoid duplicate startup requests. A failed
 * refresh retains the last-known-good snapshot; first-load failures stay empty
 * and therefore resolve every database type with fail-closed defaults.
 */
export const useDatabaseCapabilitiesStore = defineStore('databaseCapabilities', () => {
  const capabilityIndex = shallowRef<ReadonlyMap<string, DatabaseCapability>>(new Map())
  const loadState = ref<DatabaseCapabilityLoadState>('idle')
  const loadError = ref<string | null>(null)
  const lastLoadedAt = ref<number | null>(null)
  let inFlight: Promise<void> | null = null
  let generation = 0

  const hasSnapshot = computed(() => capabilityIndex.value.size > 0)
  const isStale = computed(() => loadState.value === 'error' && hasSnapshot.value)

  function resolve(dbType?: string | null): DatabaseCapability {
    return resolveDatabaseCapability(dbType, capabilityIndex.value)
  }

  function supports(dbType: string | null | undefined, feature: DatabaseCapabilityFeature): boolean {
    return supportsDatabaseCapability(resolve(dbType), feature)
  }

  function unsupportedReason(
    dbType: string | null | undefined,
    feature: DatabaseCapabilityFeature,
  ): string | null {
    return databaseCapabilityReason(resolve(dbType), feature)
  }

  async function load(options: { force?: boolean } = {}): Promise<void> {
    if (!options.force && loadState.value === 'ready') return
    if (inFlight) return inFlight

    loadState.value = 'loading'
    loadError.value = null
    const requestGeneration = ++generation

    const request = (async () => {
      try {
        const payload = await getDatabaseCapabilities()
        const nextIndex = createDatabaseCapabilityIndex(payload)
        if (nextIndex.size === 0) {
          throw new Error('Database capability manifest did not contain any known database type.')
        }
        if (requestGeneration !== generation) return
        capabilityIndex.value = nextIndex
        lastLoadedAt.value = Date.now()
        loadState.value = 'ready'
      } catch (error) {
        if (requestGeneration !== generation) return
        loadState.value = 'error'
        loadError.value = errorMessage(error)
      } finally {
        if (requestGeneration === generation) inFlight = null
      }
    })()
    inFlight = request

    return request
  }

  function reset(): void {
    generation += 1
    capabilityIndex.value = new Map()
    loadState.value = 'idle'
    loadError.value = null
    lastLoadedAt.value = null
    inFlight = null
  }

  return {
    capabilityIndex,
    loadState,
    loadError,
    lastLoadedAt,
    hasSnapshot,
    isStale,
    load,
    reset,
    resolve,
    supports,
    unsupportedReason,
  }
})
