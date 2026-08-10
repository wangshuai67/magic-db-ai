import { describe, expect, it } from 'vitest'
import { buildGBase8sJdbcUrl, normalizeGBase8sParams } from '../utils/gbase8sJdbcUrl'

describe('GBase8s JDBC URL', () => {
  it('uses a portable server fallback without hardcoding lab locale settings', () => {
    expect(buildGBase8sJdbcUrl('localhost', 9088, 'testdb', '')).toBe(
      'jdbc:gbasedbt-sqli://localhost:9088/testdb:INFORMIXSERVER=myserver;'
    )
  })

  it('uses configurable lab properties and normalizes separators', () => {
    expect(buildGBase8sJdbcUrl(
      '127.0.0.1',
      9088,
      'magic_test',
      'INFORMIXSERVER=gbase01&DB_LOCALE=zh_CN.utf8&CLIENT_LOCALE=zh_CN.utf8'
    )).toBe(
      'jdbc:gbasedbt-sqli://127.0.0.1:9088/magic_test:INFORMIXSERVER=gbase01;DB_LOCALE=zh_CN.utf8;CLIENT_LOCALE=zh_CN.utf8;'
    )
  })

  it('accepts the GBASEDBTSERVER alias without adding a duplicate server property', () => {
    expect(normalizeGBase8sParams('GBASEDBTSERVER=gbase01;IFX_LOCK_MODE_WAIT=30')).toBe(
      'GBASEDBTSERVER=gbase01;IFX_LOCK_MODE_WAIT=30;'
    )
  })

  it('keeps the host and port preview valid while the database is empty', () => {
    expect(buildGBase8sJdbcUrl('db-host', 9088, '', 'INFORMIXSERVER=gbase01')).toBe(
      'jdbc:gbasedbt-sqli://db-host:9088'
    )
  })
})
