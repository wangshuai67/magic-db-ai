import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { useTableFolderRetry } from '../../composables/useTableFolderRetry'

function createRetryHarness(load: () => Promise<string[]>) {
  return defineComponent({
    setup() {
      const activeNode = ref('db-a')
      const children = ref<string[]>([])
      const { pending: loading, retry } = useTableFolderRetry<string, string[]>(
        () => load(), node => activeNode.value === node, (_node, tables) => { children.value = tables }
      )
      return { loading, activeNode, children, retry }
    },
    render() {
      return h('div', [
        h('button', { disabled: this.loading, onClick: () => this.retry('db-a') }, this.loading ? '加载中…' : '重试'),
        h('button', { onClick: () => { this.activeNode = 'db-b' } }, '离开'),
        h('span', { class: 'children' }, this.children.join(',')),
      ])
    },
  })
}

describe('table folder retry real component interaction', () => {
  it('disables retry, shows loading, and deduplicates clicks', async () => {
    let resolve!: (tables: string[]) => void
    const load = vi.fn(() => new Promise<string[]>(r => { resolve = r }))
    const wrapper = mount(createRetryHarness(load))
    const retry = wrapper.get('button')
    await retry.trigger('click')
    expect(retry.attributes('disabled')).toBeDefined()
    expect(retry.text()).toBe('加载中…')
    await retry.trigger('click')
    expect(load).toHaveBeenCalledTimes(1)
    resolve(['orders'])
    await flushPromises()
    expect(wrapper.get('.children').text()).toBe('orders')
  })

  it('does not update children after navigation leaves the target node', async () => {
    let resolve!: (tables: string[]) => void
    const wrapper = mount(createRetryHarness(() => new Promise<string[]>(r => { resolve = r })))
    await wrapper.get('button').trigger('click')
    await wrapper.get('button:nth-of-type(2)').trigger('click')
    resolve(['stale'])
    await flushPromises()
    expect(wrapper.get('.children').text()).toBe('')
  })
})
