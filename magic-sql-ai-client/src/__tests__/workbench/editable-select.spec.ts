import { describe, expect, it } from 'vitest'
import {
  extractEditableSelectSchemaName,
  extractEditableSelectTableName,
  isEditableSelect,
} from '../../utils/workbench/editableSelect'

/**
 * 「查询结果能不能直接在网格里改」的判定。
 *
 * 这个判定的失败代价是不对称的，所以断言方向也不对称：
 * - 判「只读」而实际可改 —— 用户少一个便利功能，可接受。
 * - 判「可编辑」而实际不可靠 —— `dmlGenerator` 会拿投影列当表列去拼
 *   UPDATE/DELETE 的 WHERE，打错行就是数据损坏，不可接受。
 *
 * 所以下面凡是拿不准的形态，一律断言 false。
 */
describe('isEditableSelect：可改的形态', () => {
  it('接受最简单的整表查询', () => {
    expect(isEditableSelect('SELECT * FROM users')).toBe(true)
  })

  it('接受显式列清单', () => {
    expect(isEditableSelect('SELECT id, name, email FROM users')).toBe(true)
  })

  it('接受带 WHERE / ORDER BY / LIMIT 的单表查询', () => {
    expect(isEditableSelect('SELECT id, name FROM users WHERE age > 18 ORDER BY id DESC LIMIT 10')).toBe(true)
  })

  it('接受表别名限定的列引用', () => {
    expect(isEditableSelect('SELECT u.id, u.name FROM users u')).toBe(true)
  })

  it('接受三段式限定名', () => {
    expect(isEditableSelect('SELECT sales.dbo.orders.id FROM sales.dbo.orders')).toBe(true)
  })

  it('大小写与多余空白不影响判定', () => {
    expect(isEditableSelect('  sElEcT   id ,  name   FrOm   users  ')).toBe(true)
  })

  it('换行书写的多行 SQL 同样可编辑', () => {
    expect(isEditableSelect('SELECT\n  id,\n  name\nFROM\n  users\nWHERE id = 1')).toBe(true)
  })
})

describe('isEditableSelect：四方言的引用标识符都算纯列', () => {
  it('MySQL 反引号', () => {
    expect(isEditableSelect('SELECT `id`, `user name` FROM `users`', 'MYSQL')).toBe(true)
    expect(extractEditableSelectTableName('SELECT `id` FROM `my db`.`users`', 'MYSQL')).toBe('users')
  })

  it('PostgreSQL 双引号', () => {
    expect(isEditableSelect('SELECT "id", "userName" FROM "public"."users"', 'POSTGRESQL')).toBe(true)
    expect(extractEditableSelectTableName('SELECT "id" FROM "public"."Users"', 'POSTGRESQL')).toBe('Users')
  })

  it('Oracle 双引号，且 $ # 是合法标识符字符', () => {
    expect(isEditableSelect('SELECT "ID", "NAME" FROM "HR"."EMPLOYEES"', 'ORACLE')).toBe(true)
    expect(isEditableSelect('SELECT emp$id, dept#no FROM employees', 'ORACLE')).toBe(true)
    expect(extractEditableSelectTableName('SELECT "ID" FROM "HR"."EMPLOYEES"', 'ORACLE')).toBe('EMPLOYEES')
  })

  it('SQL Server 方括号', () => {
    expect(isEditableSelect('SELECT [id], [user name] FROM [dbo].[users]', 'SQLSERVER')).toBe(true)
    expect(extractEditableSelectTableName('SELECT [id] FROM [dbo].[Users]', 'SQLSERVER')).toBe('Users')
  })
})

describe('isEditableSelect：非查询语句一律不可编辑', () => {
  it.each([
    ['INSERT', "INSERT INTO users (name) VALUES ('a')"],
    ['UPDATE', "UPDATE users SET name = 'a' WHERE id = 1"],
    ['DELETE', 'DELETE FROM users WHERE id = 1'],
    ['CREATE', 'CREATE TABLE t (id INT)'],
    ['DROP', 'DROP TABLE users'],
    ['TRUNCATE', 'TRUNCATE TABLE users'],
    ['ALTER', 'ALTER TABLE users ADD COLUMN age INT'],
    ['SHOW', 'SHOW TABLES'],
    ['EXPLAIN', 'EXPLAIN SELECT * FROM users'],
    ['CALL', 'CALL sp_refresh()'],
    ['空串', ''],
    ['纯空白', '   \n\t  ']
  ])('%s 不可编辑', (_label, sql) => {
    expect(isEditableSelect(sql)).toBe(false)
    expect(extractEditableSelectTableName(sql)).toBeUndefined()
  })
})

