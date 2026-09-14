import { describe, expect, it } from 'vitest'
import { isKnownEnvironmentBlocked } from '../../e2e/helpers/connection-test-classification'

const knownFailure = {
  httpStatus: 200,
  businessCode: 500,
}

describe('isKnownEnvironmentBlocked', () => {
  it.each([
    ['Hive', { message: 'org.apache.thrift.protocol.TProtocol: missing protocol' }],
    ['Hive', { text: 'java.lang.ClassNotFoundException: org.example.HiveDriver' }],
    ['openGauss', { message: 'FATAL: The account has been locked' }],
    ['openGauss', { text: 'Invalid username/password, login denied' }],
  ])('classifies known %s environment evidence', (dbType, fields) => {
    expect(isKnownEnvironmentBlocked(dbType, { ...knownFailure, ...fields })).toBe(true)
  })

  it.each([
    ['MySQL', { message: 'ClassNotFoundException' }],
    ['Hive', { message: 'connection refused' }],
    ['openGauss', { message: 'syntax error' }],
  ])('does not classify unrelated type or error: %s', (dbType, fields) => {
    expect(isKnownEnvironmentBlocked(dbType, { ...knownFailure, ...fields })).toBe(false)
  })

  it.each([
    { httpStatus: 500, businessCode: 500, message: 'ClassNotFoundException' },
    { httpStatus: 200, businessCode: 400, message: 'FATAL: The account has been locked' },
    { httpStatus: 200, businessCode: 500, message: 'database error', text: 'unexpected product failure' },
  ])('requires the exact HTTP/business gates and known evidence', (response) => {
    expect(isKnownEnvironmentBlocked('Hive', response)).toBe(false)
    expect(isKnownEnvironmentBlocked('openGauss', response)).toBe(false)
  })
})
