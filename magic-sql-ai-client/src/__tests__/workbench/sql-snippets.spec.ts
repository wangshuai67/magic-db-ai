import { describe, expect, it, vi } from 'vitest'

vi.mock('monaco-editor', () => ({
  languages: {
    CompletionItemKind: { Snippet: 27 },
    CompletionItemInsertTextRule: { KeepWhitespace: 1, InsertAsSnippet: 4 }
  }
}))

import {
  buildSqlSnippetItems,
  getAllSqlSnippets,
  getSqlSnippets,
  injectTableChoices
} from '../../utils/workbench/sqlSnippets'
import {
  getSqlDataTypes,
  getSqlFunctions,
  getSqlKeywords,
  isNonSqlDbType,
  resolveSqlDialect
} from '../../utils/workbench/sqlDialect'

const RANGE = { startLineNumber: 1, endLineNumber: 1, startColumn: 1, endColumn: 1 }

describe('resolveSqlDialect', () => {
  it('maps the MySQL family', () => {
    for (const t of ['MYSQL', 'MARIADB', 'TIDB', 'OCEANBASE', 'DORIS', 'STARROCKS']) {
      expect(resolveSqlDialect(t)).toBe('mysql')
    }
  })

  it('maps the PostgreSQL family', () => {
    for (const t of ['POSTGRESQL', 'OPENGAUSS', 'KINGBASE', 'GREENPLUM', 'REDSHIFT']) {
      expect(resolveSqlDialect(t)).toBe('postgresql')
    }
  })

  it('maps the Oracle family, including OceanBase Oracle mode', () => {
    expect(resolveSqlDialect('ORACLE')).toBe('oracle')
    expect(resolveSqlDialect('DM')).toBe('oracle')
    // OCEANBASE 走 MySQL 模式，OCEANBASE_ORACLE 走 Oracle 兼容模式 —— 两者不能混
    expect(resolveSqlDialect('OCEANBASE_ORACLE')).toBe('oracle')
    expect(resolveSqlDialect('OCEANBASE')).toBe('mysql')
  })

  it('falls back to generic for unknown relational types', () => {
    expect(resolveSqlDialect('DB2')).toBe('generic')
    expect(resolveSqlDialect('TRINO')).toBe('generic')
    expect(resolveSqlDialect(undefined)).toBe('generic')
  })

  it('returns null for non-SQL data sources', () => {
    expect(resolveSqlDialect('MONGODB')).toBeNull()
    expect(resolveSqlDialect('REDIS')).toBeNull()
    expect(isNonSqlDbType('MONGODB_NATIVE')).toBe(true)
    expect(isNonSqlDbType('MYSQL')).toBe(false)
  })

  it('is case-insensitive on dbType', () => {
    expect(resolveSqlDialect('mysql')).toBe('mysql')
    expect(resolveSqlDialect('Oracle')).toBe('oracle')
  })
})

describe('getSqlKeywords', () => {
  it('keeps LIMIT out of the dialects that reject it', () => {
    expect(getSqlKeywords('mysql')).toContain('LIMIT')
    expect(getSqlKeywords('postgresql')).toContain('LIMIT')
    expect(getSqlKeywords('oracle')).not.toContain('LIMIT')
    expect(getSqlKeywords('sqlserver')).not.toContain('LIMIT')
  })

  it('always includes the cross-dialect core', () => {
    for (const d of ['mysql', 'postgresql', 'oracle', 'sqlserver', 'sqlite', 'clickhouse', 'generic'] as const) {
      const kws = getSqlKeywords(d)
      expect(kws).toContain('SELECT')
      expect(kws).toContain('GROUP BY')
      expect(kws).toContain('LEFT')
    }
  })

  it('gives each dialect its own signature keywords', () => {
    expect(getSqlKeywords('mysql')).toContain('ON DUPLICATE KEY UPDATE')
    expect(getSqlKeywords('postgresql')).toContain('ON CONFLICT')
    expect(getSqlKeywords('oracle')).toContain('CONNECT BY')
    expect(getSqlKeywords('sqlserver')).toContain('CROSS APPLY')
    expect(getSqlKeywords('sqlite')).toContain('PRAGMA')
    expect(getSqlKeywords('clickhouse')).toContain('PREWHERE')
  })
})

describe('getSqlFunctions', () => {
  it('routes null-handling functions per dialect', () => {
    expect(getSqlFunctions('mysql')).toContain('IFNULL')
    expect(getSqlFunctions('oracle')).toContain('NVL')
    expect(getSqlFunctions('sqlserver')).toContain('ISNULL')
    expect(getSqlFunctions('postgresql')).toContain('COALESCE')
  })

  it('de-duplicates names that appear in both common and dialect lists', () => {
    const fns = getSqlFunctions('postgresql')
    expect(fns.filter(f => f === 'COALESCE')).toHaveLength(1)
  })

  it('always includes the aggregate core', () => {
    for (const d of ['mysql', 'postgresql', 'oracle', 'sqlserver', 'sqlite', 'clickhouse', 'generic'] as const) {
      expect(getSqlFunctions(d)).toContain('COUNT')
    }
  })
})

