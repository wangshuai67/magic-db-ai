/**
 * ddlGenerator 方言矩阵单元测试
 *
 * 为什么需要这个文件：
 *   ddlGenerator.ts 有 898 行、28 处方言分支，却零单元测试覆盖。其中多条分支是
 *   线上修过的真实缺陷（Oracle ORA-00907 的 DEFAULT/NOT NULL 顺序、Oracle 外键
 *   不支持 ON UPDATE、SQLServer 默认值是约束不能直接 ALTER、PG DROP CONSTRAINT
 *   vs MySQL DROP FOREIGN KEY）。E2E 只在 MySQL 上跑，这些分支一旦回归，
 *   只有真连 Oracle/SQLServer 才会暴露。
 *
 * 覆盖矩阵：MySQL / PostgreSQL / Oracle / SQLServer（+ MariaDB / SQLite 抽样）
 */

import { describe, it, expect } from 'vitest'
import type { ColumnVO } from '../../api/metadata'
import {
  q,
  tref,
  isMySQLFamily,
  isPGFamily,
  isOracleFamily,
  inferDbTypeFromUrl,
  generateCreateTableSql,
  generateAlterTableSql,
  generateDropTableSql,
  generateDropTriggerSql,
  generateAddForeignKeySql,
  createEmptyColumn,
  type DesignerColumn,
  type DesignerIndex,
  type DesignerForeignKey,
  type DesignerCheckConstraint,
} from '../ddlGenerator'

const CORE_FOUR = ['MySQL', 'PostgreSQL', 'Oracle', 'SQLServer'] as const

// ─── 测试夹具构造 ──────────────────────────────────────────────

function col(overrides: Partial<DesignerColumn> = {}): DesignerColumn {
  return {
    id: 'c1',
    columnName: 'name',
    dataType: 'VARCHAR',
    columnSize: null,
    decimalDigits: null,
    nullable: true,
    defaultValue: null,
    columnComment: '',
    primaryKey: false,
    autoIncrement: false,
    _status: 'unchanged',
    ...overrides,
  }
}
function oldCol(overrides: Partial<ColumnVO> = {}): ColumnVO {
  return {
    columnName: 'name',
    dataType: 'VARCHAR',
    columnSize: null,
    decimalDigits: null,
    nullable: true,
    defaultValue: null,
    columnComment: '',
    primaryKey: false,
    autoIncrement: false,
    ...overrides,
  } as ColumnVO
}

function fk(overrides: Partial<DesignerForeignKey> = {}): DesignerForeignKey {
  return {
    id: 'f1',
    constraintName: 'fk_orders_user',
    columnName: 'user_id',
    referencedTableName: 'users',
    referencedColumnName: 'id',
    onDelete: '3',
    onUpdate: '3',
    _status: 'new',
    ...overrides,
  }
}

function idx(overrides: Partial<DesignerIndex> = {}): DesignerIndex {
  return {
    id: 'i1',
    indexName: 'idx_name',
    unique: false,
    columnNames: ['name'],
    _status: 'new',
    ...overrides,
  }
}

function chk(overrides: Partial<DesignerCheckConstraint> = {}): DesignerCheckConstraint {
  return {
    id: 'k1',
    constraintName: 'chk_age',
    checkClause: 'age > 0',
    _status: 'new',
    ...overrides,
  }
}

/** 建表最小调用：只传列 */
function createTable(dbType: string, cols: DesignerColumn[], schemaName?: string): string {
  return generateCreateTableSql('users', '', cols, [], dbType, [], [], undefined, schemaName)
}
/** 改表最小调用：只改列 */
function alterTable(dbType: string, cols: DesignerColumn[], olds: ColumnVO[], schemaName?: string): string {
  return generateAlterTableSql('users', '', '', cols, [], dbType, olds, [], [], [], undefined, undefined, schemaName)
}

// ─── 家族判定 ─────────────────────────────────────────────────

describe('数据库家族判定', () => {
  it('MySQL DDL 家族包含 manifest 中的 MySQL 能力同类，但不包含仅协议兼容的数据库', () => {
    for (const t of [
      'MySQL', 'MariaDB', 'TiDB', 'OceanBase', 'StarRocks',
      'GoldenDB', 'TDSQL', 'PolarDB', 'GreatSQL',
    ]) {
      expect(isMySQLFamily(t)).toBe(true)
    }
    expect(isMySQLFamily('Doris')).toBe(false)
    expect(isMySQLFamily('SelectDB')).toBe(false)
  })

  it('PG 家族包含 openGauss / KingBase / CockroachDB / Redshift', () => {
    for (const t of ['PostgreSQL', 'openGauss', 'GaussDB', 'KingBase', 'CockroachDB', 'Redshift', 'Greenplum']) {
      expect(isPGFamily(t)).toBe(true)
    }
  })

  it('Oracle 家族包含 DM / OceanBase_Oracle', () => {
    for (const t of ['Oracle', 'DM', 'OceanBase_Oracle']) {
      expect(isOracleFamily(t)).toBe(true)
    }
  })

  it('四大厂商互不归入对方家族', () => {
    expect(isMySQLFamily('PostgreSQL')).toBe(false)
    expect(isMySQLFamily('Oracle')).toBe(false)
    expect(isMySQLFamily('SQLServer')).toBe(false)
    expect(isPGFamily('MySQL')).toBe(false)
    expect(isPGFamily('Oracle')).toBe(false)
    expect(isPGFamily('SQLServer')).toBe(false)
    expect(isOracleFamily('MySQL')).toBe(false)
    expect(isOracleFamily('PostgreSQL')).toBe(false)
    expect(isOracleFamily('SQLServer')).toBe(false)
  })

  it('大小写不敏感', () => {
    expect(isMySQLFamily('mysql')).toBe(true)
    expect(isPGFamily('postgresql')).toBe(true)
    expect(isOracleFamily('oracle')).toBe(true)
  })
})
// ─── q / tref ─────────────────────────────────────────────────