describe('isEditableSelect：回写目标不唯一的形态', () => {
  it.each([
    ['JOIN', 'SELECT a.id FROM users a JOIN orders b ON a.id = b.uid'],
    ['LEFT JOIN', 'SELECT a.id FROM users a LEFT JOIN orders b ON a.id = b.uid'],
    ['逗号连表', 'SELECT id FROM users, orders'],
    ['逗号连表带别名', 'SELECT a.id FROM users a, orders b'],
    ['逗号连表带 AS 别名', 'SELECT a.id FROM users AS a, orders AS b'],
    ['三表逗号连表', 'SELECT a.id FROM users a, orders b, items c'],
    ['逗号连表跨行', 'SELECT a.id\nFROM users a,\n     orders b\nWHERE a.id = b.uid'],
    ['UNION', 'SELECT id FROM users UNION SELECT id FROM admins'],
    ['UNION ALL', 'SELECT id FROM users UNION ALL SELECT id FROM admins'],
    ['FROM 子查询', 'SELECT id FROM (SELECT id FROM users) t'],
    ['SELECT INTO', 'SELECT id INTO backup FROM users'],
    ['无 FROM', 'SELECT 1'],
    ['无 FROM 的函数调用', 'SELECT NOW()']
  ])('%s 不可编辑', (_label, sql) => {
    expect(isEditableSelect(sql)).toBe(false)
  })
})

describe('isEditableSelect：聚合与去重', () => {
  it.each([
    ['GROUP BY', 'SELECT dept, COUNT(*) FROM users GROUP BY dept'],
    ['HAVING', 'SELECT dept FROM users GROUP BY dept HAVING COUNT(*) > 1'],
    ['DISTINCT', 'SELECT DISTINCT dept FROM users'],
    ['裸 COUNT(*)', 'SELECT COUNT(*) FROM users'],
    ['SUM', 'SELECT SUM(amount) FROM orders'],
    ['MAX', 'SELECT MAX(id) FROM users']
  ])('%s 不可编辑', (_label, sql) => {
    expect(isEditableSelect(sql)).toBe(false)
  })

  /**
   * 这条是统一到严格版的直接动因：宽松版不拦裸 COUNT(*)，于是
   * DataTab 判可编辑、工作台判只读，同一句 SQL 两条路径两个结论。
   */
  it('COUNT(*) 在任何方言下都判只读', () => {
    for (const dbType of ['MYSQL', 'POSTGRESQL', 'ORACLE', 'SQLSERVER', undefined]) {
      expect(isEditableSelect('SELECT COUNT(*) FROM users', dbType)).toBe(false)
    }
  })
})

describe('isEditableSelect：CTE 与窗口函数', () => {
  it('CTE 的结果来自 WITH 而不是底层表', () => {
    expect(isEditableSelect('WITH t AS (SELECT id FROM users) SELECT id FROM t')).toBe(false)
  })

  it('SELECT 打头但正文含 WITH 也不可编辑', () => {
    expect(isEditableSelect('SELECT id FROM users WITH (NOLOCK)', 'SQLSERVER')).toBe(false)
  })

  it.each([
    ['ROW_NUMBER', 'SELECT ROW_NUMBER() OVER (ORDER BY id) rn, id FROM users'],
    ['RANK', 'SELECT id, RANK() OVER (PARTITION BY dept ORDER BY salary) FROM employees'],
    ['OVER 前有空格', 'SELECT id, SUM(x) OVER   (PARTITION BY y) FROM t']
  ])('%s 不可编辑', (_label, sql) => {
    expect(isEditableSelect(sql)).toBe(false)
  })
})