describe('getSqlDataTypes', () => {
  it('delegates to the table-designer type table per dialect', () => {
    expect(getSqlDataTypes('MYSQL')).toContain('BIGINT')
    expect(getSqlDataTypes('ORACLE')).toContain('NUMBER')
    expect(getSqlDataTypes('POSTGRESQL')).toContain('JSONB')
  })

  it('returns nothing for non-SQL data sources', () => {
    expect(getSqlDataTypes('MONGODB')).toEqual([])
    expect(getSqlDataTypes(undefined)).toEqual([])
  })
})

describe('getSqlSnippets — 方言归属', () => {
  it('每种方言都拿到通用档', () => {
    for (const t of ['MYSQL', 'POSTGRESQL', 'ORACLE', 'SQLSERVER', 'SQLITE', 'CLICKHOUSE', 'DB2']) {
      const keys = getSqlSnippets(t).map(s => s.key)
      expect(keys).toContain('select-from')
      expect(keys).toContain('update-set')
    }
  })

  it('方言专属片段只出现在归属方言下', () => {
    const my = getSqlSnippets('MYSQL').map(s => s.key)
    const pg = getSqlSnippets('POSTGRESQL').map(s => s.key)
    const ora = getSqlSnippets('ORACLE').map(s => s.key)

    expect(my).toContain('my-show-tables')
    expect(pg).not.toContain('my-show-tables')
    expect(ora).not.toContain('my-show-tables')

    expect(pg).toContain('pg-upsert')
    expect(my).not.toContain('pg-upsert')

    expect(ora).toContain('ora-merge')
    expect(my).not.toContain('ora-merge')
  })

  it('Oracle 覆盖分页 / 层级 / 数据字典 / 会话四类刚需', () => {
    const keys = getSqlSnippets('ORACLE').map(s => s.key)
    expect(keys).toContain('ora-rownum-page')
    expect(keys).toContain('ora-fetch-first')
    expect(keys).toContain('ora-connect-by')
    expect(keys).toContain('ora-list-tables')
    expect(keys).toContain('ora-sessions')
    expect(keys).toContain('ora-plsql-block')
  })

  it('SQL Server / SQLite / ClickHouse 各有专属档', () => {
    expect(getSqlSnippets('SQLSERVER').map(s => s.key)).toContain('ms-select-top')
    expect(getSqlSnippets('SQLITE').map(s => s.key)).toContain('lite-table-info')
    expect(getSqlSnippets('CLICKHOUSE').map(s => s.key)).toContain('ch-create-mergetree')
  })

  it('方言家族成员共享方言档：MariaDB / TiDB 与 MySQL 一致', () => {
    const my = getSqlSnippets('MYSQL').map(s => s.key).sort()
    expect(getSqlSnippets('MARIADB').map(s => s.key).sort()).toEqual(my)
    expect(getSqlSnippets('TIDB').map(s => s.key).sort()).toEqual(my)
  })

  it('excludeDbTypes 剔掉 Doris / StarRocks 不支持的能力', () => {
    for (const t of ['DORIS', 'STARROCKS']) {
      const keys = getSqlSnippets(t).map(s => s.key)
      // 语法上属 mysql 家族，仍然拿到 SHOW TABLES
      expect(keys).toContain('my-show-tables')
      // 但没有触发器 / 存储过程 / EXPLAIN ANALYZE
      expect(keys).not.toContain('my-show-triggers')
      expect(keys).not.toContain('my-show-procedure-status')
      expect(keys).not.toContain('my-explain')
    }
  })

  it('未知关系型只吃通用档', () => {
    const keys = getSqlSnippets('DB2').map(s => s.key)
    expect(keys).toContain('select-from')
    expect(keys.some(k => /^(my|pg|ora|ms|lite|ch)-/.test(k))).toBe(false)
  })

  it('非 SQL 数据源返回空', () => {
    expect(getSqlSnippets('MONGODB')).toEqual([])
    expect(getSqlSnippets('REDIS')).toEqual([])
  })
})