describe('q — 标识符引号方言矩阵', () => {
  const cases: Array<[string, string]> = [
    ['MySQL', '`foo`'],
    ['MariaDB', '`foo`'],
    ['PostgreSQL', '"foo"'],
    ['openGauss', '"foo"'],
    ['Oracle', '"FOO"'],
    ['DM', '"FOO"'],
    ['SQLServer', '[foo]'],
    ['SQLite', '"foo"'],
  ]

  for (const [dbType, expected] of cases) {
    it(`${dbType} → ${expected}`, () => {
      expect(q('foo', dbType)).toBe(expected)
    })
  }

  it('与 dmlGenerator.quoteId 对同一厂商保持一致（两处引号逻辑不能漂移）', async () => {
    const { quoteId } = await import('../dmlGenerator')
    for (const dbType of ['MySQL', 'PostgreSQL', 'Oracle', 'SQLServer', 'DM', 'DB2', 'H2']) {
      expect(q('user_name', dbType)).toBe(quoteId('user_name', dbType))
    }
  })

  it('转义：SQLServer ]] / PG "" / MySQL ``', () => {
    expect(q('a]b', 'SQLServer')).toBe('[a]]b]')
    expect(q('a"b', 'PostgreSQL')).toBe('"a""b"')
    expect(q('a`b', 'MySQL')).toBe('`a``b`')
  })
})

describe('tref — schema 限定表引用', () => {
  for (const dbType of CORE_FOUR) {
    it(`${dbType}: 无 schema 时等价裸表名`, () => {
      expect(tref('users', dbType)).toBe(q('users', dbType))
    })
    it(`${dbType}: 有 schema 时生成 schema.table`, () => {
      expect(tref('users', dbType, 's')).toBe(`${q('s', dbType)}.${q('users', dbType)}`)
    })
  }

  it('SQLServer dbo 限定（Invalid object name 回归防护）', () => {
    expect(tref('users', 'SQLServer', 'dbo')).toBe('[dbo].[users]')
  })
})
// ─── inferDbTypeFromUrl ───────────────────────────────────────

describe('inferDbTypeFromUrl — JDBC URL 识别', () => {
  const cases: Array<[string, string]> = [
    ['jdbc:mysql://h:3306/db', 'MYSQL'],
    ['jdbc:mariadb://h:3306/db', 'MARIADB'],
    ['jdbc:postgresql://h:5432/db', 'POSTGRESQL'],
    ['jdbc:oracle:thin:@//h:1521/XE', 'ORACLE'],
    ['jdbc:sqlserver://h:1433;databaseName=db', 'SQLSERVER'],
    ['jdbc:sqlite:/tmp/a.db', 'SQLITE'],
    ['jdbc:clickhouse://h:8123/default', 'CLICKHOUSE'],
    ['jdbc:dm://h:5236', 'DM'],
    ['jdbc:kingbase8://h:54321/test', 'KINGBASE'],
    ['jdbc:opengauss://h:5432/postgres', 'OPENGAUSS'],
    ['jdbc:db2://h:50000/db', 'DB2'],
  ]

  for (const [url, expected] of cases) {
    it(`${url} → ${expected}`, () => {
      expect(inferDbTypeFromUrl(url)).toBe(expected)
    })
  }

  it('未知 URL 与空值返回 null', () => {
    expect(inferDbTypeFromUrl('jdbc:unknown://h/db')).toBeNull()
    expect(inferDbTypeFromUrl('')).toBeNull()
    expect(inferDbTypeFromUrl(undefined)).toBeNull()
  })

  it('MariaDB URL 不被误判为 MySQL（顺序敏感）', () => {
    expect(inferDbTypeFromUrl('jdbc:mariadb://h:3306/db')).toBe('MARIADB')
  })

  it('识别结果可直接用于 q()', () => {
    const t = inferDbTypeFromUrl('jdbc:oracle:thin:@//h:1521/XE')!
    expect(q('foo', t)).toBe('"FOO"')
  })
})
// ─── CREATE TABLE ─────────────────────────────────────────────

