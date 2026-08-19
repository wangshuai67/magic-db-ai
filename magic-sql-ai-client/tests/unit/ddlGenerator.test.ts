import { describe, it, expect, beforeEach } from 'vitest'
import {
  isMySQLFamily,
  isPGFamily,
  q,
  generateCreateTableSql,
  generateAlterTableSql,
  generateDropTableSql,
  generateDropTriggerSql,
  newColumnId,
  newIndexId,
  newFkId,
  newChkId,
  createEmptyColumn,
  createEmptyIndex,
  createEmptyForeignKey,
  createEmptyCheckConstraint,
  columnVO2Designer,
  indexVO2Designer,
  foreignKeyVO2Designer,
} from '../../src/utils/ddlGenerator'
import type { ColumnVO, IndexVO, ForeignKeyVO } from '../../src/api/metadata'

// ─── DB Family Helpers ──────────────────────────────────────────

describe('isMySQLFamily', () => {
  it('returns true for MYSQL', () => expect(isMySQLFamily('MYSQL')).toBe(true))
  it('returns true for MARIADB', () => expect(isMySQLFamily('MARIADB')).toBe(true))
  it('returns true for OCEANBASE', () => expect(isMySQLFamily('OCEANBASE')).toBe(true))
  it('returns true for TIDB', () => expect(isMySQLFamily('TIDB')).toBe(true))
  it('returns false for DORIS until a dedicated DDL adapter exists', () => expect(isMySQLFamily('DORIS')).toBe(false))
  it('returns true for STARROCKS', () => expect(isMySQLFamily('STARROCKS')).toBe(true))
  it.each(['GOLDENDB', 'TDSQL', 'POLARDB', 'GREATSQL'])('returns true for manifest MySQL peer %s', dbType => {
    expect(isMySQLFamily(dbType)).toBe(true)
  })
  it('keeps protocol-compatible SELECTDB out of designer DDL family', () => {
    expect(isMySQLFamily('SELECTDB')).toBe(false)
  })
  it('returns false for POSTGRESQL', () => expect(isMySQLFamily('POSTGRESQL')).toBe(false))
  it('is case-insensitive', () => expect(isMySQLFamily('mysql')).toBe(true))
})

describe('isPGFamily', () => {
  it('returns true for POSTGRESQL', () => expect(isPGFamily('POSTGRESQL')).toBe(true))
  it('returns true for OPENGAUSS', () => expect(isPGFamily('OPENGAUSS')).toBe(true))
  it('returns true for GAUSSDB', () => expect(isPGFamily('GAUSSDB')).toBe(true))
  it('returns true for COCKROACHDB', () => expect(isPGFamily('COCKROACHDB')).toBe(true))
  it('returns true for DUCKDB', () => expect(isPGFamily('DUCKDB')).toBe(true))
  it('returns false for MYSQL', () => expect(isPGFamily('MYSQL')).toBe(false))
  it('is case-insensitive', () => expect(isPGFamily('postgresql')).toBe(true))
})

// ─── Quoting Function ───────────────────────────────────────────

describe('q (identifier quoting)', () => {
  it('MySQL uses backticks', () => expect(q('table1', 'MYSQL')).toBe('`table1`'))
  it('PG uses double quotes', () => expect(q('table1', 'POSTGRESQL')).toBe('"table1"'))
  it('SQL Server uses brackets', () => expect(q('table1', 'SQLSERVER')).toBe('[table1]'))
  it('SQLite uses double quotes', () => expect(q('table1', 'SQLITE')).toBe('"table1"'))
  it('escapes backticks in MySQL', () => expect(q('a`b', 'MYSQL')).toBe('`a``b`'))
  it('escapes double quotes in PG', () => expect(q('a"b', 'POSTGRESQL')).toBe('"a""b"'))
  it('escapes brackets in SQL Server', () => expect(q('a]b', 'SQLSERVER')).toBe('[a]]b]'))
  it('defaults to backticks for unknown db', () => expect(q('col', 'UNKNOWNDB')).toBe('`col`'))
})

// ─── ID Generators ──────────────────────────────────────────────

describe('ID generators', () => {
  it('newColumnId generates unique ids', () => {
    const a = newColumnId()
    const b = newColumnId()
    expect(a).not.toBe(b)
    expect(a).toMatch(/^col-\d+$/)
  })
  it('newIndexId generates unique ids', () => {
    expect(newIndexId()).toMatch(/^idx-\d+$/)
  })
  it('newFkId generates unique ids', () => {
    expect(newFkId()).toMatch(/^fk-\d+$/)
  })
  it('newChkId generates unique ids', () => {
    expect(newChkId()).toMatch(/^chk-\d+$/)
  })
})