describe('片段定义自身的完整性', () => {
  const all = getAllSqlSnippets()

  it('key 全局唯一', () => {
    const keys = all.map(s => s.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('每条都有 label / detail / body 和终点光标', () => {
    for (const s of all) {
      expect(s.label.length).toBeGreaterThan(0)
      expect(s.detail.length).toBeGreaterThan(0)
      expect(s.body.length).toBeGreaterThan(0)
      expect(s.body).toContain('$0')
    }
  })

  it('多词 label 必须显式给 filterText，否则 Monaco 匹配不到', () => {
    for (const s of all) {
      if (s.label.includes(' ')) {
        expect(s.filterText ?? s.label, `${s.key} 缺 filterText`).toBeTruthy()
      }
    }
  })

  it('占位符编号从 1 连续，不留断号', () => {
    for (const s of all) {
      const nums = Array.from(s.body.matchAll(/\$\{(\d+)[:|]/g)).map(m => Number(m[1]))
      if (!nums.length) continue
      const sorted = Array.from(new Set(nums)).sort((a, b) => a - b)
      expect(sorted[0], `${s.key} 占位符不是从 1 开始`).toBe(1)
      expect(sorted[sorted.length - 1], `${s.key} 占位符编号有断档`).toBe(sorted.length)
    }
  })

  it('Oracle 的 v$session 把字面 $ 转义掉，否则被当占位符吃掉', () => {
    const def = getAllSqlSnippets().find(s => s.key === 'ora-sessions')!
    expect(def.body).toContain('v\\$session')
    // documentation 里的 $ 不需要转义，body 里的必须
    expect(def.body).not.toMatch(/[^\\$]\$session/)
  })

  it('DELETE / UPDATE 片段自带 WHERE，避免误全表操作', () => {
    const del = all.find(s => s.key === 'delete-where')!
    const upd = all.find(s => s.key === 'update-set')!
    expect(del.body).toContain('WHERE')
    expect(upd.body).toContain('WHERE')
  })
})

describe('injectTableChoices', () => {
  it('把 ${N:table} 换成真实表名下拉', () => {
    const out = injectTableChoices('SELECT * FROM ${2:table}$0', ['users', 'orders'])
    expect(out).toBe('SELECT * FROM ${2|users,orders|}$0')
  })

  it('保留占位符编号', () => {
    expect(injectTableChoices('${1:table} ${3:table}', ['t'])).toBe('${1|t|} ${3|t|}')
  })

  it('没有表名时原样返回，不产生空下拉', () => {
    const body = 'SELECT * FROM ${2:table}$0'
    expect(injectTableChoices(body, [])).toBe(body)
  })

  it('过滤掉含片段语法字符的表名，否则整段片段解析错位', () => {
    const out = injectTableChoices('${1:table}', ['ok_table', 'bad,name', 'bad|name', 'bad}name', 'bad$name', ''])
    expect(out).toBe('${1|ok_table|}')
  })

  it('全部表名都不安全时退回原样', () => {
    const body = '${1:table}'
    expect(injectTableChoices(body, ['a,b', 'c|d'])).toBe(body)
  })

  it('最多注入 30 个表名，避免下拉爆掉', () => {
    const names = Array.from({ length: 50 }, (_, i) => `t${i}`)
    const out = injectTableChoices('${1:table}', names)
    expect(out.slice(out.indexOf('|') + 1, out.lastIndexOf('|')).split(',')).toHaveLength(30)
  })

  it('不动非 table 的占位符', () => {
    const body = 'SELECT ${1:*} FROM ${2:table} WHERE ${3:condition}$0'
    const out = injectTableChoices(body, ['users'])
    expect(out).toContain('${1:*}')
    expect(out).toContain('${3:condition}')
  })
})

describe('buildSqlSnippetItems', () => {
  const defs = getSqlSnippets('MYSQL').filter(s => s.key === 'select-from')

  it('产出 Snippet 类型并开启占位符解析', () => {
    const [item] = buildSqlSnippetItems(defs, RANGE)
    expect(item.kind).toBe(27)
    expect(item.insertTextRules).toBe(4)
    expect(item.range).toBe(RANGE)
  })

  it('range 传函数时按候选的匹配文本逐项计算', () => {
    const seen: string[] = []
    const [item] = buildSqlSnippetItems(defs, matchText => {
      seen.push(matchText)
      return { ...RANGE, startColumn: matchText.length }
    })
    expect(seen).toEqual(['SELECT FROM'])
    expect((item.range as { startColumn: number }).startColumn).toBe('SELECT FROM'.length)
  })

  it('filterText 缺省用 label', () => {
    const [item] = buildSqlSnippetItems(
      [{ key: 'k', label: 'ONEWORD', detail: 'd', body: 'X$0', dialects: 'all' }],
      RANGE
    )
    expect(item.filterText).toBe('ONEWORD')
  })

  it('sortText 带上前缀，便于和关键字排序竞争', () => {
    const [item] = buildSqlSnippetItems(defs, RANGE, [], '0')
    expect(item.sortText).toBe('0_select-from')
  })

  it('传入表名时注入下拉', () => {
    const [item] = buildSqlSnippetItems(defs, RANGE, ['users'])
    expect(item.insertText).toContain('${2|users|}')
  })

  it('没有 documentation 的片段不产出空 documentation 对象', () => {
    const [item] = buildSqlSnippetItems(defs, RANGE)
    expect(item.documentation).toBeUndefined()
    const withDoc = buildSqlSnippetItems(
      getSqlSnippets('ORACLE').filter(s => s.key === 'ora-rownum-page'),
      RANGE
    )
    expect((withDoc[0].documentation as { value: string }).value).toContain('ROWNUM')
  })
})
