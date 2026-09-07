/**
 * 「复制为 CSV / JSON / INSERT SQL」真实 builder 的内容级断言。
 *
 * 链路层（workbench/tree-context-menu.spec.ts）曾把 useResultExport 的
 * buildCsv / buildJson / buildInsertSql 整个 mock 掉，剪贴板文本来自 mock 返回值，
 * 真实生成内容的正确性从未被验证。本文件直接对真实 useResultExport 逐字节断言：
 *   - CSV：BOM / 表头 / null 与空串区分 / 0 保真 / 逗号·引号·换行·中文转义
 *   - JSON：结构 / null / 0 保真
 *   - INSERT SQL：四库方言标识符引用、字符串单引号转义、NULL 字面量、数值不加引号
 */
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.mock('element-plus', () => ({
  ElMessage: { warning: vi.fn(), success: vi.fn(), error: vi.fn() }
}))

import { useResultExport, type ResultState } from '../../utils/resultExport'

function setup(state: ResultState, rows: Record<string, unknown>[], dbType = 'MYSQL') {
  return useResultExport(ref(state), ref(rows), dbType)
}

const columns = [
  { prop: 'id', label: '编号' },
  { prop: 'amount', label: 'amount' },
  { prop: 'status', label: 'status' },
  { prop: 'note', label: 'note' },
]

describe('buildCsv（真实 builder）', () => {
  it('表头取列 label，带 BOM 前缀，行分隔为 \\n', () => {
    const api = setup(
      { columns, tableName: 'orders' },
      [{ id: 1, amount: 9.5, status: 'PAID', note: 'ok' }]
    )
    expect(api.buildCsv()).toBe('﻿编号,amount,status,note\n1,9.5,PAID,ok')
  })

  it('null → \\N，空字符串 → 空单元格，两者可区分；0 / false 保真', () => {
    const api = setup(
      { columns, tableName: 'orders' },
      [
        { id: 0, amount: null, status: '', note: 'x' },
        { id: 1, amount: 0, status: 'a', note: null },
      ]
    )
    expect(api.buildCsv()).toBe(
      '﻿编号,amount,status,note\n' +
      '0,\\N,,x\n' +
      '1,0,a,\\N'
    )
  })

  it('含逗号 / 双引号 / 换行的值按 RFC4180 加引号并双写引号', () => {
    const api = setup(
      { columns, tableName: 'orders' },
      [{ id: 1, amount: 1, status: 'a', note: '含,逗号' },
       { id: 2, amount: 2, status: 'b', note: '他说"你好"' },
       { id: 3, amount: 3, status: 'c', note: '第一行\n第二行' }]
    )
    expect(api.buildCsv()).toBe(
      '﻿编号,amount,status,note\n' +
      '1,1,a,"含,逗号"\n' +
      '2,2,b,"他说""你好"""\n' +
      '3,3,c,"第一行\n第二行"'
    )
  })

  it('中文与 emoji 原样保留，不做 unicode 转义；不需要引号的值不加引号', () => {
    const api = setup(
      { columns, tableName: 'orders' },
      [{ id: 1, amount: 1, status: '已支付', note: '中文备注🚀' }]
    )
    expect(api.buildCsv()).toBe('﻿编号,amount,status,note\n1,1,已支付,中文备注🚀')
  })

  it('危险公式前缀文本加单引号中和，普通负数保持数值格式', () => {
    const api = setup(
      { columns, tableName: 'orders' },
      [
        { id: 1, amount: -9.5, status: '=1+1', note: '@SUM(A1:A2)' },
        { id: 2, amount: 3, status: '+cmd', note: '-cmd' },
      ]
    )
    expect(api.buildCsv()).toBe(
      "﻿编号,amount,status,note\n" +
      "1,-9.5,'=1+1,'@SUM(A1:A2)\n" +
      "2,3,'+cmd,'-cmd"
    )
  })
})

describe('buildJson（真实 builder）', () => {
  it('数组结构，键取列 prop 而非 label，缩进 2 空格', () => {
    const api = setup(
      { columns, tableName: 'orders' },
      [{ id: 1, amount: 9.5, status: 'PAID', note: 'ok' }]
    )
    expect(api.buildJson()).toBe(JSON.stringify([{ id: 1, amount: 9.5, status: 'PAID', note: 'ok' }], null, 2))
    // 键是 prop（id），不是 label（编号）
    expect(JSON.parse(api.buildJson())[0]).toHaveProperty('id')
    expect(JSON.parse(api.buildJson())[0]).not.toHaveProperty('编号')
  })

  it('null / 0 / false / 空字符串保真，可与 \\N 文本区分', () => {
    const api = setup(
      { columns, tableName: 'orders' },
      [{ id: 0, amount: null, status: '', note: 'x' }]
    )
    const parsed = JSON.parse(api.buildJson())
    expect(parsed).toEqual([{ id: 0, amount: null, status: '', note: 'x' }])
    expect(parsed[0].amount).toBeNull()
    expect(parsed[0].id).toBe(0)
    expect(parsed[0].status).toBe('')
  })
})