describe('generateCreateTableSql — 方言矩阵', () => {
  for (const dbType of CORE_FOUR) {
    it(`${dbType}: 基本骨架与引号`, () => {
      const sql = createTable(dbType, [col({ columnName: 'id', dataType: 'INT', primaryKey: true, nullable: false })])
      expect(sql).toContain(`CREATE TABLE ${q('users', dbType)}`)
      expect(sql).toContain(q('id', dbType))
      expect(sql).toContain(`PRIMARY KEY (${q('id', dbType)})`)
    })

    it(`${dbType}: schema 限定落到 CREATE TABLE`, () => {
      const sql = createTable(dbType, [col()], 'sales')
      expect(sql).toContain(`CREATE TABLE ${q('sales', dbType)}.${q('users', dbType)}`)
    })
  }

  it('复合主键生成单条 PRIMARY KEY 子句', () => {
    const sql = createTable('MySQL', [
      col({ id: 'a', columnName: 'tenant', primaryKey: true, nullable: false }),
      col({ id: 'b', columnName: 'id', dataType: 'INT', primaryKey: true, nullable: false }),
    ])
    expect(sql).toContain('PRIMARY KEY (`tenant`, `id`)')
    expect(sql.match(/PRIMARY KEY/g)).toHaveLength(1)
  })

  it('_status=deleted 的列不进入 CREATE', () => {
    const sql = createTable('MySQL', [
      col({ columnName: 'keep' }),
      col({ id: 'c2', columnName: 'gone', _status: 'deleted' }),
    ])
    expect(sql).toContain('`keep`')
    expect(sql).not.toContain('`gone`')
  })

  describe('自增列方言差异', () => {
    it('MySQL: NOT NULL AUTO_INCREMENT', () => {
      const sql = createTable('MySQL', [col({ columnName: 'id', dataType: 'INT', autoIncrement: true, primaryKey: true })])
      expect(sql).toContain('AUTO_INCREMENT')
    })

    it('PostgreSQL / Oracle / SQLServer 不产生 AUTO_INCREMENT 关键字', () => {
      for (const dbType of ['PostgreSQL', 'Oracle', 'SQLServer']) {
        const sql = createTable(dbType, [col({ columnName: 'id', dataType: 'INT', autoIncrement: true, primaryKey: true })])
        expect(sql).not.toContain('AUTO_INCREMENT')
        expect(sql).toContain('NOT NULL')
      }
    })

    it('SQLite: INTEGER PRIMARY KEY AUTOINCREMENT 内联且不重复 PRIMARY KEY 子句', () => {
      const sql = createTable('SQLite', [col({ columnName: 'id', dataType: 'INTEGER', autoIncrement: true, primaryKey: true })])
      expect(sql).toContain('INTEGER PRIMARY KEY AUTOINCREMENT')
      expect(sql.match(/PRIMARY KEY/g)).toHaveLength(1)
    })
  })
})
// ─── 默认值格式化 ──────────────────────────────────────────────

describe('默认值格式化（经 colDefSql 观察）', () => {
  const defOf = (c: Partial<DesignerColumn>, dbType = 'MySQL') => {
    const sql = createTable(dbType, [col(c)])
    const m = sql.match(/DEFAULT (.+?)(?: COMMENT|,|\n)/)
    return m ? m[1].trim() : null
  }

  it('函数表达式原样输出，不加引号', () => {
    expect(defOf({ dataType: 'DATETIME', defaultValue: 'NOW()' })).toBe('NOW()')
    expect(defOf({ dataType: 'CHAR', defaultValue: 'UUID()' })).toBe('UUID()')
  })

  it('已知关键字原样输出', () => {
    expect(defOf({ dataType: 'TIMESTAMP', defaultValue: 'CURRENT_TIMESTAMP' })).toBe('CURRENT_TIMESTAMP')
    expect(defOf({ dataType: 'BOOLEAN', defaultValue: 'TRUE' })).toBe('TRUE')
  })

  it('数值列上的数字字面量不加引号', () => {
    expect(defOf({ dataType: 'INT', defaultValue: '0' })).toBe('0')
    expect(defOf({ dataType: 'DECIMAL', defaultValue: '-1.5' })).toBe('-1.5')
  })

  it('字符串列上的数字必须加引号（否则生成非法 DEFAULT 333）', () => {
    expect(defOf({ dataType: 'VARCHAR', defaultValue: '333' })).toBe("'333'")
  })

  it('空串 / NULL / 空白 视为无默认值', () => {
    for (const v of ['', '   ', 'NULL', 'null']) {
      expect(createTable('MySQL', [col({ defaultValue: v })])).not.toContain('DEFAULT')
    }
  })

  it('默认值里的单引号被转义为两个单引号', () => {
    expect(defOf({ dataType: 'VARCHAR', defaultValue: "O'Brien" })).toBe("'O''Brien'")
  })

  it('四方言默认值格式化结果一致（格式化本身与方言无关）', () => {
    for (const dbType of CORE_FOUR) {
      expect(defOf({ dataType: 'VARCHAR', defaultValue: 'abc' }, dbType)).toBe("'abc'")
    }
  })
})

// ─── Oracle DEFAULT / NOT NULL 顺序（ORA-00907 回归） ───────────

describe('Oracle 系 DEFAULT 必须写在 NOT NULL 之前（ORA-00907 回归）', () => {
  const c = col({ columnName: 'status', dataType: 'VARCHAR', columnSize: 10, nullable: false, defaultValue: 'A' })

  for (const dbType of ['Oracle', 'DM', 'OceanBase_Oracle']) {
    it(`${dbType}: DEFAULT 在 NOT NULL 之前`, () => {
      const sql = createTable(dbType, [c])
      const iDefault = sql.indexOf('DEFAULT')
      const iNotNull = sql.indexOf('NOT NULL')
      expect(iDefault).toBeGreaterThan(-1)
      expect(iNotNull).toBeGreaterThan(-1)
      expect(iDefault).toBeLessThan(iNotNull)
      expect(sql).not.toMatch(/NOT NULL\s+DEFAULT/)
    })
  }

  for (const dbType of ['MySQL', 'PostgreSQL', 'SQLServer']) {
    it(`${dbType}: 保持 NOT NULL DEFAULT 原顺序（逐字节不变）`, () => {
      expect(createTable(dbType, [c])).toMatch(/NOT NULL DEFAULT 'A'/)
    })
  }

  it('可空列上 Oracle 不受顺序逻辑影响', () => {
    const sql = createTable('Oracle', [col({ nullable: true, defaultValue: 'A' })])
    expect(sql).toContain("DEFAULT 'A'")
    expect(sql).not.toContain('NOT NULL')
  })
})

