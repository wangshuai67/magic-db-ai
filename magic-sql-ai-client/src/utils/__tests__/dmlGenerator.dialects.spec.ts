/**
 * dmlGenerator 方言矩阵单元测试
 *
 * 为什么需要这个文件：
 *   dmlGenerator.ts 有 7 处方言分支（引号族、UPPER_CASE_DB、单行限制语法），
 *   但此前零单元测试覆盖。E2E 只跑 MySQL，Oracle/SQLServer/PG 的引号和
 *   LIMIT/TOP 分支从未被断言过 —— 一旦回归，只有真连库才会暴露。
 *
 * 覆盖矩阵：MySQL / PostgreSQL / Oracle / SQLServer（+ MariaDB / SQLite 家族抽样）
 */

import { describe, it, expect } from 'vitest'
import {
  quoteId,
  quoteTableRef,
  generateInsertSql,
  generateUpdateSql,
  generateUpdateSqlForRow,
  clearPrimaryKeyValues,
  generateDeleteSql,
  generateUpdateSqlsFromChanges,
  generateVirtualPk,
  injectVirtualPk,
  type CellChange,
} from '../dmlGenerator'

// ─── 方言期望表 ────────────────────────────────────────────────
// 每个厂商的引号形态、标识符大小写策略、单行限制语法

interface DialectExpectation {
  dbType: string
  /** 包装标识符 foo 后的期望结果 */
  quoted: string
  /** 该方言是否把未引号标识符提升为大写 */
  upperCases: boolean
  /** 无主键 UPDATE 的单行保护形态 */
  singleRowUpdate: 'LIMIT' | 'TOP' | 'none'
}

const DIALECTS: DialectExpectation[] = [
  { dbType: 'MySQL', quoted: '`foo`', upperCases: false, singleRowUpdate: 'LIMIT' },
  { dbType: 'MariaDB', quoted: '`foo`', upperCases: false, singleRowUpdate: 'LIMIT' },
  { dbType: 'PostgreSQL', quoted: '"foo"', upperCases: false, singleRowUpdate: 'none' },
  { dbType: 'Oracle', quoted: '"FOO"', upperCases: true, singleRowUpdate: 'none' },
  { dbType: 'SQLServer', quoted: '[foo]', upperCases: false, singleRowUpdate: 'TOP' },
  { dbType: 'SQLite', quoted: '`foo`', upperCases: false, singleRowUpdate: 'LIMIT' },
]

/** 四大主力厂商 —— 用户明确要求必须全覆盖的集合 */
const CORE_FOUR = DIALECTS.filter(d =>
  ['MySQL', 'PostgreSQL', 'Oracle', 'SQLServer'].includes(d.dbType)
)

// ─── SQL 字面量解析辅助 ────────────────────────────────────────
// 用于注入防护断言。判断注入是否被正确转义，不能靠"结果里有没有 DROP"这类
// 子串/正则匹配 —— 正确转义后的载荷内部依然含有 DROP 字样。唯一可靠的不变式是：
// 整段 VALUES 内容必须解析为一个闭合的字符串字面量。

/** 取出 INSERT 语句 VALUES (...) 括号内的内容 */
function extractValuesClause(sql: string): string {
  const m = sql.match(/VALUES \((.*)\);$/s)
  if (!m) throw new Error(`无法解析 VALUES 子句: ${sql}`)
  return m[1]
}

/**
 * 判断字符串是否为单个闭合的 SQL 单引号字面量。
 * 逐字符扫描：内部的 '' 视为转义引号，出现落单引号即判定字面量提前闭合（注入）。
 */
function isSingleQuotedLiteral(s: string): boolean {
  if (s.length < 2 || !s.startsWith("'") || !s.endsWith("'")) return false
  let i = 1
  while (i < s.length - 1) {
    if (s[i] === "'") {
      // 必须成对出现
      if (s[i + 1] !== "'") return false
      i += 2
    } else {
      i += 1
    }
  }
  // i 越过末尾说明最后的 '' 把结束引号吃掉了，字面量未闭合
  return i === s.length - 1
}

