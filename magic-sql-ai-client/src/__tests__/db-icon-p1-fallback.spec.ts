import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import DbIcon from '../components/DbIcon.vue'
import { useUiStore } from '../stores/ui'

const vendorIcons = [
  ['Apache IoTDB', 'iotdb', 'iotdb.svg'],
  ['Apache Cloudberry', 'cloudberry', 'cloudberry.svg'],
  ['SelectDB', 'selectdb', 'selectdb.svg'],
  ['KWDB', 'kwdb', 'kwdb.svg'],
  ['GoldenDB', 'goldendb', 'goldendb.png'],
  ['TDSQL', 'tdsql', 'tdsql.svg'],
  ['PolarDB', 'polardb', 'polardb.webp'],
  ['GreatSQL', 'greatsql', 'greatsql.webp'],
  ['QuestDB', 'questdb', 'questdb.svg'],
  ['Manticore Search', 'manticore', 'manticore.png'],
  ['Trino', 'trino', 'trino.svg'],
  ['Apache Spark', 'spark', 'spark.png'],
  ['YugabyteDB', 'yugabytedb', 'yugabytedb.png'],
  ['Snowflake', 'snowflake', 'snowflake.svg'],
  ['Firebird', 'firebird', 'firebird.svg'],
  ['Sybase ASE', 'sybase', 'sybase.png'],
  ['SAP HANA', 'sap-hana', 'sap-hana.svg'],
  ['Vertica', 'vertica', 'vertica.webp'],
  ['Teradata', 'teradata', 'teradata.svg'],
  ['Exasol', 'exasol', 'exasol.svg'],
  ['HighGo', 'highgo', 'highgo.png'],
  ['Vastbase', 'vastbase', 'vastbase.svg'],
  ['OrientDB', 'orientdb', 'orientdb.png'],
] as const

function iconSource(wrapper: ReturnType<typeof mount>): string {
  return wrapper.get('img').attributes('src') ?? ''
}

function expectAssetUrl(source: string, filename: string): void {
  const extension = filename.split('.').pop()
  const mime = extension === 'svg' ? 'svg\\+xml' : extension
  expect(source).toMatch(new RegExp(`^(?:data:image/${mime}|/src/assets/icons/database/${filename})`))
}

describe('DbIcon P1 vendor artwork and fallback', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useUiStore().theme = 'light'
  })

  it.each(vendorIcons)('renders copied vendor artwork for %s', (dbType, iconKey, filename) => {
    const wrapper = mount(DbIcon, { props: { dbType, size: 18 } })

    expectAssetUrl(iconSource(wrapper), filename)
    expect(wrapper.attributes('data-icon-key')).toBe(iconKey)
    expect(wrapper.get('img').attributes('width')).toBe('18')
    expect(wrapper.get('img').attributes('height')).toBe('18')
  })

  it('supports a stable iconKey independently of the display label', () => {
    const wrapper = mount(DbIcon, {
      props: { dbType: 'Localized database label', iconKey: 'sap_hana' },
    })

    expectAssetUrl(iconSource(wrapper), 'sap-hana.svg')
    expect(wrapper.attributes('data-icon-key')).toBe('sap-hana')
  })

  it('uses the generic icon for an unknown alias', () => {
    const wrapper = mount(DbIcon, { props: { dbType: 'unknown-vendor' } })

    expect(iconSource(wrapper)).toMatch(/^(?:data:image\/svg\+xml|\/src\/assets\/icons\/db\/database\.svg)/)
    expect(wrapper.attributes('data-icon-key')).toBe('database')
  })

  it('falls back to the generic icon when vendor artwork fails to load', async () => {
    const generic = mount(DbIcon, { props: { dbType: 'unknown-vendor' } })
    const wrapper = mount(DbIcon, { props: { dbType: 'GoldenDB' } })
    expectAssetUrl(iconSource(wrapper), 'goldendb.png')

    await wrapper.get('img').trigger('error')

    expect(iconSource(wrapper)).toBe(iconSource(generic))
  })
})