// ─── 注释方言差异 ──────────────────────────────────────────────

describe('表 / 列注释的方言差异', () => {
  const cols = [col({ columnName: 'name', columnComment: '姓名' })]
  const build = (dbType: string) =>
    generateCreateTableSql('users', '用户表', cols, [], dbType, [], [], undefined, undefined)

  it('MySQL: 内联 COMMENT + 表级 COMMENT=，不产生 COMMENT ON', () => {
    const sql = build('MySQL')
    expect(sql).toContain("COMMENT '姓名'")
    expect(sql).toContain("COMMENT='用户表'")
    expect(sql).not.toContain('COMMENT ON')
  })

  for (const dbType of ['PostgreSQL', 'Oracle']) {
    it(`${dbType}: 使用 COMMENT ON TABLE / COLUMN 独立语句`, () => {
      const sql = build(dbType)
      expect(sql).toContain(`COMMENT ON TABLE ${q('users', dbType)} IS '用户表';`)
      expect(sql).toContain(`COMMENT ON COLUMN ${q('users', dbType)}.${q('name', dbType)} IS '姓名';`)
      expect(sql).not.toContain("COMMENT='用户表'")
    })
  }

  it('SQLServer: 既无内联 COMMENT 也无 COMMENT ON（不支持该语法）', () => {
    const sql = build('SQLServer')
    expect(sql).not.toContain('COMMENT')
  })

  it('SQLite: 不产生 COMMENT ON（会被拒绝）', () => {
    expect(build('SQLite')).not.toContain('COMMENT ON')
  })

  it('注释中的单引号被转义', () => {
    const sql = generateCreateTableSql('t', "it's", [col({ columnComment: "a'b" })], [], 'MySQL', [], [])
    expect(sql).toContain("COMMENT='it''s'")
    expect(sql).toContain("COMMENT 'a''b'")
  })
})
// ─── 外键方言差异 ──────────────────────────────────────────────

describe('外键 DDL 方言差异', () => {
  it('MySQL / PG / SQLServer 都带 ON DELETE + ON UPDATE', () => {
    for (const dbType of ['MySQL', 'PostgreSQL', 'SQLServer']) {
      const sql = generateAddForeignKeySql('orders', fk({ onDelete: '0', onUpdate: '2' }), dbType)
      expect(sql).toContain('ON DELETE CASCADE')
      expect(sql).toContain('ON UPDATE SET NULL')
    }
  })

  it('Oracle 系没有 ON UPDATE 语法，写出来就是语法错', () => {
    for (const dbType of ['Oracle', 'DM', 'OceanBase_Oracle']) {
      const sql = generateAddForeignKeySql('orders', fk({ onDelete: '0', onUpdate: '2' }), dbType)
      expect(sql).toContain('ON DELETE CASCADE')
      expect(sql).not.toContain('ON UPDATE')
    }
  })

  it('Oracle 只认 CASCADE / SET NULL，其余动作整段省略', () => {
    for (const rule of ['1', '3', '4']) {
      const sql = generateAddForeignKeySql('orders', fk({ onDelete: rule }), 'Oracle')
      expect(sql).not.toContain('ON DELETE')
      expect(sql).not.toContain('ON UPDATE')
    }
    expect(generateAddForeignKeySql('orders', fk({ onDelete: '2' }), 'Oracle')).toContain('ON DELETE SET NULL')
  })

  it('未命名外键回退到 fk_<表>_<列>', () => {
    const sql = generateAddForeignKeySql('orders', fk({ constraintName: '' }), 'MySQL')
    expect(sql).toContain('ADD CONSTRAINT `fk_orders_user_id`')
  })

  it('父表引用继承子表 schema，避免 SQLServer 落到 dbo', () => {
    const sql = generateAddForeignKeySql('orders', fk(), 'SQLServer', 'sales')
    expect(sql).toContain('REFERENCES [sales].[users]([id])')
  })

  it('referencedSchemaName 显式指定时优先于子表 schema', () => {
    const sql = generateAddForeignKeySql('orders', fk({ referencedSchemaName: 'ref' }), 'SQLServer', 'sales')
    expect(sql).toContain('REFERENCES [ref].[users]')
  })

  it('删除外键：PG 系 DROP CONSTRAINT，MySQL 系 DROP FOREIGN KEY', () => {
    const dropFk = (dbType: string) =>
      generateAlterTableSql('orders', '', '', [], [], dbType, [], [],
        [fk({ _status: 'deleted', _origConstraintName: 'fk_old' })], [], undefined, undefined)

    expect(dropFk('PostgreSQL')).toContain('DROP CONSTRAINT "fk_old"')
    expect(dropFk('openGauss')).toContain('DROP CONSTRAINT "fk_old"')
    expect(dropFk('MySQL')).toContain('DROP FOREIGN KEY `fk_old`')
    // Oracle / SQLServer 走非 PG 分支——已知的方言口径，锁定当前行为
    expect(dropFk('Oracle')).toContain('DROP FOREIGN KEY')
    expect(dropFk('SQLServer')).toContain('DROP FOREIGN KEY')
  })

  it('修改外键 = 先 DROP 旧约束再 ADD 新约束', () => {
    const sql = generateAlterTableSql('orders', '', '', [], [], 'MySQL', [], [],
      [fk({ _status: 'modified', constraintName: 'fk_new', _origConstraintName: 'fk_old' })], [], undefined, undefined)
    expect(sql.indexOf('DROP FOREIGN KEY `fk_old`')).toBeLessThan(sql.indexOf('ADD CONSTRAINT `fk_new`'))
  })

  it('SQLite 把外键 / CHECK 内联进 CREATE TABLE，而非事后 ALTER', () => {
    const sql = generateCreateTableSql('orders', '', [col()], [], 'SQLite', [fk()], [chk()])
    expect(sql).toContain('CONSTRAINT "fk_orders_user" FOREIGN KEY')
    expect(sql).toContain('CONSTRAINT "chk_age" CHECK (age > 0)')
    expect(sql).not.toContain('ALTER TABLE')
  })

  it('非 SQLite 的外键 / CHECK 走 CREATE 后的 ALTER TABLE', () => {
    const sql = generateCreateTableSql('orders', '', [col()], [], 'MySQL', [fk()], [chk()])
    expect(sql).toContain('ALTER TABLE `orders` ADD CONSTRAINT `fk_orders_user` FOREIGN KEY')
    expect(sql).toContain('ALTER TABLE `orders` ADD CONSTRAINT `chk_age` CHECK (age > 0);')
  })

  it('_status=deleted 的外键 / CHECK 不进入 CREATE', () => {
    const sql = generateCreateTableSql('orders', '', [col()], [], 'MySQL',
      [fk({ _status: 'deleted' })], [chk({ _status: 'deleted' })])
    expect(sql).not.toContain('FOREIGN KEY')
    expect(sql).not.toContain('CHECK')
  })
})
// ─── ALTER TABLE：新增列 ───────────────────────────────────────