// ─── Factory Functions ──────────────────────────────────────────

describe('createEmptyColumn', () => {
  it('returns a column with sensible defaults', () => {
    const col = createEmptyColumn()
    expect(col.columnName).toBe('')
    expect(col.dataType).toBe('VARCHAR')
    expect(col.columnSize).toBe(255)
    expect(col.nullable).toBe(true)
    expect(col.primaryKey).toBe(false)
    expect(col.autoIncrement).toBe(false)
    expect(col._status).toBe('new')
  })


  it('uses an Oracle-compatible default string type and length', () => {
    const col = createEmptyColumn('Oracle')
    expect(col.dataType).toBe('VARCHAR2')
    expect(col.columnSize).toBe(255)
  })
})

describe('createEmptyIndex', () => {
  it('returns an index with defaults', () => {
    const idx = createEmptyIndex()
    expect(idx.indexName).toBe('')
    expect(idx.unique).toBe(false)
    expect(idx.columnNames).toEqual([''])
    expect(idx._status).toBe('new')
  })
})

describe('createEmptyForeignKey', () => {
  it('returns an FK with defaults', () => {
    const fk = createEmptyForeignKey()
    expect(fk.constraintName).toBe('')
    expect(fk.onDelete).toBe('NO ACTION')
    expect(fk.onUpdate).toBe('NO ACTION')
    expect(fk._status).toBe('new')
  })
})

describe('createEmptyCheckConstraint', () => {
  it('returns a check with defaults', () => {
    const chk = createEmptyCheckConstraint()
    expect(chk.constraintName).toBe('')
    expect(chk.checkClause).toBe('')
    expect(chk._status).toBe('new')
  })
})

// ─── VO → Designer Converters ──────────────────────────────────

describe('columnVO2Designer', () => {
  it('maps fields correctly', () => {
    const vo: ColumnVO = {
      columnName: 'id',
      dataType: 'INT',
      columnSize: 10,
      decimalDigits: 0,
      nullable: false,
      defaultValue: null,
      columnComment: 'PK',
      primaryKey: true,
      autoIncrement: true,
    }
    const col = columnVO2Designer(vo)
    expect(col.columnName).toBe('id')
    expect(col.dataType).toBe('INT')
    expect(col.nullable).toBe(false)
    expect(col.primaryKey).toBe(true)
    expect(col._status).toBe('unchanged')
    expect(col._origColumnName).toBe('id')
    expect(col._required).toBe(true)
  })
})

describe('indexVO2Designer', () => {
  it('maps fields correctly', () => {
    const vo: IndexVO = { indexName: 'idx_name', unique: true, columnNames: ['name'] }
    const idx = indexVO2Designer(vo)
    expect(idx.indexName).toBe('idx_name')
    expect(idx.unique).toBe(true)
    expect(idx.columnNames).toEqual(['name'])
    expect(idx._status).toBe('unchanged')
  })
})

describe('foreignKeyVO2Designer', () => {
  it('maps rule codes to strings', () => {
    const vo: ForeignKeyVO = {
      constraintName: 'fk_order_user',
      columnName: 'user_id',
      referencedTableName: 'users',
      referencedColumnName: 'id',
      deleteRule: 0,
      updateRule: 1,
    }
    const fk = foreignKeyVO2Designer(vo)
    expect(fk.onDelete).toBe('CASCADE')
    expect(fk.onUpdate).toBe('RESTRICT')
    expect(fk._origConstraintName).toBe('fk_order_user')
  })

  it('defaults to NO ACTION for undefined rules', () => {
    const vo: ForeignKeyVO = {
      constraintName: 'fk1',
      columnName: 'c',
      referencedTableName: 't',
      referencedColumnName: 'r',
    }
    const fk = foreignKeyVO2Designer(vo)
    expect(fk.onDelete).toBe('NO ACTION')
    expect(fk.onUpdate).toBe('NO ACTION')
  })
})

// ─── CREATE TABLE ───────────────────────────────────────────────

