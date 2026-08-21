import { describe, expect, it } from 'vitest'
import { buildMySqlPartitionSelectSql } from '../utils/workbench/mysqlPartitionQuery'

describe('buildMySqlPartitionSelectSql', () => {
  it('qualifies the table and quotes the partition name', () => {
    expect(buildMySqlPartitionSelectSql('orders', 'p0', 'sales')).toBe(
      'SELECT * FROM `sales`.`orders` PARTITION (`p0`)'
    )
  })

  it('escapes MySQL identifiers without interpolating raw names', () => {
    expect(buildMySqlPartitionSelectSql('order`items', 'p`2026', 'sales`db')).toBe(
      'SELECT * FROM `sales``db`.`order``items` PARTITION (`p``2026`)'
    )
  })
})