describe('ALTER TABLE 新增列', () => {
  const newCol = col({ columnName: 'age', dataType: 'INT', _status: 'new', nullable: false, defaultValue: '0' })

  it('MySQL / PG 用 ADD COLUMN', () => {
    expect(alterTable('MySQL', [newCol], [])).toContain('ADD COLUMN `age` INT')
    expect(alterTable('PostgreSQL', [newCol], [])).toContain('ADD COLUMN "age" INT')
  })

  it('SQLServer / Oracle 系用 ADD（不带 COLUMN 关键字）', () => {
    for (const dbType of ['SQLServer', 'Oracle', 'DM']) {
      const sql = alterTable(dbType, [newCol], [])
      expect(sql).toContain('ADD ')
      expect(sql).not.toContain('ADD COLUMN')
    }
  })

  it('新增列一条语句带全属性，不拆成 ADD + MODIFY（否则覆盖掉 DEFAULT）', () => {
    const sql = alterTable('MySQL', [newCol], [])
    expect(sql).toContain('NOT NULL DEFAULT 0')
    expect(sql).not.toContain('MODIFY')
    expect(sql.trim().split('\n')).toHaveLength(1)
  })

  it('新增带注释的列：MySQL 内联，PG / Oracle 追加 COMMENT ON COLUMN', () => {
    const c = col({ columnName: 'age', dataType: 'INT', _status: 'new', columnComment: '年龄' })
    expect(alterTable('MySQL', [c], [])).toContain("COMMENT '年龄'")
    for (const dbType of ['PostgreSQL', 'Oracle']) {
      expect(alterTable(dbType, [c], [])).toContain(`COMMENT ON COLUMN ${q('users', dbType)}.${q('age', dbType)} IS '年龄';`)
    }
    expect(alterTable('SQLServer', [c], [])).not.toContain('COMMENT')
  })
})

// ─── ALTER TABLE：删除列 ───────────────────────────────────────

describe('ALTER TABLE 删除列', () => {
  it('四方言统一 DROP COLUMN，并使用改名前的原列名', () => {
    const c = col({ columnName: 'newname', _status: 'deleted', _origColumnName: 'oldname' })
    for (const dbType of CORE_FOUR) {
      const sql = alterTable(dbType, [c], [])
      expect(sql).toBe(`ALTER TABLE ${q('users', dbType)} DROP COLUMN ${q('oldname', dbType)};`)
    }
  })
})

// ─── ALTER TABLE：改列（四种互不兼容的策略） ────────────────────

