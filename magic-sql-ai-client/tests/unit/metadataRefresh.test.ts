import { describe, expect, it } from 'vitest'
import {
  containsMetadataChangingSql,
  didExecutionChangeMetadata,
  isMetadataChangingStatement,
} from '../../src/utils/metadataRefresh'

describe('metadata refresh detection', () => {
  it('detects DDL after leading comments', () => {
    expect(isMetadataChangingStatement('-- release test\nCREATE TABLE demo (id INT)')).toBe(true)
    expect(isMetadataChangingStatement('/* hint */\nALTER TABLE demo ADD name VARCHAR(20)')).toBe(true)
    expect(isMetadataChangingStatement('# mysql comment\nDROP TABLE demo')).toBe(true)
  })

  it('does not treat query or DML text as metadata changes', () => {
    expect(containsMetadataChangingSql("SELECT 'CREATE TABLE fake (id INT)' AS sample")).toBe(false)
    expect(containsMetadataChangingSql('INSERT INTO demo(id) VALUES (1); UPDATE demo SET id = 2')).toBe(false)
  })

  it('detects metadata changes in a multi-statement script', () => {
    expect(containsMetadataChangingSql("SELECT 1;\nCOMMENT ON TABLE demo IS 'release test';")).toBe(true)
    expect(containsMetadataChangingSql('SELECT 1;\nRENAME TABLE old_name TO new_name;')).toBe(true)
  })

  it('keeps MySQL DELIMITER routines intact and detects their CREATE statement', () => {
    const sql = [
      'DELIMITER $$',
      '-- routine used by release regression',
      'CREATE PROCEDURE p_release()',
      'BEGIN',
      '  SELECT 1;',
      'END$$',
      'DELIMITER ;',
    ].join('\n')
    // `DELIMITER` 是 MySQL 家族的客户端指令，必须显式给出 dbType 才会被识别。
    expect(containsMetadataChangingSql(sql, 'MYSQL')).toBe(true)
  })

  it('falls back to generic `;` splitting when dbType is omitted', () => {
    // 不传 dbType 时走通用规则：`DELIMITER` 不再是指令，只是普通文本，
    // 于是首条语句以 `DELIMITER $$` 开头而非 `CREATE`，检测不到 DDL。
    // 这是**有意**的方言隔离代价：调用点必须把 dbType 传下来（WorkbenchView 已传）。
    const sql = 'DELIMITER $$\nCREATE PROCEDURE p()\nBEGIN\n  SELECT 1;\nEND$$'
    expect(containsMetadataChangingSql(sql)).toBe(false)
    expect(containsMetadataChangingSql(sql, 'MYSQL')).toBe(true)
    // 不含客户端指令的普通脚本，通用规则与方言规则结果一致
    expect(containsMetadataChangingSql('SELECT 1;\nDROP TABLE t;')).toBe(true)
  })

  it('passes dbType through didExecutionChangeMetadata', () => {
    const sql = 'DELIMITER $$\nCREATE PROCEDURE p()\nBEGIN\n  SELECT 1;\nEND$$'
    const res = { success: true, sqlType: 'OTHER' as const }
    expect(didExecutionChangeMetadata(sql, res, 'MYSQL')).toBe(true)
    expect(didExecutionChangeMetadata(sql, res)).toBe(false)
  })

  it('uses successful batch item status instead of the overall batch status', () => {
    expect(didExecutionChangeMetadata('CREATE TABLE demo(id INT); SELECT missing FROM nowhere', {
      success: true,
      sqlType: 'OTHER',
      batchItems: [
        { index: 0, sql: 'CREATE TABLE demo(id INT)', sqlType: 'DDL', success: true },
        { index: 1, sql: 'SELECT missing FROM nowhere', sqlType: 'QUERY', success: false },
      ],
    })).toBe(true)
  })

  it('does not refresh for failed DDL', () => {
    expect(didExecutionChangeMetadata('CREATE TABLE demo(id INT)', {
      success: false,
      sqlType: 'DDL',
    })).toBe(false)
    expect(didExecutionChangeMetadata('DROP TABLE demo', {
      success: false,
      sqlType: 'OTHER',
      batchItems: [
        { index: 0, sql: 'DROP TABLE demo', sqlType: 'DDL', success: false },
      ],
    })).toBe(false)
  })

  it('trusts a successful server DDL classification', () => {
    expect(didExecutionChangeMetadata('BEGIN EXECUTE IMMEDIATE ddl_text; END;', {
      success: true,
      sqlType: 'DDL',
    })).toBe(true)
  })
})
