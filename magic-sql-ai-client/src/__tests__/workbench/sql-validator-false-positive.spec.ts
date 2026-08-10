import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('monaco-editor', () => ({
  MarkerSeverity: { Error: 8, Warning: 4, Info: 2, Hint: 1 },
  languages: { setMonarchTokensProvider: vi.fn() },
}))

import { validateSql } from '@/utils/workbench/sqlValidator'

/**
 * dt-sql-parser 的语法比服务端严，会把「非保留关键字用作标识符」判成错误。
 * 这一层抑制必须做到：合法 SQL 不报，真错误照报。两边都要有断言，只测一边等于没测。
 *
 * 首次 validate 要付 ANTLR ATN 反序列化（~5s/方言），所以 beforeAll 预热 + 长超时。
 */
beforeAll(async () => {
  await Promise.all([validateSql('SELECT 1', 'MYSQL'), validateSql('SELECT 1', 'POSTGRESQL')])
}, 180_000)

describe('sqlValidator —— 非保留关键字误报抑制', () => {
  describe('合法 SQL 不应报错（抑制生效）', () => {
    const legal: Array<[string, string]> = [
      ['MYSQL', 'SELECT * FROM tree;'],
      ['MYSQL', 'SELECT * FROM type;'],
      ['MYSQL', 'SELECT * FROM key;'],
      ['MYSQL', 'SELECT a AS tree FROM t;'],
      ['MYSQL', 'WITH RECURSIVE tree(id) AS (SELECT 1) SELECT id FROM tree;'],
      ['MYSQL', 'SELECT tree.id FROM tree JOIN type ON tree.id = type.id;'],
      ['MYSQL', 'INSERT INTO tree (type, key) VALUES (1, 2);'],
      ['POSTGRESQL', 'SELECT * FROM depth;'],
      ['POSTGRESQL', 'WITH RECURSIVE t(id, depth) AS (SELECT 1, 0) SELECT id FROM t;'],
      ['POSTGRESQL', 'SELECT a AS user FROM t;'],
      ['POSTGRESQL', 'SELECT a AS time FROM t;'],
      ['POSTGRESQL', 'SELECT depth FROM t ORDER BY depth;'],
      // PG 把错误报在收尾的 `)` 上，离肇事的 depth 很远 —— 逐条定位够不到，
      // 靠「整段替换」那一趟兜住。回归时别把这条删掉。
      [
        'POSTGRESQL',
        'WITH RECURSIVE tree(id, parent_id, depth) AS (' +
          'SELECT id, parent_id, 0 FROM category WHERE parent_id IS NULL ' +
          'UNION ALL ' +
          'SELECT c.id, c.parent_id, t.depth + 1 FROM category c JOIN tree t ON c.parent_id = t.id' +
          ') SELECT * FROM tree;',
      ],
      // 同上，再叠一个窗口函数：`OVER` / `PARTITION` 也是「keyword 型且不在保留表里」，
      // 但它们是结构承重词，一旦被当成候选替换掉就会**造出**新错误。
      // 按词逐试、只保留「让错误变少」的替换，才能同时抑制 depth 又不动 OVER/PARTITION。
      [
        'POSTGRESQL',
        'WITH RECURSIVE tree(id, depth) AS (SELECT 1, 0), ranked AS (' +
          'SELECT id, depth, ROW_NUMBER() OVER (PARTITION BY depth ORDER BY id) AS rn FROM tree' +
          ') SELECT * FROM ranked;',
      ],
    ]
    it.each(legal)('%s: %s', async (dbType, sql) => {
      const errors = await validateSql(sql, dbType)
      expect(errors.map(e => e.message)).toEqual([])
    }, 60_000)
  })

  describe('真语法错误必须保留（不能被抑制吞掉）', () => {
    const illegal: Array<[string, string]> = [
      // 报错点落在保留字上
      ['MYSQL', 'SELECT FROM t;'],
      ['MYSQL', 'SELECT a, FROM t;'],
      ['MYSQL', 'UPDATE SET a = 1;'],
      ['POSTGRESQL', 'SELECT a, FROM t;'],
      ['POSTGRESQL', 'UPDATE SET a = 1;'],
      ['POSTGRESQL', 'SELECT * FROM t GROUP ORDER BY a;'],
      // 报错点是拼错的普通标识符
      ['MYSQL', 'SELEC * FROM t;'],
      ['POSTGRESQL', 'SELEC * FROM t;'],
      // 报错点是符号
      ['MYSQL', 'DELETE t;'],
      ['MYSQL', 'SELECT * FROM t WHERE (a = 1;'],
      ['MYSQL', 'INSERT INTO t VALUES;'],
      ['MYSQL', 'CREATE TABLE (id INT);'],
      ['POSTGRESQL', 'DELETE t;'],
      // 下一个 token 恰好是非保留关键字 —— 回退路径不能顺手清掉
      ['MYSQL', 'SELECT a FROM WHERE tree = 1;'],
      ['MYSQL', 'SELECT * FROM t ORDER tree;'],
      ['MYSQL', 'CREATE TABLE t (id INT) tree;'],
      ['MYSQL', 'SELECT a FROM t WHERE AND tree = 1;'],
      ['POSTGRESQL', 'INSERT INTO t (a) VALUES depth;'],
      ['POSTGRESQL', 'SELECT a FROM t GROUP depth;'],
    ]
    it.each(illegal)('%s: %s', async (dbType, sql) => {
      const errors = await validateSql(sql, dbType)
      expect(errors.length).toBeGreaterThan(0)
    }, 60_000)
  })

  it('抑制不影响未支持方言（不加载 parser，直接空结果）', async () => {
    expect(await validateSql('SELECT * FROM tree;', 'ORACLE')).toEqual([])
    expect(await validateSql('SELECT * FROM tree;', 'SQLSERVER')).toEqual([])
  })

  it('真错误与误报混在一条脚本里时，只留真错误', async () => {
    const sql = 'SELECT * FROM tree;\nSELEC * FROM t;\nSELECT * FROM type;'
    const errors = await validateSql(sql, 'MYSQL')
    expect(errors).toHaveLength(1)
    expect(errors[0].startLine).toBe(2)
  }, 60_000)

  it('探针次数有上限，成片真错误不会导致无界重解析', async () => {
    // 都会命中「可抑制目标」但探针后仍报错的语句：应当全部保留。
    // 必须显著大于 MAX_PROBES(8)，否则这条断言是空的：若探针预算失效退化成
    // 「每条错误各探一次」，语句数 ≤ 8 时总调用次数仍落在下面的界内，抓不到回归。
    // 20 条时失效会是 1+20=21 次，远超界。代价是这条用例本身要跑约 70s
    // （ANTLR 对成片含错语句的错误恢复是超线性的），故给足超时。
    const STATEMENTS = 20
    const sql = Array.from({ length: STATEMENTS }, () => 'SELECT * FROM t ORDER tree;').join('\n')

    // 这里**直接数 parser.validate 的调用次数**，不拿耗时当代理。
    //
    // 为什么不用墙钟：ANTLR 的错误恢复对「成片含错语句」是超线性的——实测
    // 单次 validate 含错 8976ms vs 同长度合法 38ms（20 条），差两个数量级。
    // 绝对阈值（原先写死 30s）在偏慢的机器上必然翻车，翻的时候反映的是机器状态
    // 而不是回归；改成「相对基线的倍数」也不行，因为基线随语句数超线性涨、
    // 探针次数却被 MAX_PROBES 钉住，比值会反向漂移（实测 20 条 7.2× / 8 条 30.9×）。
    //
    // 真正要守的不变量就是「额外解析次数有界」，那就把它数出来。
    // 包一层真实 MySQL parser 计数，并用 resetModules 拿到干净的 parser 单例缓存
    // （sqlValidator 里的 parsers Map 是模块级的，beforeAll 已经把它填过了）。
    vi.resetModules()
    let validateCalls = 0
    vi.doMock('dt-sql-parser', async () => {
      const real = await vi.importActual<typeof import('dt-sql-parser')>('dt-sql-parser')
      class CountingMySQL extends real.MySQL {
        validate(input: string) {
          validateCalls++
          return super.validate(input)
        }
      }
      return { ...real, MySQL: CountingMySQL }
    })
    const { validateSql: freshValidateSql } = await import('@/utils/workbench/sqlValidator')

    const errors = await freshValidateSql(sql, 'MYSQL')

    // 成片真错误必须全部保留，一条都不能被抑制吞掉。
    expect(errors.length).toBe(STATEMENTS)

    // 1 次首解析 + 最多 MAX_PROBES(8) 次探针 = 9。留 1 次余量到 10：
    // 若探针预算失效退化成「每条错误各探一次」，次数会随语句数线性上涨并突破它。
    expect(validateCalls).toBeGreaterThan(1)
    expect(validateCalls).toBeLessThanOrEqual(10)

    vi.doUnmock('dt-sql-parser')
    vi.resetModules()
  }, 300_000)
})