describe('generateCreateTableSql', () => {
  const baseCols = () => [
    { id: 'c1', columnName: 'id', dataType: 'INT', columnSize: null, decimalDigits: null, nullable: false, defaultValue: null, columnComment: '主键', primaryKey: true, autoIncrement: true, _status: 'new' as const },
    { id: 'c2', columnName: 'name', dataType: 'VARCHAR', columnSize: 100, decimalDigits: null, nullable: false, defaultValue: null, columnComment: '姓名', primaryKey: false, autoIncrement: false, _status: 'new' as const },
    { id: 'c3', columnName: 'age', dataType: 'INT', columnSize: null, decimalDigits: null, nullable: true, defaultValue: '0', columnComment: '', primaryKey: false, autoIncrement: false, _status: 'new' as const },
  ]

  it('generates MySQL CREATE TABLE with backtick quoting', () => {
    const sql = generateCreateTableSql('users', '用户表', baseCols(), [], 'MYSQL')
    expect(sql).toContain('CREATE TABLE `users`')
    expect(sql).toContain('`id` INT NOT NULL AUTO_INCREMENT')
    expect(sql).toContain('`name` VARCHAR(100) NOT NULL')
    expect(sql).toContain('`age` INT DEFAULT 0')
    expect(sql).toContain('PRIMARY KEY (`id`)')
    expect(sql.match(/COMMENT '[^']+'/g)).toHaveLength(2)
    expect(sql).not.toContain('COMMENT ON')
    expect(sql).toContain("COMMENT='用户表'")
  })

  it('generates PG CREATE TABLE with double-quote quoting', () => {
    const sql = generateCreateTableSql('users', '用户表', baseCols(), [], 'POSTGRESQL')
    expect(sql).toContain('CREATE TABLE "users"')
    expect(sql).toContain('"id" INT NOT NULL')
    expect(sql).toContain('COMMENT ON TABLE "users" IS \'用户表\'')
    expect(sql).toContain('COMMENT ON COLUMN "users"."id"')
    expect(sql).not.toContain('AUTO_INCREMENT')
  })

  it('generates SQLite CREATE TABLE with embedded FK/CHECK and inline auto-increment PK', () => {
    const sqliteCols = () => [
      { id: 'c1', columnName: 'id', dataType: 'INTEGER', columnSize: null, decimalDigits: null, nullable: false, defaultValue: null, columnComment: '', primaryKey: true, autoIncrement: true, _status: 'new' as const },
      { id: 'c2', columnName: 'name', dataType: 'TEXT', columnSize: null, decimalDigits: null, nullable: false, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false, _status: 'new' as const },
      { id: 'c3', columnName: 'age', dataType: 'INTEGER', columnSize: null, decimalDigits: null, nullable: true, defaultValue: '0', columnComment: '', primaryKey: false, autoIncrement: false, _status: 'new' as const },
    ]
    const fk = [{
      id: 'f1', constraintName: 'fk_user_order', columnName: 'user_id',
      referencedTableName: 'users', referencedColumnName: 'id',
      onDelete: '3', onUpdate: '3', _status: 'new' as const,
    }]
    const chk = [{ id: 'chk1', constraintName: 'chk_age', checkClause: 'age >= 0', _status: 'new' as const }]
    const sql = generateCreateTableSql('orders', '', sqliteCols(), [], 'SQLITE', fk, chk)
    expect(sql).toContain('CREATE TABLE "orders"')
    expect(sql).toContain('"id" INTEGER PRIMARY KEY AUTOINCREMENT')
    expect(sql).not.toContain('PRIMARY KEY ("id")')
    expect(sql).toContain('CONSTRAINT "fk_user_order" FOREIGN KEY ("user_id") REFERENCES "users"("id")')
    expect(sql).toContain('CONSTRAINT "chk_age" CHECK (age >= 0)')
    expect(sql).not.toContain('ALTER TABLE "orders" ADD CONSTRAINT')
  })

  it('does not emit unsupported COMMENT ON statements for SQLite', () => {
    const sql = generateCreateTableSql('users', 'table comment', baseCols(), [], 'SQLITE')
    expect(sql).toContain('CREATE TABLE "users"')
    expect(sql).not.toContain('COMMENT ON TABLE')
    expect(sql).not.toContain('COMMENT ON COLUMN')
    expect(sql).not.toContain('table comment')
  })

  it('generates Oracle comments after CREATE TABLE', () => {
    const sql = generateCreateTableSql('users', '用户表', baseCols(), [], 'ORACLE')
    expect(sql).toContain('CREATE TABLE "USERS"')
    expect(sql).toContain('COMMENT ON TABLE "USERS" IS \'用户表\'')
    expect(sql).toContain('COMMENT ON COLUMN "USERS"."ID"')
    expect(sql).toContain('COMMENT ON COLUMN "USERS"."NAME"')
  })

  it('excludes deleted columns', () => {
    const cols = [
      ...baseCols(),
      { id: 'c4', columnName: 'deleted_col', dataType: 'TEXT', columnSize: null, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false, _status: 'deleted' as const },
    ]
    const sql = generateCreateTableSql('t', '', cols, [], 'MYSQL')
    expect(sql).not.toContain('deleted_col')
  })

  it('includes indexes', () => {
    const idx = [{ id: 'i1', indexName: 'idx_name', unique: false, columnNames: ['name'], _status: 'new' as const }]
    const sql = generateCreateTableSql('users', '', baseCols(), idx, 'MYSQL')
    expect(sql).toContain('CREATE INDEX `idx_name` ON `users` (`name`)')
  })

  it('includes unique indexes', () => {
    const idx = [{ id: 'i1', indexName: 'uk_name', unique: true, columnNames: ['name'], _status: 'new' as const }]
    const sql = generateCreateTableSql('users', '', baseCols(), idx, 'MYSQL')
    expect(sql).toContain('CREATE UNIQUE INDEX `uk_name`')
  })

  it('includes foreign keys', () => {
    const fk = [{
      id: 'f1', constraintName: 'fk_user_order', columnName: 'user_id',
      referencedTableName: 'users', referencedColumnName: 'id',
      onDelete: '3', onUpdate: '3', _status: 'new' as const,
    }]
    const sql = generateCreateTableSql('orders', '', baseCols(), [], 'MYSQL', fk)
    expect(sql).toContain('ADD CONSTRAINT `fk_user_order` FOREIGN KEY')
    expect(sql).toContain('ON DELETE NO ACTION')
  })

  it('includes CHECK constraints', () => {
    const chk = [{
      id: 'chk1', constraintName: 'chk_age', checkClause: 'age >= 0', _status: 'new' as const,
    }]
    const sql = generateCreateTableSql('users', '', baseCols(), [], 'POSTGRESQL', [], chk)
    expect(sql).toContain('ADD CONSTRAINT "chk_age" CHECK (age >= 0)')
  })

  it('includes MySQL table options', () => {
    const opts = { engine: 'InnoDB', charset: 'utf8mb4', collation: 'utf8mb4_general_ci' }
    const sql = generateCreateTableSql('users', '', baseCols(), [], 'MYSQL', [], [], opts)
    expect(sql).toContain('ENGINE=InnoDB')
    expect(sql).toContain('DEFAULT CHARSET=utf8mb4')
    expect(sql).toContain('COLLATE=utf8mb4_general_ci')
  })

  it('includes PG tablespace', () => {
    const opts = { tablespace: 'pg_default' }
    const sql = generateCreateTableSql('users', '', baseCols(), [], 'POSTGRESQL', [], [], opts)
    expect(sql).toContain('SET TABLESPACE "pg_default"')
  })

  it('escapes single quotes in comments', () => {
    const sql = generateCreateTableSql('t', "it's a test", baseCols(), [], 'MYSQL')
    expect(sql).toContain("it''s a test")
  })

  it('does not emit unsupported COMMENT statements for SQLite', () => {
    const columns = baseCols().map((column, index) => ({
      ...column,
      columnComment: index === 0 ? 'primary key' : column.columnComment,
    }))
    const createSql = generateCreateTableSql('users', 'user table', columns, [], 'SQLITE')
    expect(createSql).not.toContain('COMMENT ON TABLE')
    expect(createSql).not.toContain('COMMENT ON COLUMN')

    const changed = [{ ...columns[0], columnComment: 'new primary key comment', _status: 'modified' as const }]
    const oldColumns = [{
      columnName: columns[0].columnName,
      dataType: columns[0].dataType,
      columnSize: columns[0].columnSize,
      decimalDigits: columns[0].decimalDigits,
      nullable: columns[0].nullable,
      defaultValue: columns[0].defaultValue,
      columnComment: 'old primary key comment',
      primaryKey: columns[0].primaryKey,
      autoIncrement: columns[0].autoIncrement,
    }]
    const alterSql = generateAlterTableSql('users', 'new table comment', 'old table comment', changed, [], 'SQLITE', oldColumns, [])
    expect(alterSql).not.toContain('COMMENT ON TABLE')
    expect(alterSql).not.toContain('COMMENT ON COLUMN')
  })

  it('skips DEFAULT NULL', () => {
    const cols = [
      { id: 'c1', columnName: 'x', dataType: 'INT', columnSize: null, decimalDigits: null, nullable: true, defaultValue: 'NULL', columnComment: '', primaryKey: false, autoIncrement: false, _status: 'new' as const },
    ]
    const sql = generateCreateTableSql('t', '', cols, [], 'MYSQL')
    expect(sql).not.toContain('DEFAULT NULL')
  })

  it('handles SERIAL types in PG without duplicate NOT NULL', () => {
    const cols = [
      { id: 'c1', columnName: 'id', dataType: 'BIGSERIAL', columnSize: null, decimalDigits: null, nullable: false, defaultValue: null, columnComment: '', primaryKey: true, autoIncrement: true, _status: 'new' as const },
    ]
    const sql = generateCreateTableSql('t', '', cols, [], 'POSTGRESQL')
    expect(sql).toContain('"id" BIGSERIAL NOT NULL')
  })
})

// ─── ALTER TABLE ────────────────────────────────────────────────

describe('generateAlterTableSql', () => {
  const mkCol = (overrides: Partial<typeof createEmptyColumnReturnType> & { columnName: string }) => ({
    id: 'c1', dataType: 'INT', columnSize: null, decimalDigits: null,
    nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false,
    _status: 'unchanged' as const, ...overrides,
  })
  type createEmptyColumnReturnType = ReturnType<typeof createEmptyColumn>

  it('generates ADD COLUMN for new columns', () => {
    const cols = [mkCol({ columnName: 'email', dataType: 'VARCHAR', columnSize: 255, _status: 'new' })]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'MYSQL', [], [])
    expect(sql).toContain('ADD COLUMN `email` VARCHAR(255)')
  })

  it('quotes string default and inlines comment for new VARCHAR column (single statement)', () => {
    const cols = [mkCol({
      columnName: 'name',
      dataType: 'VARCHAR',
      columnSize: 255,
      defaultValue: '333',
      columnComment: '名称',
      _status: 'new',
    })]
    const sql = generateAlterTableSql('orders2', '', '', cols, [], 'MYSQL', [], [])
    // 一条 ADD COLUMN，默认值加引号，注释内联
    expect(sql).toContain("ADD COLUMN `name` VARCHAR(255) DEFAULT '333' COMMENT '名称';")
    // 不应再拆出多余的 MODIFY COLUMN
    expect(sql).not.toContain('MODIFY COLUMN')
  })

  it('keeps numeric default raw for numeric columns', () => {
    const cols = [mkCol({
      columnName: 'age',
      dataType: 'INT',
      defaultValue: '0',
      _status: 'new',
    })]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'MYSQL', [], [])
    expect(sql).toContain('ADD COLUMN `age` INT DEFAULT 0')
    expect(sql).not.toContain("DEFAULT '0'")
  })

  it('keeps expression defaults raw (CURRENT_TIMESTAMP / NOW())', () => {
    const cols = [mkCol({
      columnName: 'created_at',
      dataType: 'TIMESTAMP',
      defaultValue: 'CURRENT_TIMESTAMP',
      _status: 'new',
    })]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'MYSQL', [], [])
    expect(sql).toContain('DEFAULT CURRENT_TIMESTAMP')
  })

  it('generates DROP COLUMN for deleted columns', () => {
    const cols = [mkCol({ columnName: 'old_col', _status: 'deleted', _origColumnName: 'old_col' })]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'MYSQL', [], [])
    expect(sql).toContain('DROP COLUMN `old_col`')
  })

  it('generates MODIFY COLUMN for MySQL modified columns', () => {
    const cols = [mkCol({ columnName: 'name', dataType: 'VARCHAR', columnSize: 200, _status: 'modified' })]
    const oldCols: ColumnVO[] = [{ columnName: 'name', dataType: 'VARCHAR', columnSize: 100, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false }]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'MYSQL', oldCols, [])
    expect(sql).toContain('MODIFY COLUMN `name`')
  })

  it('generates ALTER COLUMN TYPE for PG modified columns', () => {
    const cols = [mkCol({ columnName: 'name', dataType: 'VARCHAR', columnSize: 200, _status: 'modified' })]
    const oldCols: ColumnVO[] = [{ columnName: 'name', dataType: 'VARCHAR', columnSize: 100, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false }]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'POSTGRESQL', oldCols, [])
    expect(sql).toContain('ALTER COLUMN "name" TYPE VARCHAR(200)')
  })

  it('generates RENAME COLUMN when name changes', () => {
    const cols = [mkCol({ columnName: 'new_name', _origColumnName: 'old_name', _status: 'modified' })]
    const oldCols: ColumnVO[] = [{ columnName: 'old_name', dataType: 'INT', columnSize: null, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false }]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'POSTGRESQL', oldCols, [])
    expect(sql).toContain('RENAME COLUMN "old_name" TO "new_name"')
  })

  it('SQLite: ADD COLUMN / DROP COLUMN / RENAME COLUMN use native statements', () => {
    const cols = [
      mkCol({ columnName: 'name', dataType: 'TEXT', _status: 'deleted', _origColumnName: 'name' }),
      mkCol({ columnName: 'email', dataType: 'TEXT', _status: 'new' }),
      mkCol({ columnName: 'new_age', dataType: 'INTEGER', _origColumnName: 'age', _status: 'modified' }),
    ]
    const oldCols: ColumnVO[] = [
      { columnName: 'name', dataType: 'TEXT', columnSize: null, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false },
      { columnName: 'age', dataType: 'INTEGER', columnSize: null, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false },
    ]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'SQLITE', oldCols, [])
    expect(sql).toContain('ALTER TABLE "users" DROP COLUMN "name";')
    expect(sql).toContain('ALTER TABLE "users" ADD COLUMN "email" TEXT;')
    expect(sql).toContain('ALTER TABLE "users" RENAME COLUMN "age" TO "new_age";')
  })

  it('SQLite: modifying column type triggers table rebuild', () => {
    const cols = [
      mkCol({ columnName: 'age', dataType: 'REAL', _status: 'modified' }),
      mkCol({ columnName: 'name', dataType: 'TEXT', _status: 'unchanged' }),
    ]
    const oldCols: ColumnVO[] = [
      { columnName: 'age', dataType: 'INTEGER', columnSize: null, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false },
      { columnName: 'name', dataType: 'TEXT', columnSize: null, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false },
    ]
    const indexes = [
      { id: 'i1', indexName: 'idx_users_name', unique: false, columnNames: ['name'], _status: 'unchanged' as const },
      { id: 'i2', indexName: 'idx_users_age_new', unique: true, columnNames: ['age'], _status: 'modified' as const, _origIndexName: 'idx_users_age' },
      { id: 'i3', indexName: 'idx_users_deleted', unique: false, columnNames: ['age'], _status: 'deleted' as const, _origIndexName: 'idx_users_deleted' },
    ]
    const sql = generateAlterTableSql('users', '', '', cols, indexes, 'SQLITE', oldCols, [])
    expect(sql).toContain('CREATE TABLE "users_new_')
    expect(sql).toContain('INSERT INTO "users_new_')
    expect(sql).toContain('DROP TABLE "users";')
    expect(sql).toContain('ALTER TABLE "users_new_')
    expect(sql).toContain('CREATE INDEX "idx_users_name" ON "users" ("name");')
    expect(sql).toContain('CREATE UNIQUE INDEX "idx_users_age_new" ON "users" ("age");')
    expect(sql).not.toContain('idx_users_deleted')
  })

  it('generates CHANGE COLUMN for MySQL column rename from loaded metadata', () => {
    const oldCol: ColumnVO = {
      columnName: 'payment_type',
      dataType: 'TINYINT',
      columnSize: null,
      decimalDigits: null,
      nullable: true,
      defaultValue: null,
      columnComment: '支付方式：1-微信 2-支付宝 3-银行卡',
      primaryKey: false,
      autoIncrement: false,
    }
    const col = columnVO2Designer(oldCol)
    col.columnName = 'payment'
    col._status = 'modified'

    const sql = generateAlterTableSql('orders2', '', '', [col], [], 'MYSQL', [oldCol], [])

    expect(sql).toContain("ALTER TABLE `orders2` CHANGE COLUMN `payment_type` `payment` TINYINT COMMENT '支付方式：1-微信 2-支付宝 3-银行卡';")
    expect(sql).not.toContain('MODIFY COLUMN `payment`')
  })

  it('skips columns with no actual changes', () => {
    const cols = [mkCol({ columnName: 'name', _status: 'modified' })]
    const oldCols: ColumnVO[] = [{ columnName: 'name', dataType: 'INT', columnSize: null, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false }]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'MYSQL', oldCols, [])
    expect(sql.trim()).toBe('')
  })

  it('updates table comment when changed (MySQL)', () => {
    const sql = generateAlterTableSql('users', '新注释', '旧注释', [], [], 'MYSQL', [], [])
    expect(sql).toContain("COMMENT='新注释'")
  })

  it('updates table comment when changed (PG)', () => {
    const sql = generateAlterTableSql('users', '新注释', '旧注释', [], [], 'POSTGRESQL', [], [])
    expect(sql).toContain("COMMENT ON TABLE \"users\" IS '新注释'")
  })

  it('updates table and column comments for Oracle', () => {
    const cols = [mkCol({ columnName: 'name', columnComment: '姓名', _status: 'modified' })]
    const oldCols: ColumnVO[] = [{ columnName: 'name', dataType: 'INT', columnSize: null, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false }]
    const sql = generateAlterTableSql('users', '用户表', '', cols, [], 'ORACLE', oldCols, [])
    expect(sql).toContain('COMMENT ON TABLE "USERS" IS \'用户表\'')
    expect(sql).toContain('COMMENT ON COLUMN "USERS"."NAME" IS \'姓名\'')
  })

  it('handles NOT NULL / DROP NOT NULL in PG', () => {
    const cols = [mkCol({ columnName: 'name', nullable: false, _status: 'modified' })]
    const oldCols: ColumnVO[] = [{ columnName: 'name', dataType: 'INT', columnSize: null, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false }]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'POSTGRESQL', oldCols, [])
    expect(sql).toContain('SET NOT NULL')
  })

  it('Oracle: uses MODIFY (col type DEFAULT x NOT NULL) for type/default/nullable changes', () => {
    const cols = [mkCol({ columnName: 'name', dataType: 'VARCHAR2', columnSize: 200, nullable: false, defaultValue: 'foo', _status: 'modified' })]
    const oldCols: ColumnVO[] = [{ columnName: 'name', dataType: 'VARCHAR2', columnSize: 100, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false }]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'ORACLE', oldCols, [])
    expect(sql).toContain('ALTER TABLE "USERS" MODIFY ("NAME" VARCHAR2(200) DEFAULT \'foo\' NOT NULL);')
    expect(sql).not.toContain('ALTER COLUMN')
  })

  it('Oracle: uses RENAME COLUMN then MODIFY for renamed columns', () => {
    const cols = [mkCol({ columnName: 'new_name', dataType: 'VARCHAR2', columnSize: 100, _origColumnName: 'old_name', _status: 'modified' })]
    const oldCols: ColumnVO[] = [{ columnName: 'old_name', dataType: 'VARCHAR2', columnSize: 100, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false }]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'ORACLE', oldCols, [])
    expect(sql).toContain('RENAME COLUMN "OLD_NAME" TO "NEW_NAME"')
    expect(sql).toContain('MODIFY ("NEW_NAME" VARCHAR2(100) NULL)')
  })

  it('Oracle: clears default with DEFAULT NULL when removed', () => {
    const cols = [mkCol({ columnName: 'name', dataType: 'VARCHAR2', columnSize: 100, defaultValue: null, _status: 'modified' })]
    const oldCols: ColumnVO[] = [{ columnName: 'name', dataType: 'VARCHAR2', columnSize: 100, decimalDigits: null, nullable: true, defaultValue: 'old', columnComment: '', primaryKey: false, autoIncrement: false }]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'ORACLE', oldCols, [])
    expect(sql).toContain('DEFAULT NULL')
  })

  it('SQL Server: merges type/nullable into one ALTER COLUMN, handles default via constraint drop/add', () => {
    const cols = [mkCol({ columnName: 'name', dataType: 'NVARCHAR', columnSize: 200, nullable: false, defaultValue: 'foo', _status: 'modified' })]
    const oldCols: ColumnVO[] = [{ columnName: 'name', dataType: 'NVARCHAR', columnSize: 100, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false }]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'SQLSERVER', oldCols, [])
    expect(sql).toContain('ALTER TABLE [users] ALTER COLUMN [name] NVARCHAR(200) NOT NULL;')
    expect(sql).toContain("sys.default_constraints")
    expect(sql).toContain("ADD CONSTRAINT [DF_users_name] DEFAULT 'foo' FOR [name];")
  })

  it('SQL Server: renames column via sp_rename', () => {
    const cols = [mkCol({ columnName: 'new_name', dataType: 'INT', _origColumnName: 'old_name', _status: 'modified' })]
    const oldCols: ColumnVO[] = [{ columnName: 'old_name', dataType: 'INT', columnSize: null, decimalDigits: null, nullable: true, defaultValue: null, columnComment: '', primaryKey: false, autoIncrement: false }]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'SQLSERVER', oldCols, [])
    expect(sql).toContain("EXEC sp_rename 'users.old_name', 'new_name', 'COLUMN';")
    expect(sql).toContain('ALTER TABLE [users] ALTER COLUMN [new_name] INT NULL;')
  })

  it('SQL Server: drops default constraint without re-adding when default is removed', () => {
    const cols = [mkCol({ columnName: 'name', dataType: 'INT', defaultValue: null, _status: 'modified' })]
    const oldCols: ColumnVO[] = [{ columnName: 'name', dataType: 'INT', columnSize: null, decimalDigits: null, nullable: true, defaultValue: '1', columnComment: '', primaryKey: false, autoIncrement: false }]
    const sql = generateAlterTableSql('users', '', '', cols, [], 'SQLSERVER', oldCols, [])
    expect(sql).toContain('sys.default_constraints')
    expect(sql).not.toContain('ADD CONSTRAINT [DF_users_name]')
  })

  it('handles index additions and deletions', () => {
    const idx = [
      { id: 'i1', indexName: 'idx_new', unique: false, columnNames: ['name'], _status: 'new' as const },
      { id: 'i2', indexName: 'idx_old', unique: false, columnNames: ['age'], _status: 'deleted' as const, _origIndexName: 'idx_old' },
    ]
    const sql = generateAlterTableSql('users', '', '', [], idx, 'MYSQL', [], [])
    expect(sql).toContain('CREATE INDEX `idx_new`')
    expect(sql).toContain('DROP INDEX `idx_old`')
  })

  it('handles FK add/drop/modify', () => {
    const fks = [
      { id: 'f1', constraintName: 'fk_new', columnName: 'uid', referencedTableName: 'users', referencedColumnName: 'id', onDelete: '3', onUpdate: '3', _status: 'new' as const },
      { id: 'f2', constraintName: 'fk_old', columnName: 'oid', referencedTableName: 'orders', referencedColumnName: 'id', onDelete: '3', onUpdate: '3', _status: 'deleted' as const, _origConstraintName: 'fk_old' },
    ]
    const sql = generateAlterTableSql('t', '', '', [], [], 'MYSQL', [], [], fks)
    expect(sql).toContain('ADD CONSTRAINT `fk_new` FOREIGN KEY')
    expect(sql).toContain('DROP FOREIGN KEY `fk_old`')
  })

  it('PG FK drop uses DROP CONSTRAINT', () => {
    const fks = [
      { id: 'f1', constraintName: 'fk_old', columnName: 'c', referencedTableName: 't', referencedColumnName: 'r', onDelete: '3', onUpdate: '3', _status: 'deleted' as const, _origConstraintName: 'fk_old' },
    ]
    const sql = generateAlterTableSql('t', '', '', [], [], 'POSTGRESQL', [], [], fks)
    expect(sql).toContain('DROP CONSTRAINT "fk_old"')
  })

  it('handles CHECK constraint add/drop/modify', () => {
    const chks = [
      { id: 'chk1', constraintName: 'chk_age', checkClause: 'age > 0', _status: 'new' as const },
      { id: 'chk2', constraintName: 'chk_old', checkClause: 'x > 0', _status: 'deleted' as const, _origConstraintName: 'chk_old' },
    ]
    const sql = generateAlterTableSql('t', '', '', [], [], 'POSTGRESQL', [], [], [], chks)
    expect(sql).toContain('ADD CONSTRAINT "chk_age" CHECK (age > 0)')
    expect(sql).toContain('DROP CONSTRAINT "chk_old"')
  })

  it('handles table options changes (MySQL)', () => {
    const opts = { engine: 'InnoDB', charset: 'utf8mb4' }
    const oldOpts = { engine: 'MyISAM' }
    const sql = generateAlterTableSql('t', '', '', [], [], 'MYSQL', [], [], [], [], opts, oldOpts)
    expect(sql).toContain('ENGINE=InnoDB')
  })

  it('does not emit table option SQL when options are unchanged', () => {
    const opts = { engine: 'InnoDB', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' }
    const oldOpts = { ...opts }
    const sql = generateAlterTableSql('orders2', '', '', [], [], 'MYSQL', [], [], [], [], opts, oldOpts)
    expect(sql.trim()).toBe('')
  })

  it('keeps unchanged table options out of column comment changes', () => {
    const cols = [mkCol({
      columnName: 'order_id',
      dataType: 'INT',
      nullable: false,
      autoIncrement: true,
      columnComment: '订单id',
      _status: 'modified',
    })]
    const oldCols: ColumnVO[] = [{
      columnName: 'order_id',
      dataType: 'INT',
      columnSize: null,
      decimalDigits: null,
      nullable: false,
      defaultValue: null,
      columnComment: '',
      primaryKey: true,
      autoIncrement: true,
    }]
    const opts = { engine: 'InnoDB', charset: 'utf8mb4', collation: 'utf8mb4_0900_ai_ci' }
    const sql = generateAlterTableSql('orders2', '', '', cols, [], 'MYSQL', oldCols, [], [], [], opts, opts)
    expect(sql).toContain("MODIFY COLUMN `order_id` INT NOT NULL AUTO_INCREMENT COMMENT '订单id';")
    expect(sql).not.toContain('DEFAULT CHARSET')
    expect(sql).not.toContain('COLLATE=')
  })
})

// ─── DROP TABLE ─────────────────────────────────────────────────

describe('generateDropTableSql', () => {
  it('generates DROP TABLE IF EXISTS with quoting', () => {
    expect(generateDropTableSql('users', 'MYSQL')).toBe('DROP TABLE IF EXISTS `users`;')
    expect(generateDropTableSql('users', 'POSTGRESQL')).toBe('DROP TABLE IF EXISTS "users";')
  })
})

// ─── DROP TRIGGER ───────────────────────────────────────────────

describe('generateDropTriggerSql', () => {
  it('PG includes ON table', () => {
    expect(generateDropTriggerSql('trg', 'users', 'POSTGRESQL')).toBe('DROP TRIGGER "trg" ON "users";')
  })
  it('MySQL omits ON table', () => {
    expect(generateDropTriggerSql('trg', 'users', 'MYSQL')).toBe('DROP TRIGGER `trg`;')
  })
})
