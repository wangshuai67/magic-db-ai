import { describe, it, expect } from 'vitest'
import { splitStatements, analyzeRisk, analyzeBatch } from '@/utils/sqlAnalysis'

describe('splitStatements - 基本分号拆分（回归）', () => {
  it('按分号拆分多条语句', () => {
    const stmts = splitStatements('SELECT 1; SELECT 2; SELECT 3')
    expect(stmts).toEqual(['SELECT 1', 'SELECT 2', 'SELECT 3'])
  })

  it('忽略空语句和多余空白', () => {
    const stmts = splitStatements('SELECT 1;;  ;\nSELECT 2;')
    expect(stmts).toEqual(['SELECT 1', 'SELECT 2'])
  })

  it('单引号字符串内的分号不拆分', () => {
    const stmts = splitStatements("INSERT INTO t VALUES ('a;b'); SELECT 1")
    expect(stmts).toEqual(["INSERT INTO t VALUES ('a;b')", 'SELECT 1'])
  })

  it('双引号字符串内的分号不拆分', () => {
    const stmts = splitStatements('SELECT "a;b" FROM t; SELECT 1')
    expect(stmts).toEqual(['SELECT "a;b" FROM t', 'SELECT 1'])
  })

  it('反引号标识符内的分号不拆分', () => {
    const stmts = splitStatements('SELECT `a;b` FROM t; SELECT 1')
    expect(stmts).toEqual(['SELECT `a;b` FROM t', 'SELECT 1'])
  })

  it('行注释内的分号不拆分', () => {
    const stmts = splitStatements('SELECT 1; -- comment; still comment\nSELECT 2')
    expect(stmts).toEqual(['SELECT 1', 'SELECT 2'])
  })

  it('块注释内的分号不拆分', () => {
    const stmts = splitStatements('SELECT 1; /* comment; still comment */ SELECT 2')
    expect(stmts).toEqual(['SELECT 1', 'SELECT 2'])
  })

  it('转义的单引号（两个连续单引号）被正确处理', () => {
    const stmts = splitStatements("INSERT INTO t VALUES ('it''s; ok'); SELECT 1")
    expect(stmts).toEqual(["INSERT INTO t VALUES ('it''s; ok')", 'SELECT 1'])
  })
})

describe('splitStatements - DELIMITER 指令支持（修复：存储过程/函数/触发器体不再被拆散）', () => {
  it('DELIMITER $$ 包裹的存储过程体作为单条语句返回', () => {
    const sql = [
      'DELIMITER $$',
      'CREATE PROCEDURE foo()',
      'BEGIN',
      '  DELETE FROM x;',
      "  INSERT INTO y VALUES (1);",
      'END$$',
      'DELIMITER ;',
    ].join('\n')
    const stmts = splitStatements(sql)
    expect(stmts).toHaveLength(1)
    expect(stmts[0]).toContain('CREATE PROCEDURE foo()')
    expect(stmts[0]).toContain('DELETE FROM x;')
    expect(stmts[0]).toContain('INSERT INTO y VALUES (1);')
    expect(stmts[0]).not.toContain('DELIMITER')
  })

  it('DELIMITER 后跟普通分号语句时正常在自定义分隔符处拆分', () => {
    const sql = [
      'DELIMITER $$',
      'CREATE FUNCTION bar() RETURNS INT',
      'BEGIN',
      '  RETURN 1;',
      'END$$',
      'DELIMITER ;',
      'SELECT 1;',
    ].join('\n')
    const stmts = splitStatements(sql)
    expect(stmts).toHaveLength(2)
    expect(stmts[0]).toContain('CREATE FUNCTION bar()')
    expect(stmts[1]).toBe('SELECT 1')
  })

  it('DELIMITER 之后有多个例程体时逐个正确拆分', () => {
    const sql = [
      'DELIMITER $$',
      'CREATE PROCEDURE p1()',
      'BEGIN',
      '  SELECT 1;',
      'END$$',
      'CREATE PROCEDURE p2()',
      'BEGIN',
      '  SELECT 2;',
      'END$$',
      'DELIMITER ;',
    ].join('\n')
    const stmts = splitStatements(sql)
    expect(stmts).toHaveLength(2)
    expect(stmts[0]).toContain('p1()')
    expect(stmts[1]).toContain('p2()')
  })

  it('触发器模板（DELIMITER $ ... END$ DELIMITER ;）不被拆散', () => {
    const sql = [
      'DELIMITER $',
      'CREATE TRIGGER trg_before_insert BEFORE INSERT ON t',
      'FOR EACH ROW',
      'BEGIN',
      '  SET NEW.created_at = NOW();',
      'END$',
      'DELIMITER ;',
    ].join('\n')
    const stmts = splitStatements(sql)
    expect(stmts).toHaveLength(1)
    expect(stmts[0]).toContain('CREATE TRIGGER trg_before_insert')
    expect(stmts[0]).toContain('SET NEW.created_at = NOW();')
  })
})

describe('analyzeRisk', () => {
  it('DROP 语句判定为高危', () => {
    expect(analyzeRisk('DROP TABLE users').level).toBe('high')
  })

  it('无 WHERE 的 DELETE 判定为高危', () => {
    expect(analyzeRisk('DELETE FROM users').level).toBe('high')
  })

  it('带 WHERE 的 DELETE 不判定为高危', () => {
    expect(analyzeRisk('DELETE FROM users WHERE id = 1').level).toBe('none')
  })

  it('EXPLAIN ANALYZE 会按实际执行的内层写语句判定风险', () => {
    expect(analyzeRisk('EXPLAIN ANALYZE DELETE FROM users').level).toBe('high')
    expect(analyzeRisk('EXPLAIN (ANALYZE, BUFFERS) UPDATE users SET active = false').level).toBe('high')
    expect(analyzeRisk('EXPLAIN ANALYZE DELETE FROM users WHERE id = 1').level).toBe('none')
  })

  it('不带 ANALYZE 的 EXPLAIN 不会把仅生成计划的语句判为高危', () => {
    expect(analyzeRisk('EXPLAIN DELETE FROM users').level).toBe('none')
  })

  it('普通 SELECT 无风险', () => {
    expect(analyzeRisk('SELECT * FROM users').level).toBe('none')
  })
})

describe('analyzeBatch', () => {
  it('批量语句中最高风险等级正确聚合', () => {
    const batch = analyzeBatch('SELECT 1; DROP TABLE users; UPDATE t SET a=1 WHERE id=1')
    expect(batch.highest).toBe('high')
    expect(batch.items).toHaveLength(3)
  })
})
