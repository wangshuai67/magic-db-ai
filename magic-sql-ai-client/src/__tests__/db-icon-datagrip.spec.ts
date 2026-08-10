import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import DbIcon from '../components/DbIcon.vue'
import { useUiStore } from '../stores/ui'

describe('DbIcon DataGrip vendor icons', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('renders the committed DataGrip MySQL light icon', () => {
    const wrapper = mount(DbIcon, { props: { dbType: 'MySQL' } })
    const svg = wrapper.find('svg')

    expect(svg.exists()).toBe(true)
    expect(wrapper.html()).toContain('Copyright 2000-2023 JetBrains')
    expect(wrapper.html()).toContain('#389FD6')
    expect(svg.attributes('width')).toBe('16')
    expect(svg.attributes('height')).toBe('16')
  })

  it('prefers the DataGrip dark variant when the UI theme is dark', () => {
    const ui = useUiStore()
    ui.theme = 'dark'

    const wrapper = mount(DbIcon, { props: { dbType: 'mysql', size: 20 } })
    const svg = wrapper.find('svg')

    expect(wrapper.html()).toContain('#00AFFF')
    expect(svg.attributes('width')).toBe('20')
    expect(svg.attributes('height')).toBe('20')
  })

  it('falls back to the light icon when a dark variant is not available', () => {
    const ui = useUiStore()
    ui.theme = 'dark'

    const wrapper = mount(DbIcon, { props: { dbType: 'SQL Server' } })

    expect(wrapper.html()).toContain('Copyright 2000-2026 JetBrains')
    expect(wrapper.find('svg').attributes('width')).toBe('16')
  })

  it('uses the DataGrip generic database icon for unknown database types', () => {
    const wrapper = mount(DbIcon, { props: { dbType: 'unknown-vendor' } })

    expect(wrapper.html()).toContain('Copyright 2000-2024 JetBrains')
    expect(wrapper.find('svg').attributes('width')).toBe('16')
  })

  it('keeps project-specific vendor icons such as Dameng', () => {
    const wrapper = mount(DbIcon, { props: { dbType: 'DM', size: 24 } })

    expect(wrapper.html()).toContain('viewBox="0 0 400 80"')
    expect(wrapper.find('svg').attributes('width')).toBe('24')
    expect(wrapper.find('svg').attributes('height')).toBe('24')
  })
})