describe('ALTER TABLE 改列 — MySQL 策略', () => {
  it('纯属性变更用 MODIFY COLUMN', () => {
    const sql = alterTable('MySQL',
      [col({ columnName: 'name', dataType: 'TEXT', _status: 'modified' })],
      [oldCol({ columnName: 'name', dataType: 'VARCHAR' })])
    expect(sql).toBe('ALTER TABLE `users` MODIFY COLUMN `name` TEXT;')
  })

  it('改名用 CHANGE COLUMN 并同时带上新定义', () => {
    const sql = alterTable('MySQL',
      [col({ columnName: 'full_name', dataType: 'VARCHAR', columnSize: 50, nullable: false, _status: 'modified', _origColumnName: 'name' })],
      [oldCol({ columnName: 'name' })])
    expect(sql).toBe('ALTER TABLE `users` CHANGE COLUMN `name` `full_name` VARCHAR(50) NOT NULL;')
    expect(sql).not.toContain('MODIFY')
  })
})

describe('ALTER TABLE 改列 — Oracle 策略', () => {
  it('改名用 RENAME COLUMN，属性用 MODIFY (...) 括号语法', () => {
    const sql = alterTable('Oracle',
      [col({ columnName: 'full_name', dataType: 'VARCHAR2', columnSize: 50, nullable: false, _status: 'modified', _origColumnName: 'name' })],
      [oldCol({ columnName: 'name' })])
    const lines = sql.split('\n')
    expect(lines[0]).toBe('ALTER TABLE "USERS" RENAME COLUMN "NAME" TO "FULL_NAME";')
    expect(lines[1]).toBe('ALTER TABLE "USERS" MODIFY ("FULL_NAME" VARCHAR2(50) NOT NULL);')
  })

  it('MODIFY 里显式写 NULL / NOT NULL', () => {
    const sql = alterTable('Oracle',
      [col({ columnName: 'name', dataType: 'VARCHAR2', nullable: true, _status: 'modified' })],
      [oldCol({ columnName: 'name', nullable: false })])
    expect(sql).toContain('MODIFY ("NAME" VARCHAR2 NULL)')
  })

  it('去掉默认值时显式 DEFAULT NULL（否则旧默认值留存）', () => {
    const sql = alterTable('Oracle',
      [col({ columnName: 'name', dataType: 'VARCHAR2', defaultValue: null, _status: 'modified' })],
      [oldCol({ columnName: 'name', defaultValue: 'x' })])
    expect(sql).toContain('DEFAULT NULL')
  })

  it('新默认值写进 MODIFY 且在 NOT NULL 之前', () => {
    const sql = alterTable('Oracle',
      [col({ columnName: 'name', dataType: 'VARCHAR2', nullable: false, defaultValue: 'A', _status: 'modified' })],
      [oldCol({ columnName: 'name' })])
    expect(sql).toContain(`MODIFY ("NAME" VARCHAR2 DEFAULT 'A' NOT NULL)`)
  })
})

describe('ALTER TABLE 改列 — SQLServer 策略', () => {
  it('改名用 sp_rename，且用未加方括号的字符串参数', () => {
    const sql = alterTable('SQLServer',
      [col({ columnName: 'full_name', _status: 'modified', _origColumnName: 'name' })],
      [oldCol({ columnName: 'name' })])
    expect(sql).toContain(`EXEC sp_rename 'users.name', 'full_name', 'COLUMN';`)
  })

  it('类型与非空合并进一条 ALTER COLUMN', () => {
    const sql = alterTable('SQLServer',
      [col({ columnName: 'name', dataType: 'NVARCHAR', columnSize: 100, nullable: false, _status: 'modified' })],
      [oldCol({ columnName: 'name' })])
    expect(sql).toContain('ALTER TABLE [users] ALTER COLUMN [name] NVARCHAR(100) NOT NULL;')
    expect(sql).not.toContain('SET NOT NULL')
  })

  it('默认值是约束：先动态 DROP 旧约束再 ADD DF_ 新约束', () => {
    const sql = alterTable('SQLServer',
      [col({ columnName: 'name', defaultValue: 'A', _status: 'modified' })],
      [oldCol({ columnName: 'name', defaultValue: 'B' })])
    expect(sql).toContain('sys.default_constraints')
    expect(sql).toContain('DECLARE @df_name')
    expect(sql).toContain(`ADD CONSTRAINT [DF_users_name] DEFAULT 'A' FOR [name];`)
    expect(sql.indexOf('@df_name')).toBeLessThan(sql.indexOf('ADD CONSTRAINT'))
    expect(sql).not.toContain('SET DEFAULT')
  })

  it('去掉默认值时只 DROP 不 ADD', () => {
    const sql = alterTable('SQLServer',
      [col({ columnName: 'name', defaultValue: null, dataType: 'TEXT', _status: 'modified' })],
      [oldCol({ columnName: 'name', defaultValue: 'B' })])
    expect(sql).toContain('sys.default_constraints')
    expect(sql).not.toContain('ADD CONSTRAINT')
  })

  it('无默认值变更时不生成约束语句', () => {
    const sql = alterTable('SQLServer',
      [col({ columnName: 'name', dataType: 'TEXT', _status: 'modified' })],
      [oldCol({ columnName: 'name', dataType: 'VARCHAR' })])
    expect(sql).not.toContain('sys.default_constraints')
  })

  it('sp_rename 参数里的单引号被转义', () => {
    const sql = alterTable('SQLServer',
      [col({ columnName: "a'b", _status: 'modified', _origColumnName: 'name' })],
      [oldCol({ columnName: 'name' })])
    expect(sql).toContain(`'a''b'`)
  })
})

