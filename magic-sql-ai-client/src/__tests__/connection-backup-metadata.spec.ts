import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { useConnectionsStore } from '../stores/connections'
import {
  applyRestoredConnectionMetadata,
  collectConnectionBackupMetadata,
  remapConnectionBackupMetadata
} from '../utils/connectionBackupMetadata'
import type { ConnectionBackupClientMetadata } from '../utils/connectionBackupMetadata'

describe('connectionBackupMetadata', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('collect：收集 favorites/groups/tags 白名单，不含 recent', () => {
    const store = useConnectionsStore()
    store.toggleFavorite(1)
    store.toggleFavorite(2)
    store.setGroup(1, '生产')
    store.setTags(2, ['核心', '核心', '  '])
    store.markUsed(9)

    const meta = collectConnectionBackupMetadata()

    expect([...meta.favorites].sort((a, b) => a - b)).toEqual([1, 2])
    expect(meta.groups).toEqual({ 1: '生产' })
    expect(meta.tags).toEqual({ 2: ['核心'] })
    expect(meta).not.toHaveProperty('recent')
  })

  it('remap：按 dataSourceIdMap 重映射，未映射的 id（如 SKIP 跳过项）被丢弃', () => {
    const metadata: ConnectionBackupClientMetadata = {
      favorites: [1, 2, 9],
      groups: { 1: 'prod', 9: 'dropped' },
      tags: { 2: ['x'], 9: ['y'] }
    }

    const remapped = remapConnectionBackupMetadata(metadata, { 1: 101, 2: 102 })

    expect([...remapped.favorites].sort((a, b) => a - b)).toEqual([101, 102])
    expect(remapped.groups).toEqual({ 101: 'prod' })
    expect(remapped.tags).toEqual({ 102: ['x'] })
  })

  it('remap：兼容字符串键的映射表（JSON 反序列化结果）', () => {
    const metadata: ConnectionBackupClientMetadata = {
      favorites: [1],
      groups: { 1: 'prod' },
      tags: { 1: ['x'] }
    }

    const remapped = remapConnectionBackupMetadata(
      metadata,
      { '1': 101 } as unknown as Record<number, number>
    )

    expect(remapped.favorites).toEqual([101])
    expect(remapped.groups).toEqual({ 101: 'prod' })
    expect(remapped.tags).toEqual({ 101: ['x'] })
  })

  it('apply：重映射后合并进 store，保留既有连接的元数据并落盘', async () => {
    const store = useConnectionsStore()
    store.toggleFavorite(5)
    store.setGroup(5, 'keep')

    applyRestoredConnectionMetadata(
      { favorites: [1], groups: { 1: 'prod' }, tags: { 1: ['x'] } },
      { 1: 101 }
    )

    expect(store.isFavorite(5)).toBe(true)
    expect(store.isFavorite(101)).toBe(true)
    expect(store.groups[5]).toBe('keep')
    expect(store.groups[101]).toBe('prod')
    expect(store.tags[101]).toEqual(['x'])

    // store 的 watch 异步落盘，flush 后 localStorage 与内存一致
    await nextTick()
    const persisted = JSON.parse(localStorage.getItem('connections.meta.v1') || '{}')
    expect(persisted.favorites).toContain(101)
    expect(persisted.groups['101']).toBe('prod')
  })

  it('apply：映射表为空或 metadata 缺失时不做任何改动', () => {
    const store = useConnectionsStore()
    store.toggleFavorite(5)

    applyRestoredConnectionMetadata({ favorites: [1], groups: {}, tags: {} }, {})
    applyRestoredConnectionMetadata(null, { 1: 101 })
    applyRestoredConnectionMetadata({ favorites: [1], groups: {}, tags: {} }, null)

    expect(Array.from(store.favorites)).toEqual([5])
    expect(store.groups).toEqual({})
  })

  it('apply：应用过程失败时回滚旧值并抛出，不留半应用状态', () => {
    const store = useConnectionsStore()
    store.toggleFavorite(5)
    store.setGroup(5, 'keep')

    // 敌意 metadata：任一字段读取即抛错，模拟重映射/应用中途失败
    const hostile = new Proxy(
      {},
      {
        get() {
          throw new Error('boom')
        }
      }
    ) as unknown as ConnectionBackupClientMetadata

    expect(() => applyRestoredConnectionMetadata(hostile, { 1: 101 })).toThrow('boom')

    expect(Array.from(store.favorites)).toEqual([5])
    expect(store.groups).toEqual({ 5: 'keep' })
    expect(store.tags).toEqual({})
  })
})