describe('isEditableSelect：表达式投影回写不到单列', () => {
  it.each([
    ['算术表达式', 'SELECT a + b FROM t'],
    ['字符串函数', 'SELECT CONCAT(first_name, last_name) FROM users'],
    ['CASE WHEN', 'SELECT CASE WHEN a > 1 THEN 1 ELSE 0 END FROM t'],
    ['字面量', "SELECT 'x' FROM t"],
    ['数字字面量', 'SELECT 1 FROM t'],
    ['列别名', 'SELECT id AS user_id FROM users'],
    ['隐式别名', 'SELECT id user_id FROM users'],
    ['函数与纯列混排', 'SELECT id, UPPER(name) FROM users'],
    ['类型转换', 'SELECT CAST(id AS VARCHAR) FROM users'],
    ['Oracle 拼接', "SELECT first_name || last_name FROM employees"]
  ])('%s 不可编辑', (_label, sql) => {
    expect(isEditableSelect(sql)).toBe(false)
  })
})

describe('isEditableSelect：Native NoSQL 不参与判定', () => {
  it.each(['MONGODBNATIVE', 'MONGODB', 'mongodb', 'REDIS', 'mongo_db_native', 'Redis'])(
    '%s 直接判只读',
    dbType => {
      expect(isEditableSelect('SELECT * FROM users', dbType)).toBe(false)
      expect(extractEditableSelectTableName('SELECT * FROM users', dbType)).toBeUndefined()
    }
  )
})

describe('isEditableSelect：注释处理', () => {
  it('行注释不影响判定', () => {
    expect(isEditableSelect('-- 查用户\nSELECT id, name FROM users')).toBe(true)
  })

  it('块注释不影响判定', () => {
    expect(isEditableSelect('/* 查用户 */ SELECT id, name FROM users')).toBe(true)
  })

  it('语句内的尾部行注释不影响判定', () => {
    expect(isEditableSelect('SELECT id FROM users -- 只取 id')).toBe(true)
  })

  it('注释里的 JOIN 被剥掉，不会误判成只读', () => {
    expect(isEditableSelect('SELECT id FROM users /* 以后可能要 JOIN orders */')).toBe(true)
  })

  /**
   * 注释剥离刻意做粗：不认字符串边界，引号内的 `--` 也会被当注释剥掉。
   * 这里剥完剩下 `SELECT id FROM t WHERE note = '`，残留的单引号不影响
   * 「单表 + 纯列投影」的结论，所以仍判可编辑 —— 与真实语义一致。
   */
  it('字符串内的 -- 被粗剥，但结论仍然正确', () => {
    expect(isEditableSelect("SELECT id FROM t WHERE note = '--'")).toBe(true)
    expect(extractEditableSelectTableName("SELECT id FROM t WHERE note = '--'")).toBe('t')
  })

  /**
   * 反过来，字符串里不带注释标记的关键字不会被剥掉，会命中关键字黑名单。
   * 这就是「判错时偏保守」的实际形态：真实语义可编辑，这里判只读。
   * 代价是用户少一个便利功能，不是数据损坏，可接受。
   */
  it('字符串字面量里的 JOIN 触发保守误判（判只读）', () => {
    expect(isEditableSelect("SELECT note FROM t WHERE note = 'INNER JOIN'")).toBe(false)
  })
})

describe('isEditableSelect：FROM 之外的子句里的逗号不算连表', () => {
  it('MySQL 的 LIMIT offset, count 不算连表', () => {
    expect(isEditableSelect('SELECT id FROM users LIMIT 10, 20', 'MYSQL')).toBe(true)
  })

  it('ORDER BY 多列不算连表', () => {
    expect(isEditableSelect('SELECT id, name FROM users ORDER BY name, id')).toBe(true)
  })

  it('WHERE 里的函数调用不算连表', () => {
    expect(isEditableSelect('SELECT id FROM users WHERE COALESCE(a, b) > 1')).toBe(true)
  })

  it('WHERE IN 列表不算连表', () => {
    expect(isEditableSelect('SELECT id FROM users WHERE id IN (1, 2, 3)')).toBe(true)
  })

  it('Oracle 的 FETCH FIRST 分页不算连表', () => {
    expect(isEditableSelect('SELECT id FROM employees ORDER BY id FETCH FIRST 10 ROWS ONLY', 'ORACLE')).toBe(true)
  })

  it('SQL Server 的 OFFSET/FETCH 分页不算连表', () => {
    expect(isEditableSelect(
      'SELECT id FROM users ORDER BY id OFFSET 10 ROWS FETCH NEXT 20 ROWS ONLY',
      'SQLSERVER'
    )).toBe(true)
  })

  it('Oracle 的 FOR UPDATE 不算连表', () => {
    expect(isEditableSelect('SELECT id FROM employees FOR UPDATE', 'ORACLE')).toBe(true)
  })

  it('结尾分号不影响判定', () => {
    expect(isEditableSelect('SELECT id FROM users;')).toBe(true)
  })
})

