import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import DbIcon from '../components/DbIcon.vue'
import { useUiStore } from '../stores/ui'

function iconSource(wrapper: ReturnType<typeof mount>): string {
  return wrapper.get('img').attributes('src') ?? ''
}

function expectSvgUrl(source: string, filename: string, inlineMarker: string): void {
  if (source.startsWith('data:image/svg+xml')) {
    expect(decodeURIComponent(source)).toContain(inlineMarker)
  } else {
    expect(source).toContain(`/src/assets/icons/db/${filename}`)
  }
}

describe('DbIcon DataGrip vendor icons', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useUiStore().theme = 'light'
  })

  it('renders the committed DataGrip MySQL light icon as an image URL', () => {
    const wrapper = mount(DbIcon, { props: { dbType: 'MySQL' } })
    const image = wrapper.get('img')

    expectSvgUrl(iconSource(wrapper), 'mysql.svg', '#389FD6')
    expect(image.attributes('width')).toBe('16')
    expect(image.attributes('height')).toBe('16')
    expect(wrapper.attributes('data-icon-key')).toBe('mysql')
  })

  it('prefers the DataGrip dark variant when the UI theme is dark', () => {
    const ui = useUiStore()
    ui.theme = 'dark'

    const wrapper = mount(DbIcon, { props: { dbType: 'mysql', size: 20 } })

    expectSvgUrl(iconSource(wrapper), 'mysql_dark.svg', '#00AFFF')
    expect(wrapper.get('img').attributes('width')).toBe('20')
    expect(wrapper.get('img').attributes('height')).toBe('20')
  })

  it('falls back to the light icon when a dark variant is not available', () => {
    const ui = useUiStore()
    ui.theme = 'dark'

    const wrapper = mount(DbIcon, { props: { dbType: 'SQL Server' } })

    expectSvgUrl(iconSource(wrapper), 'sqlserver.svg', 'Copyright 2000-2026 JetBrains')
    expect(wrapper.get('img').attributes('width')).toBe('16')
  })

  it('uses the DataGrip generic database icon for unknown database types', () => {
    const wrapper = mount(DbIcon, { props: { dbType: 'unknown-vendor' } })

    expectSvgUrl(iconSource(wrapper), 'database.svg', 'Copyright 2000-2024 JetBrains')
    expect(wrapper.attributes('data-icon-key')).toBe('database')
  })

  it('keeps project-specific vendor icons such as Dameng', () => {
    const wrapper = mount(DbIcon, { props: { dbType: 'DM', size: 24 } })

    expectSvgUrl(iconSource(wrapper), 'dameng.svg', 'viewBox')
    expect(wrapper.get('img').attributes('width')).toBe('24')
    expect(wrapper.get('img').attributes('height')).toBe('24')
  })
})