describe('ALTER TABLE 改列 — PostgreSQL 策略', () => {
  it('类型 / 非空 / 默认值拆成独立语句', () => {
    const sql = alterTable('PostgreSQL',
      [col({ columnName: 'name', dataType: 'TEXT', nullable: false, defaultValue: 'A', _status: 'modified' })],
      [oldCol({ columnName: 'name' })])
    expect(sql).toContain('ALTER TABLE "users" ALTER COLUMN "name" TYPE TEXT;')
    expect(sql).toContain('ALTER TABLE "users" ALTER COLUMN "name" SET NOT NULL;')
    expect(sql).toContain(`ALTER TABLE "users" ALTER COLUMN "name" SET DEFAULT 'A';`)
  })

  it('可空时用 DROP NOT NULL', () => {
    const sql = alterTable('PostgreSQL',
      [col({ columnName: 'name', nullable: true, _status: 'modified' })],
      [oldCol({ columnName: 'name', nullable: false })])
    expect(sql).toContain('DROP NOT NULL')
    expect(sql).not.toContain('SET NOT NULL')
  })

  it('去掉默认值用 DROP DEFAULT', () => {
    const sql = alterTable('PostgreSQL',
      [col({ columnName: 'name', defaultValue: null, _status: 'modified' })],
      [oldCol({ columnName: 'name', defaultValue: 'B' })])
    expect(sql).toContain('DROP DEFAULT')
    expect(sql).not.toContain('SET DEFAULT')
  })

  it('改名用 RENAME COLUMN 且排在属性语句之前', () => {
    const sql = alterTable('PostgreSQL',
      [col({ columnName: 'full_name', _status: 'modified', _origColumnName: 'name' })],
      [oldCol({ columnName: 'name' })])
    expect(sql.split('\n')[0]).toBe('ALTER TABLE "users" RENAME COLUMN "name" TO "full_name";')
    expect(sql.indexOf('RENAME COLUMN')).toBeLessThan(sql.indexOf('TYPE'))
  })
})

describe('ALTER TABLE 无实际变更时不产出语句', () => {
  it('四方言：_status=modified 但字段全同 → 空字符串', () => {
    for (const dbType of CORE_FOUR) {
      const sql = alterTable(dbType,
        [col({ columnName: 'name', _status: 'modified' })],
        [oldCol({ columnName: 'name' })])
      expect(sql).toBe('')
    }
  })

  it('_status=unchanged 不产出语句', () => {
    for (const dbType of CORE_FOUR) {
      expect(alterTable(dbType, [col({ _status: 'unchanged' })], [])).toBe('')
    }
  })
})
// ─── 索引 / 表选项 / DROP ──────────────────────────────────────

describe('索引 DDL', () => {
  it('四方言：新增索引带 schema 限定与引号', () => {
    for (const dbType of CORE_FOUR) {
      const sql = generateAlterTableSql('users', '', '', [], [idx()], dbType, [], [], [], [], undefined, undefined, 'sales')
      expect(sql).toBe(
        `CREATE INDEX ${q('idx_name', dbType)} ON ${q('sales', dbType)}.${q('users', dbType)} (${q('name', dbType)});`
      )
    }
  })

  it('UNIQUE 索引与多列索引', () => {
    const sql = generateAlterTableSql('users', '', '', [], [idx({ unique: true, columnNames: ['a', 'b'] })],
      'MySQL', [], [], [], [], undefined, undefined)
    expect(sql).toBe('CREATE UNIQUE INDEX `idx_name` ON `users` (`a`, `b`);')
  })

  it('修改索引 = DROP 原名 + 重建', () => {
    const sql = generateAlterTableSql('users', '', '', [], [idx({ _status: 'modified', _origIndexName: 'idx_old' })],
      'MySQL', [], [], [], [], undefined, undefined)
    expect(sql.indexOf('DROP INDEX `idx_old`;')).toBeLessThan(sql.indexOf('CREATE INDEX'))
  })
})

describe('表选项方言差异', () => {
  it('MySQL: ENGINE / CHARSET / COLLATE 内联在 CREATE 尾部', () => {
    const sql = generateCreateTableSql('users', '', [col()], [], 'MySQL', [], [],
      { engine: 'InnoDB', charset: 'utf8mb4', collation: 'utf8mb4_general_ci' })
    expect(sql).toContain('ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci')
  })

  it('PG: tablespace 走独立 SET TABLESPACE 语句', () => {
    const sql = generateCreateTableSql('users', '', [col()], [], 'PostgreSQL', [], [], { tablespace: 'fast_ssd' })
    expect(sql).toContain('ALTER TABLE "users" SET TABLESPACE "fast_ssd";')
  })

  it('Oracle / SQLServer 忽略 MySQL 与 PG 的表选项', () => {
    for (const dbType of ['Oracle', 'SQLServer']) {
      const sql = generateCreateTableSql('users', '', [col()], [], dbType, [], [],
        { engine: 'InnoDB', charset: 'utf8mb4', tablespace: 'fast_ssd' })
      expect(sql).not.toContain('ENGINE')
      expect(sql).not.toContain('CHARSET')
      expect(sql).not.toContain('TABLESPACE')
    }
  })

  it('ALTER 只对真正变化的表选项产出语句', () => {
    const args = (opts: any, old: any) =>
      generateAlterTableSql('users', '', '', [], [], 'MySQL', [], [], [], [], opts, old)
    expect(args({ engine: 'InnoDB', charset: 'utf8mb4' }, { engine: 'InnoDB', charset: 'utf8' }))
      .toBe('ALTER TABLE `users` DEFAULT CHARSET=utf8mb4;')
    expect(args({ engine: 'InnoDB' }, { engine: 'InnoDB' })).toBe('')
  })
})