/** 还原 SQL 字面量的原始值（去外层引号 + '' → '） */
function unescapeSqlLiteral(s: string): string {
  return s.slice(1, -1).replace(/''/g, "'")
}

/** 从 __vpk_<hash>_<rand> 中取出内容哈希段 */
function vpkHash(vpk: string): string {
  const m = vpk.match(/^__vpk_([0-9a-z]+)_([0-9a-z]+)$/)
  if (!m) throw new Error(`虚拟主键格式不符: ${vpk}`)
  return m[1]
}

// ─── quoteId ──────────────────────────────────────────────────

describe('quoteId — 引号族方言矩阵', () => {
  for (const d of DIALECTS) {
    it(`${d.dbType}: 标识符包装为 ${d.quoted}`, () => {
      expect(quoteId('foo', d.dbType)).toBe(d.quoted)
    })
  }

  it('缺省 dbType 时回退 MySQL 反引号', () => {
    expect(quoteId('foo')).toBe('`foo`')
    expect(quoteId('foo', undefined)).toBe('`foo`')
  })

  it('dbType 大小写不敏感', () => {
    expect(quoteId('foo', 'oracle')).toBe(quoteId('foo', 'ORACLE'))
    expect(quoteId('foo', 'sqlserver')).toBe(quoteId('foo', 'SQLServer'))
    expect(quoteId('foo', 'postgresql')).toBe(quoteId('foo', 'POSTGRESQL'))
  })

  describe('引号注入转义', () => {
    it('SQLServer: 右方括号转义为 ]]', () => {
      expect(quoteId('a]b', 'SQLServer')).toBe('[a]]b]')
    })

    it('PostgreSQL: 双引号转义为 ""', () => {
      expect(quoteId('a"b', 'PostgreSQL')).toBe('"a""b"')
    })

    it('Oracle: 双引号转义且整体大写', () => {
      expect(quoteId('a"b', 'Oracle')).toBe('"A""B"')
    })

    it('MySQL: 反引号转义为 ``', () => {
      expect(quoteId('a`b', 'MySQL')).toBe('`a``b`')
    })
  })

  describe('UPPER_CASE_DB 大小写提升', () => {
    const upperFamily = ['ORACLE', 'DM', 'DB2', 'H2', 'OCEANBASE_ORACLE', 'XUGUDB']
    for (const t of upperFamily) {
      it(`${t}: 小写标识符提升为大写`, () => {
        expect(quoteId('user_name', t)).toBe('"USER_NAME"')
      })
    }

    const preserveFamily = ['POSTGRESQL', 'OPENGAUSS', 'GAUSSDB', 'KINGBASE', 'COCKROACHDB', 'REDSHIFT']
    for (const t of preserveFamily) {
      it(`${t}: 保留原始大小写`, () => {
        expect(quoteId('user_name', t)).toBe('"user_name"')
      })
    }
  })
})

// ─── quoteTableRef ────────────────────────────────────────────

describe('quoteTableRef — schema 限定', () => {
  for (const d of CORE_FOUR) {
    it(`${d.dbType}: 无 schema 时等价于裸表名`, () => {
      expect(quoteTableRef('users', d.dbType)).toBe(quoteId('users', d.dbType))
    })

    it(`${d.dbType}: 有 schema 时生成 schema.table`, () => {
      const ref = quoteTableRef('users', d.dbType, 'sales')
      expect(ref).toBe(`${quoteId('sales', d.dbType)}.${quoteId('users', d.dbType)}`)
      expect(ref).toContain('.')
    })
  }

  it('SQLServer: schema 限定使用方括号（Invalid object name 回归防护）', () => {
    expect(quoteTableRef('users', 'SQLServer', 'dbo')).toBe('[dbo].[users]')
  })

  it('Oracle: schema 和表名同时大写', () => {
    expect(quoteTableRef('users', 'Oracle', 'e2e_test')).toBe('"E2E_TEST"."USERS"')
  })

  it('空字符串 schema 视为无 schema，不产生前导点', () => {
    expect(quoteTableRef('users', 'PostgreSQL', '')).toBe('"users"')
    expect(quoteTableRef('users', 'PostgreSQL', '')).not.toContain('.')
  })
})