describe('buildInsertSql（真实 builder）', () => {
  const insertRows = [
    { id: 1, amount: 99.5, status: 'PAID', note: "o'clock" },
    { id: 2, amount: 0, status: null, note: '' },
  ]

  it('MySQL：反引号引用，字符串单引号双写转义，NULL 字面量，数值不加引号', () => {
    const api = setup(
      { columns, tableName: 'orders', dbType: 'MYSQL', exportQualifiedName: ['demo', 'orders'] },
      insertRows
    )
    expect(api.buildInsertSql()).toBe(
      "INSERT INTO `demo`.`orders` (`id`, `amount`, `status`, `note`) VALUES (1, 99.5, 'PAID', 'o''clock');\n" +
      "INSERT INTO `demo`.`orders` (`id`, `amount`, `status`, `note`) VALUES (2, 0, NULL, '');"
    )
  })

  it('PostgreSQL：双引号引用，限定段取 schema', () => {
    const api = setup(
      { columns, tableName: 'orders', dbType: 'POSTGRESQL', exportQualifiedName: ['public', 'orders'] },
      insertRows
    )
    expect(api.buildInsertSql()).toBe(
      "INSERT INTO \"public\".\"orders\" (\"id\", \"amount\", \"status\", \"note\") VALUES (1, 99.5, 'PAID', 'o''clock');\n" +
      "INSERT INTO \"public\".\"orders\" (\"id\", \"amount\", \"status\", \"note\") VALUES (2, 0, NULL, '');"
    )
  })

  it('Oracle：双引号引用（与 PG 同族），限定段取 schema', () => {
    const api = setup(
      { columns, tableName: 'EMP', dbType: 'ORACLE', exportQualifiedName: ['HR', 'EMP'] },
      insertRows
    )
    expect(api.buildInsertSql()).toContain('INSERT INTO "HR"."EMP" ("id", "amount", "status", "note") VALUES (1, 99.5')
  })

  it('SQLServer：方括号引用，] 双写转义', () => {
    const api = setup(
      {
        columns: [{ prop: 'id', label: 'id' }, { prop: 'na]me', label: 'na]me' }],
        tableName: 'ORDERS', dbType: 'SQLSERVER', exportQualifiedName: ['dbo', 'ORDERS'],
      },
      [{ id: 1, 'na]me': 'x' }]
    )
    expect(api.buildInsertSql()).toBe(
      "INSERT INTO [dbo].[ORDERS] ([id], [na]]me]) VALUES (1, 'x');"
    )
  })

  it('布尔值 → TRUE/FALSE 字面量；多行以 \\n 连接且每行带分号', () => {
    const api = setup(
      {
        columns: [{ prop: 'id', label: 'id' }, { prop: 'active', label: 'active' }],
        tableName: 'users', dbType: 'MYSQL',
      },
      [{ id: 1, active: true }, { id: 2, active: false }]
    )
    expect(api.buildInsertSql()).toBe(
      'INSERT INTO `users` (`id`, `active`) VALUES (1, TRUE);\n' +
      'INSERT INTO `users` (`id`, `active`) VALUES (2, FALSE);'
    )
  })

  it('PostgreSQL 导出布尔值使用 TRUE/FALSE', () => {
    const api = setup(
      {
        columns: [{ prop: 'active', label: 'active' }],
        tableName: 'users', dbType: 'POSTGRESQL',
      },
      [{ active: true }, { active: false }]
    )
    expect(api.buildInsertSql()).toBe(
      'INSERT INTO "users" ("active") VALUES (TRUE);\n' +
      'INSERT INTO "users" ("active") VALUES (FALSE);'
    )
  })

  it('带前导零的数值形字符串加引号，规范数字仍裸输出', () => {
    // '001' / '013800138000' 裸输出会被当数值解析而丢掉前导零，必须加引号保真；
    // 0 / -1.5 / 0.5 是规范数字字面量，继续裸输出
    const api = setup(
      {
        columns: [{ prop: 'code', label: 'code' }],
        tableName: 't', dbType: 'MYSQL',
      },
      [{ code: '001' }, { code: '-1.5' }, { code: '1a' }, { code: '013800138000' }, { code: '0' }, { code: '0.5' }, { code: '-007' }]
    )
    expect(api.buildInsertSql()).toBe(
      "INSERT INTO `t` (`code`) VALUES ('001');\n" +
      'INSERT INTO `t` (`code`) VALUES (-1.5);\n' +
      "INSERT INTO `t` (`code`) VALUES ('1a');\n" +
      "INSERT INTO `t` (`code`) VALUES ('013800138000');\n" +
      'INSERT INTO `t` (`code`) VALUES (0);\n' +
      'INSERT INTO `t` (`code`) VALUES (0.5);\n' +
      "INSERT INTO `t` (`code`) VALUES ('-007');"
    )
  })

  it('dbType 缺省时回退到 useResultExport 第三个参数', () => {
    const api = setup(
      { columns, tableName: 'orders', exportQualifiedName: ['public', 'orders'] },
      [{ id: 1, amount: 1, status: 'a', note: 'b' }],
      'POSTGRESQL'
    )
    expect(api.buildInsertSql()).toContain('INSERT INTO "public"."orders"')
  })
})