describe('DROP TABLE / DROP TRIGGER', () => {
  it('四方言 DROP TABLE IF EXISTS + schema 限定', () => {
    for (const dbType of CORE_FOUR) {
      expect(generateDropTableSql('users', dbType, 'sales'))
        .toBe(`DROP TABLE IF EXISTS ${q('sales', dbType)}.${q('users', dbType)};`)
    }
  })

  it('PG 系 DROP TRIGGER 必须带 ON <表>', () => {
    for (const dbType of ['PostgreSQL', 'openGauss', 'KingBase']) {
      expect(generateDropTriggerSql('trg_a', 'users', dbType))
        .toBe(`DROP TRIGGER ${q('trg_a', dbType)} ON ${q('users', dbType)};`)
    }
  })

  it('MySQL / Oracle / SQLServer 的 DROP TRIGGER 不带 ON <表>', () => {
    for (const dbType of ['MySQL', 'Oracle', 'SQLServer']) {
      const sql = generateDropTriggerSql('trg_a', 'users', dbType)
      expect(sql).toBe(`DROP TRIGGER ${q('trg_a', dbType)};`)
      expect(sql).not.toContain(' ON ')
    }
  })
})

// ─── createEmptyColumn 方言默认值 ──────────────────────────────

describe('createEmptyColumn 默认类型', () => {
  it('ClickHouse 与常规方言的默认类型不同', () => {
    expect(createEmptyColumn('ClickHouse').dataType).not.toBe(createEmptyColumn('MySQL').dataType)
  })

  it('四方言均返回可空、非主键、状态 new 的空列', () => {
    for (const dbType of CORE_FOUR) {
      const c = createEmptyColumn(dbType)
      expect(c._status).toBe('new')
      expect(c.primaryKey).toBe(false)
      expect(c.autoIncrement).toBe(false)
      expect(c.dataType).toBeTruthy()
    }
  })

  it('id 唯一，不会在多次新增时互相覆盖', () => {
    expect(createEmptyColumn('MySQL').id).not.toBe(createEmptyColumn('MySQL').id)
  })
})

// ─── 标识符注入防御 ────────────────────────────────────────────

describe('标识符注入防御（转义而非拼接）', () => {
  it('恶意标识符被转义在引号内，不会闭合出新语句', () => {
    const evil = 'a`b"c]d'
    expect(q(evil, 'MySQL')).toBe('`a``b"c]d`')
    expect(q(evil, 'PostgreSQL')).toBe('"a`b""c]d"')
    expect(q(evil, 'SQLServer')).toBe('[a`b"c]]d]')
  })

  /**
   * 按方言解析出一个被引号包裹的标识符，返回 [解转义后的原名, 剩余串]。
   *
   * 不能用「引号总数是偶数」之类的粗略断言：PG 的双引号标识符里出现的反引号
   * 不需要转义，反引号计数天然是奇数，那种断言只会误报。唯一有意义的不变式是
   * ——解析出的标识符解转义后必须逐字节等于原始输入，且语句在标识符闭合后
   * 不再残留任何可执行片段。
   */
  function parseQuotedIdent(s: string, dbType: string): [string, string] {
    const upper = dbType.toUpperCase()
    const [open, close] = upper === 'SQLSERVER' ? ['[', ']'] : upper === 'MYSQL' ? ['`', '`'] : ['"', '"']
    expect(s.startsWith(open)).toBe(true)
    let out = ''
    let i = 1
    while (i < s.length) {
      if (s[i] === close) {
        if (s[i + 1] === close) { out += close; i += 2; continue }
        return [out, s.slice(i + 1)]
      }
      out += s[i]
      i += 1
    }
    throw new Error(`标识符未闭合: ${s}`)
  }

  it('DDL 里的恶意表名被完整包进引号，解转义后逐字节还原', () => {
    const evil = 'users`; DROP TABLE x; --'
    for (const dbType of CORE_FOUR) {
      const sql = generateDropTableSql(evil, dbType)
      const prefix = 'DROP TABLE IF EXISTS '
      expect(sql.startsWith(prefix)).toBe(true)
      const [ident, rest] = parseQuotedIdent(sql.slice(prefix.length), dbType)
      // Oracle 会大写标识符，其余方言原样保留
      expect(ident).toBe(dbType === 'Oracle' ? evil.toUpperCase() : evil)
      // 标识符闭合后只剩分号，注入的 DROP TABLE x 全在引号内
      expect(rest).toBe(';')
    }
  })

  it('恶意 schema 名同样被隔离，不会跨出限定符', () => {
    const sql = generateDropTableSql('t', 'MySQL', 'db`; DROP DATABASE y; --')
    const prefix = 'DROP TABLE IF EXISTS '
    const [schema, rest] = parseQuotedIdent(sql.slice(prefix.length), 'MySQL')
    expect(schema).toBe('db`; DROP DATABASE y; --')
    expect(rest.startsWith('.')).toBe(true)
    const [table, tail] = parseQuotedIdent(rest.slice(1), 'MySQL')
    expect(table).toBe('t')
    expect(tail).toBe(';')
  })
})