describe('extractEditableSelectSchemaName', () => {
  it('提取 PostgreSQL 双引号限定名中的 schema', () => {
    expect(extractEditableSelectSchemaName(
      'SELECT "id" FROM "magic_pg_grid_20260904"."EditableTypes"',
      'POSTGRESQL'
    )).toBe('magic_pg_grid_20260904')
  })

  it('保留 schema 大小写并允许点号周围空白', () => {
    expect(extractEditableSelectSchemaName(
      'SELECT "ID" FROM "Mixed Schema" . "Orders"',
      'POSTGRESQL'
    )).toBe('Mixed Schema')
  })

  it('支持 SQL Server 方括号与 Oracle 双引号', () => {
    expect(extractEditableSelectSchemaName(
      'SELECT [id] FROM [catalog].[Sales Schema].[Orders]',
      'SQLSERVER'
    )).toBe('Sales Schema')
    expect(extractEditableSelectSchemaName(
      'SELECT "ID" FROM "HR"."EMPLOYEES"',
      'ORACLE'
    )).toBe('HR')
  })

  it('裸表及不可编辑查询不返回 schema', () => {
    expect(extractEditableSelectSchemaName('SELECT * FROM users', 'POSTGRESQL')).toBeUndefined()
    expect(extractEditableSelectSchemaName('SELECT COUNT(*) FROM public.users', 'POSTGRESQL')).toBeUndefined()
  })
})

describe('extractEditableSelectTableName', () => {
  it('取裸表名', () => {
    expect(extractEditableSelectTableName('SELECT * FROM users')).toBe('users')
  })

  it('限定名只取最后一段', () => {
    expect(extractEditableSelectTableName('SELECT * FROM mydb.users')).toBe('users')
    expect(extractEditableSelectTableName('SELECT * FROM srv.mydb.dbo.users')).toBe('users')
  })

  /** 下游 dmlGenerator 会按目标方言重新加引用符，带着原引号传下去会双重引用。 */
  it('剥掉四方言的引用符', () => {
    expect(extractEditableSelectTableName('SELECT * FROM `users`', 'MYSQL')).toBe('users')
    expect(extractEditableSelectTableName('SELECT * FROM "users"', 'POSTGRESQL')).toBe('users')
    expect(extractEditableSelectTableName('SELECT * FROM [users]', 'SQLSERVER')).toBe('users')
  })

  it('保留引用标识符内部的空格与大小写', () => {
    expect(extractEditableSelectTableName('SELECT * FROM `Order Items`', 'MYSQL')).toBe('Order Items')
    expect(extractEditableSelectTableName('SELECT * FROM "MixedCase"', 'POSTGRESQL')).toBe('MixedCase')
  })

  it('带别名时取表名而不是别名', () => {
    expect(extractEditableSelectTableName('SELECT u.id FROM users u')).toBe('users')
  })

  it('不可编辑的 SQL 不给表名', () => {
    expect(extractEditableSelectTableName('SELECT COUNT(*) FROM users')).toBeUndefined()
    expect(extractEditableSelectTableName('SELECT a.id FROM users a JOIN orders b ON a.id = b.uid')).toBeUndefined()
  })

  it('表名判定与可编辑判定始终同进同退', () => {
    const samples = [
      'SELECT * FROM users',
      'SELECT COUNT(*) FROM users',
      'SELECT id FROM (SELECT id FROM users) t',
      'SELECT `id` FROM `users`',
      'WITH t AS (SELECT 1) SELECT * FROM t',
      'DELETE FROM users'
    ]
    for (const sql of samples) {
      const editable = isEditableSelect(sql, 'MYSQL')
      const table = extractEditableSelectTableName(sql, 'MYSQL')
      expect(editable).toBe(table !== undefined)
    }
  })
})