// ─── generateInsertSql ────────────────────────────────────────

describe('generateInsertSql — 方言矩阵', () => {
  const row = { id: 1, name: 'Alice', age: 30 }

  for (const d of CORE_FOUR) {
    it(`${d.dbType}: 列名按方言引号包装`, () => {
      const sql = generateInsertSql('users', row, d.dbType)
      expect(sql).toContain('INSERT INTO')
      expect(sql).toContain(quoteId('users', d.dbType))
      expect(sql).toContain(quoteId('id', d.dbType))
      expect(sql).toContain(quoteId('name', d.dbType))
      expect(sql.endsWith(';')).toBe(true)
    })
  }

  it('NULL 列显式写入 NULL（不跳过列）', () => {
    const sql = generateInsertSql('users', { id: 1, name: null, age: 30 }, 'MySQL')
    expect(sql).toContain('`name`')
    expect(sql).toContain('NULL')
    // 三列都必须出现在列清单里
    expect(sql).toMatch(/\(`id`, `name`, `age`\)/)
  })

  it('undefined 与 null 同样写作 NULL', () => {
    const sql = generateInsertSql('t', { a: undefined, b: null }, 'MySQL')
    expect(sql).toMatch(/VALUES \(NULL, NULL\)/)
  })

  it('过滤 __ 前缀的内部键（虚拟主键不入 SQL）', () => {
    const sql = generateInsertSql('users', { id: 1, __vpk: 'x', __selected: true }, 'MySQL')
    expect(sql).not.toContain('__vpk')
    expect(sql).not.toContain('__selected')
    expect(sql).toContain('`id`')
  })

  it('全部为内部键时返回空串', () => {
    expect(generateInsertSql('users', { __vpk: 'x' }, 'MySQL')).toBe('')
  })

  describe('值转义', () => {
    it('单引号转义为两个单引号（注入防护）', () => {
      const sql = generateInsertSql('t', { name: "O'Brien" }, 'MySQL')
      expect(sql).toContain("'O''Brien'")
    })

    it('注入尝试被转义为单一字面量', () => {
      const sql = generateInsertSql('t', { name: "'; DROP TABLE users; --" }, 'MySQL')
      expect(sql).toContain("'''; DROP TABLE users; --'")
      // 真正的注入不变式：VALUES 里的内容必须解析为一个完整字符串字面量。
      // 不能用 /';\s*DROP/ 这类正则 —— 正确转义后的 '' 后面紧跟 '; DROP 是合法的
      // 字面量内部字节，会误报。
      const values = extractValuesClause(sql)
      expect(isSingleQuotedLiteral(values)).toBe(true)
      expect(unescapeSqlLiteral(values)).toBe("'; DROP TABLE users; --")
    })

    it('多个连续引号的注入载荷仍是单一字面量', () => {
      const payload = "'''; DELETE FROM t WHERE '1'='1"
      const sql = generateInsertSql('t', { name: payload }, 'MySQL')
      const values = extractValuesClause(sql)
      expect(isSingleQuotedLiteral(values)).toBe(true)
      expect(unescapeSqlLiteral(values)).toBe(payload)
    })

    it('转义后单引号总数为偶数（引号配平）', () => {
      const sql = generateInsertSql('t', { name: "a'b''c'''d" }, 'MySQL')
      const quoteCount = (sql.match(/'/g) || []).length
      expect(quoteCount % 2).toBe(0)
    })

    it('数字不加引号', () => {
      const sql = generateInsertSql('t', { n: 42, f: 3.14 }, 'MySQL')
      expect(sql).toMatch(/VALUES \(42, 3\.14\)/)
    })

    it('纯数字字符串不加引号（避免严格模式类型警告）', () => {
      const sql = generateInsertSql('t', { n: '42', neg: '-7', dec: '1.5' }, 'MySQL')
      expect(sql).toMatch(/VALUES \(42, -7, 1\.5\)/)
    })

    it('PostgreSQL 布尔值在 INSERT/UPDATE/DELETE 中使用 TRUE/FALSE，MySQL 保持 1/0', () => {
      expect(generateInsertSql('t', { yes: true, no: false }, 'PostgreSQL'))
        .toMatch(/VALUES \(TRUE, FALSE\)/)
      expect(generateInsertSql('t', { yes: true, no: false }, 'MySQL'))
        .toMatch(/VALUES \(1, 0\)/)

      const row = { id: true, active: false }
      expect(generateUpdateSql('t', row, [{ row, colKey: 'active', oldValue: true, newValue: false }], ['id'], 'PostgreSQL'))
        .toContain('SET "active" = FALSE WHERE "id" = TRUE')
      expect(generateDeleteSql('t', row, ['id'], 'PostgreSQL'))
        .toContain('WHERE "id" = TRUE')
    })

    it('MySQL 家族保留反斜杠，其他核心数据库不额外转义反斜杠', () => {
      const value = "path\\segment O'Reilly"
      const mysqlInsert = generateInsertSql('t', { id: 1, name: value }, 'MySQL')
      expect(mysqlInsert).toContain("'path\\\\segment O''Reilly'")

      for (const dbType of ['PostgreSQL', 'SQLServer', 'Oracle']) {
        const insert = generateInsertSql('t', { id: 1, name: value }, dbType)
        const prefix = dbType === 'SQLServer' ? 'N' : ''
        expect(insert, dbType).toContain(`${prefix}'path\\segment O''Reilly'`)
        expect(insert, dbType).not.toContain('path\\\\segment')
      }

      const sqlServerRow = { id: 1, name: '更新中文\\value' }
      const sqlServerUpdate = generateUpdateSql('t', sqlServerRow, [{
        row: sqlServerRow,
        colKey: 'name',
        oldValue: 'old',
        newValue: sqlServerRow.name,
      }], ['id'], 'SQLServer')
      expect(sqlServerUpdate).toContain("SET [name] = N'更新中文\\value'")

      const row = { id: "pk\\1", name: value }
      const change = { row, colKey: 'name', oldValue: 'old', newValue: value }
      const mysqlUpdate = generateUpdateSql('t', row, [change], ['id'], 'MySQL')
      const mysqlDelete = generateDeleteSql('t', row, ['id'], 'MySQL')
      expect(mysqlUpdate).toContain("SET `name` = 'path\\\\segment O''Reilly'")
      expect(mysqlUpdate).toContain("WHERE `id` = 'pk\\\\1'")
      expect(mysqlDelete).toContain("WHERE `id` = 'pk\\\\1'")
    })

    it('非纯数字的类数字串仍加引号', () => {
      const sql = generateInsertSql('t', { v: '42abc' }, 'MySQL')
      expect(sql).toContain("'42abc'")
    })
  })

  it('Oracle: 表名与列名统一大写（与 ddlGenerator.q 保持一致）', () => {
    const sql = generateInsertSql('users', { id: 1, user_name: 'x' }, 'Oracle')
    expect(sql).toContain('"USERS"')
    expect(sql).toContain('"ID"')
    expect(sql).toContain('"USER_NAME"')
  })
})

// ─── generateUpdateSql ───────────────────────────────────────

describe('generateUpdateSql — 主键路径', () => {
  const row = { id: 7, name: 'Bob', age: 26 }
  const changes: CellChange[] = [{ row, colKey: 'age', oldValue: 25, newValue: 26 }]

  for (const d of CORE_FOUR) {
    it(`${d.dbType}: SET 变更列，WHERE 用主键`, () => {
      const sql = generateUpdateSql('users', row, changes, ['id'], d.dbType)
      expect(sql).toContain(`SET ${quoteId('age', d.dbType)} = 26`)
      expect(sql).toContain(`WHERE ${quoteId('id', d.dbType)} = 7`)
      // 有主键时不应追加单行限制
      expect(sql).not.toContain('LIMIT')
      expect(sql).not.toContain('TOP(')
    })
  }

  it('复合主键生成 AND 连接的 WHERE', () => {
    const r = { tenant: 'a', id: 1, v: 'x' }
    const sql = generateUpdateSql('t', r, [{ row: r, colKey: 'v', oldValue: 'y', newValue: 'x' }], ['tenant', 'id'], 'MySQL')
    expect(sql).toContain("WHERE `tenant` = 'a' AND `id` = 1")
  })

  it('主键值为 null 时用 IS NULL 而非 = NULL', () => {
    const r = { id: null, v: 'x' }
    const sql = generateUpdateSql('t', r, [{ row: r, colKey: 'v', oldValue: 'y', newValue: 'x' }], ['id'], 'MySQL')
    expect(sql).toContain('`id` IS NULL')
    expect(sql).not.toContain('= NULL')
  })

  it('多列变更生成逗号分隔的 SET', () => {
    const r = { id: 1, a: 'x', b: 'y' }
    const sql = generateUpdateSql('t', r, [
      { row: r, colKey: 'a', oldValue: 'o', newValue: 'x' },
      { row: r, colKey: 'b', oldValue: 'o', newValue: 'y' },
    ], ['id'], 'MySQL')
    expect(sql).toMatch(/SET `a` = 'x', `b` = 'y'/)
  })

  it('UPDATE 与整行 UPDATE 同样拒绝缺失主键，并支持唯一的大小写匹配', () => {
    const row = { id: 7, name: 'new' }
    const changes = [{ row, colKey: 'name', oldValue: 'old', newValue: 'new' }]
    expect(generateUpdateSql('t', row, changes, ['ID'], 'MySQL'))
      .toContain('WHERE `ID` = 7')
    expect(generateUpdateSqlForRow('t', row, ['ID'], 'MySQL'))
      .toBe("UPDATE `t` SET `name` = 'new' WHERE `ID` = 7;")
    expect(() => generateUpdateSql('t', row, changes, ['id', 'tenant_id'], 'MySQL'))
      .toThrow('结果行缺少可唯一匹配的主键列：tenant_id')
    expect(() => generateUpdateSqlForRow('t', row, ['id', 'tenant_id'], 'MySQL'))
      .toThrow('结果行缺少可唯一匹配的主键列：tenant_id')
    expect(() => generateUpdateSql('t', { ...row, id: undefined }, changes, ['id'], 'MySQL'))
      .toThrow('结果行缺少可唯一匹配的主键列：id')
  })
})

describe('clearPrimaryKeyValues — 克隆行主键清理', () => {
  it('按大小写不敏感列名清空主键且保留非主键值', () => {
    const row = { id: 7, Tenant_ID: 9, name: 'Alice' }
    expect(clearPrimaryKeyValues(row, ['ID', 'tenant_id'])).toEqual({
      id: null,
      Tenant_ID: null,
      name: 'Alice',
    })
  })
})

describe('generateUpdateSql — 无主键路径（单行保护方言矩阵）', () => {
  const row = { name: 'Bob', age: 26 }
  const changes: CellChange[] = [{ row, colKey: 'age', oldValue: 25, newValue: 26 }]

  it('MySQL: 追加 LIMIT 1', () => {
    const sql = generateUpdateSql('t', row, changes, [], 'MySQL')
    expect(sql).toMatch(/LIMIT 1;$/)
  })

  it('MariaDB: 追加 LIMIT 1', () => {
    expect(generateUpdateSql('t', row, changes, [], 'MariaDB')).toMatch(/LIMIT 1;$/)
  })

  it('SQLite: 追加 LIMIT 1', () => {
    expect(generateUpdateSql('t', row, changes, [], 'SQLite')).toMatch(/LIMIT 1;$/)
  })

  it('SQLServer: 改写为 UPDATE TOP(1)，不使用 LIMIT', () => {
    const sql = generateUpdateSql('t', row, changes, [], 'SQLServer')
    expect(sql.startsWith('UPDATE TOP(1) ')).toBe(true)
    expect(sql).not.toContain('LIMIT')
  })

  it('PostgreSQL: 不支持 UPDATE LIMIT，依赖全列匹配', () => {
    const sql = generateUpdateSql('t', row, changes, [], 'PostgreSQL')
    expect(sql).not.toContain('LIMIT')
    expect(sql).not.toContain('TOP(')
    expect(sql.endsWith(';')).toBe(true)
  })

  it('Oracle: 不支持 LIMIT/TOP，依赖全列匹配', () => {
    const sql = generateUpdateSql('t', row, changes, [], 'Oracle')
    expect(sql).not.toContain('LIMIT')
    expect(sql).not.toContain('TOP(')
    expect(sql.endsWith(';')).toBe(true)
  })

  it('WHERE 用变更列的旧值定位（而非新值）', () => {
    const sql = generateUpdateSql('t', row, changes, [], 'MySQL')
    // age 的 WHERE 必须是旧值 25，SET 才是新值 26
    expect(sql).toContain('SET `age` = 26')
    expect(sql).toContain('`age` = 25')
  })

  it('WHERE 覆盖未变更列的当前值', () => {
    const sql = generateUpdateSql('t', row, changes, [], 'MySQL')
    expect(sql).toContain("`name` = 'Bob'")
  })

  it('WHERE 过滤 __ 前缀内部键', () => {
    const r = { name: 'Bob', __vpk: 'x' }
    const sql = generateUpdateSql('t', r, [{ row: r, colKey: 'name', oldValue: 'A', newValue: 'Bob' }], [], 'MySQL')
    expect(sql).not.toContain('__vpk')
  })
})

// ─── generateUpdateSqlForRow ─────────────────────────────────

describe('generateUpdateSqlForRow — 整行复制为 UPDATE', () => {
  for (const d of CORE_FOUR) {
    it(`${d.dbType}: 有主键时 SET 排除主键列`, () => {
      const sql = generateUpdateSqlForRow('users', { id: 1, name: 'A', age: 20 }, ['id'], d.dbType)
      const setPart = sql.slice(sql.indexOf('SET'), sql.indexOf('WHERE'))
      expect(setPart).not.toContain(quoteId('id', d.dbType))
      expect(setPart).toContain(quoteId('name', d.dbType))
      expect(sql).toContain(`WHERE ${quoteId('id', d.dbType)} = 1`)
    })
  }

  it('无主键时 SET 全列且 WHERE 全列匹配 + 单行保护', () => {
    const sql = generateUpdateSqlForRow('t', { a: 1, b: 2 }, [], 'MySQL')
    expect(sql).toContain('SET `a` = 1, `b` = 2')
    expect(sql).toContain('WHERE `a` = 1 AND `b` = 2')
    expect(sql).toMatch(/LIMIT 1;$/)
  })

  it('仅有主键列（无可 SET 列）时返回空串', () => {
    expect(generateUpdateSqlForRow('t', { id: 1 }, ['id'], 'MySQL')).toBe('')
  })

  it('空行返回空串', () => {
    expect(generateUpdateSqlForRow('t', {}, ['id'], 'MySQL')).toBe('')
  })
})

// ─── generateDeleteSql ───────────────────────────────────────

describe('generateDeleteSql — 方言矩阵', () => {
  for (const d of CORE_FOUR) {
    it(`${d.dbType}: 有主键时 WHERE 仅用主键`, () => {
      const sql = generateDeleteSql('users', { id: 9, name: 'X' }, ['id'], d.dbType)
      expect(sql).toContain(`DELETE FROM ${quoteId('users', d.dbType)}`)
      expect(sql).toContain(`WHERE ${quoteId('id', d.dbType)} = 9`)
      expect(sql).not.toContain(quoteId('name', d.dbType))
    })
  }

  it('SQLServer: 无主键时改写为 DELETE TOP(1)', () => {
    const sql = generateDeleteSql('t', { a: 1 }, [], 'SQLServer')
    expect(sql.startsWith('DELETE TOP(1) ')).toBe(true)
  })

  it('MySQL: 无主键时追加 LIMIT 1', () => {
    expect(generateDeleteSql('t', { a: 1 }, [], 'MySQL')).toMatch(/LIMIT 1;$/)
  })

  it('PostgreSQL / Oracle: 无主键时无单行语法', () => {
    for (const t of ['PostgreSQL', 'Oracle']) {
      const sql = generateDeleteSql('t', { a: 1 }, [], t)
      expect(sql).not.toContain('LIMIT')
      expect(sql).not.toContain('TOP(')
    }
  })

  it('无主键时过滤 __ 前缀内部键（不把虚拟主键写进 WHERE）', () => {
    const sql = generateDeleteSql('t', { a: 1, __vpk: 'zzz', __selected: true }, [], 'MySQL')
    expect(sql).not.toContain('__vpk')
    expect(sql).not.toContain('__selected')
    expect(sql).toContain('`a` = 1')
  })

  it('null 值用 IS NULL', () => {
    const sql = generateDeleteSql('t', { a: null, b: 1 }, [], 'MySQL')
    expect(sql).toContain('`a` IS NULL')
    expect(sql).not.toContain('= NULL')
  })

  it('主键大小写唯一匹配，缺列或大小写歧义时拒绝生成 DML', () => {
    expect(generateDeleteSql('t', { id: 7 }, ['ID'], 'MySQL'))
      .toContain('WHERE `ID` = 7')
    expect(() => generateDeleteSql('t', { id: 7 }, ['id', 'tenant_id'], 'MySQL'))
      .toThrow('结果行缺少可唯一匹配的主键列：tenant_id')
    expect(() => generateDeleteSql('t', { ID: 7, Id: 8 }, ['id'], 'MySQL'))
      .toThrow('结果行缺少可唯一匹配的主键列：id')
    expect(() => generateDeleteSql('t', { id: undefined }, ['id'], 'MySQL'))
      .toThrow('结果行缺少可唯一匹配的主键列：id')
  })
})

// ─── generateUpdateSqlsFromChanges ───────────────────────────

describe('generateUpdateSqlsFromChanges — 按行分组', () => {
  it('同一行的多个单元格变更合并为一条 UPDATE', () => {
    const row = { id: 1, a: 'x', b: 'y' }
    const sqls = generateUpdateSqlsFromChanges('t', [
      { row, colKey: 'a', oldValue: 'o', newValue: 'x' },
      { row, colKey: 'b', oldValue: 'o', newValue: 'y' },
    ], ['id'], 'MySQL')
    expect(sqls).toHaveLength(1)
    expect(sqls[0]).toMatch(/SET `a` = 'x', `b` = 'y'/)
  })

  it('不同行生成独立的 UPDATE', () => {
    const r1 = { id: 1, a: 'x' }
    const r2 = { id: 2, a: 'y' }
    const sqls = generateUpdateSqlsFromChanges('t', [
      { row: r1, colKey: 'a', oldValue: 'o', newValue: 'x' },
      { row: r2, colKey: 'a', oldValue: 'o', newValue: 'y' },
    ], ['id'], 'MySQL')
    expect(sqls).toHaveLength(2)
    expect(sqls[0]).toContain('`id` = 1')
    expect(sqls[1]).toContain('`id` = 2')
  })

  it('空变更列表返回空数组', () => {
    expect(generateUpdateSqlsFromChanges('t', [], ['id'], 'MySQL')).toEqual([])
  })

  for (const d of CORE_FOUR) {
    it(`${d.dbType}: 分组结果沿用方言引号`, () => {
      const row = { id: 1, a: 'x' }
      const sqls = generateUpdateSqlsFromChanges('t', [
        { row, colKey: 'a', oldValue: 'o', newValue: 'x' },
      ], ['id'], d.dbType)
      expect(sqls[0]).toContain(quoteId('a', d.dbType))
    })
  }
})

// ─── 虚拟主键 ────────────────────────────────────────────────

describe('虚拟主键（无主键表行标识）', () => {
  it('格式为 __vpk_<hash>_<rand>', () => {
    // 先锁死格式，后续断言才有意义。
    // 注意不能用 split('_')[2] 取哈希 —— 字符串以 __ 开头，索引 2 恒为 'vpk'，
    // 那样任意两行都"相等"，断言真空通过。
    expect(generateVirtualPk({ x: 1 })).toMatch(/^__vpk_[0-9a-z]+_[0-9a-z]+$/)
  })

  it('相同内容的行产生相同哈希段', () => {
    const a = generateVirtualPk({ x: 1, y: 'z' })
    const b = generateVirtualPk({ x: 1, y: 'z' })
    expect(vpkHash(a)).toBe(vpkHash(b))
  })

  it('键顺序不影响哈希（排序后计算）', () => {
    const a = generateVirtualPk({ x: 1, y: 2 })
    const b = generateVirtualPk({ y: 2, x: 1 })
    expect(vpkHash(a)).toBe(vpkHash(b))
  })

  it('不同内容产生不同哈希', () => {
    expect(vpkHash(generateVirtualPk({ x: 1 }))).not.toBe(vpkHash(generateVirtualPk({ x: 2 })))
  })

  it('不同键名产生不同哈希', () => {
    expect(vpkHash(generateVirtualPk({ x: 1 }))).not.toBe(vpkHash(generateVirtualPk({ y: 1 })))
  })

  it('数字 1 与字符串 "1" 哈希不同（JSON 序列化保留类型）', () => {
    expect(vpkHash(generateVirtualPk({ x: 1 }))).not.toBe(vpkHash(generateVirtualPk({ x: '1' })))
  })

  it('忽略 __ 前缀键', () => {
    const a = generateVirtualPk({ x: 1 })
    const b = generateVirtualPk({ x: 1, __selected: true })
    expect(vpkHash(a)).toBe(vpkHash(b))
  })

  it('随机段使同内容行的完整 vpk 仍互不相同（避免行状态串台）', () => {
    const a = generateVirtualPk({ x: 1 })
    const b = generateVirtualPk({ x: 1 })
    expect(vpkHash(a)).toBe(vpkHash(b))
    expect(a).not.toBe(b)
  })

  it('injectVirtualPk 为缺失行注入且保留已有值', () => {
    const rows = [{ a: 1 }, { a: 2, __vpk: 'preset' }]
    injectVirtualPk(rows)
    expect(rows[0].__vpk).toMatch(/^__vpk_/)
    expect(rows[1].__vpk).toBe('preset')
  })

  it('注入的虚拟主键不会进入生成的 SQL', () => {
    const rows = [{ a: 1 }]
    injectVirtualPk(rows)
    const sql = generateInsertSql('t', rows[0], 'MySQL')
    expect(sql).not.toContain('__vpk')
  })
})
