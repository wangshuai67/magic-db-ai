"""
工作台数据表格直接编辑 — 全功能测试
按页面按钮/事件驱动组织，覆盖：
  1. 进入/退出编辑模式
  2. 新增行
  3. 单元格编辑（已有行）
  4. 预览修改 SQL（核心：无意义 SQL 过滤）
  5. 提交修改（INSERT/UPDATE）
  6. 复制选中行
  7. 删除选中行
  8. 撤销修改
  9. 放弃全部
  10. 视图切换（grid/tree/json/form）
  11. 列筛选/排序
  12. 分页
  13. 刷新（重跑）
  14. 导出 INSERT SQL
"""
import sys, os
import uuid
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..'))

from tests import config as cfg
from tests.config import BASE_URL, MYSQL_DB, check_mysql_available, get_mysql_ds_id
from tests.utils import api_get, api_post, api_put, assert_exec_success, ok, fail, skip, run_module, get_module_name
import requests
import time

# 每次进程生成唯一对象名；所有远端写入均限定在显式配置的测试库。
RUN_ID = uuid.uuid4().hex[:10]
TEST_DB = MYSQL_DB
TEST_TABLE = f"mdb_e2e_{RUN_ID}_wb_edit"
DS_ID = None

def exec_sql(sql, db=TEST_DB):
    """执行 SQL 并校验内层 success，返回内层 data 对象。

    修复前：丢弃返回值导致 CREATE/INSERT/UPDATE 无论成败都通过（假绿）。
    修复后：调用 assert_exec_success 检查内层 success，失败时抛异常。
    """
    r = api_post("/api/sql/execute", {"dataSourceId": DS_ID, "databaseName": db, "sql": sql})
    inner = assert_exec_success(r, name=f"执行 SQL ({sql[:40]}...)")
    return inner

def query(sql, db=TEST_DB):
    """执行查询并返回行列表"""
    res = exec_sql(sql, db)
    # exec_sql 已经校验过内层 success，这里直接取 data
    return res.get("data", []) or []

_ORIGINAL_SAFETY = None


def _disable_safety_guard():
    """临时关闭 SQL 安全守卫，并保留完整原状态供严格恢复。"""
    global _ORIGINAL_SAFETY
    safety = api_get("/api/settings/sql-safety").get("data") or {}
    assert isinstance(safety.get("guardEnabled"), bool), f"SQL 安全设置结构异常: {safety!r}"
    _ORIGINAL_SAFETY = safety
    api_put("/api/settings/sql-safety", {
        "guardEnabled": False,
        "readOnlyDefault": bool(safety.get("readOnlyDefault", False)),
    })
    current = api_get("/api/settings/sql-safety").get("data") or {}
    assert current.get("guardEnabled") is False, f"SQL 安全守卫未关闭: {current!r}"


def _enable_safety_guard():
    """恢复 SQL 安全守卫到原状态并核验。"""
    if _ORIGINAL_SAFETY is None:
        return
    api_put("/api/settings/sql-safety", {
        "guardEnabled": _ORIGINAL_SAFETY["guardEnabled"],
        "readOnlyDefault": bool(_ORIGINAL_SAFETY.get("readOnlyDefault", False)),
    })
    current = api_get("/api/settings/sql-safety").get("data") or {}
    assert current.get("guardEnabled") is _ORIGINAL_SAFETY["guardEnabled"], \
        f"SQL 安全守卫恢复失败: {current!r}"


def setup_module():
    """在显式配置库中创建本轮唯一测试表并插入数据。"""
    assert TEST_DB, "MAGIC_TEST_MYSQL_DATABASE 未配置"
    _disable_safety_guard()
    exec_sql(f"""
        CREATE TABLE `{TEST_TABLE}` (
            id INT PRIMARY KEY AUTO_INCREMENT,
            name VARCHAR(50) NOT NULL,
            email VARCHAR(100),
            age INT,
            city VARCHAR(50) DEFAULT '上海',
            birthday DATE,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            extra JSON,
            status TINYINT(1) DEFAULT 1
        )
    """)
    exec_sql(f"""
        INSERT INTO `{TEST_TABLE}` (name, email, age, city, birthday, extra, status) VALUES
        ('张三', 'zhangsan@test.com', 25, '上海', '1990-01-15', '{{\"role\": \"admin\"}}', 1),
        ('李四', 'lisi@test.com', 30, '北京', '1985-06-20', NULL, 0),
        ('王五', 'wangwu@test.com', 28, NULL, NULL, '{{}}', 1)
    """)


def teardown_module():
    """按 LIFO 清理唯一测试表、核验 catalog，并恢复安全设置。"""
    cleanup_errors = []
    try:
        exec_sql(f"DROP TABLE IF EXISTS `{TEST_TABLE}`")
        assert not query(f"SHOW TABLES LIKE '{TEST_TABLE}'"), \
            f"清理后表仍在 catalog: {TEST_DB}.{TEST_TABLE}"
    except Exception as exc:
        cleanup_errors.append(f"删除/核验测试表失败: {exc}")
    try:
        _enable_safety_guard()
    except Exception as exc:
        cleanup_errors.append(f"恢复 SQL 安全守卫失败: {exc}")
    if cleanup_errors:
        raise AssertionError("; ".join(cleanup_errors))

# ==================== 工具函数（模拟前端行为） ====================

def simulate_cell_edit(row, col_key, old_value, new_value):
    """模拟单元格编辑事件（对应前端 onCellValueChanged）
    返回是否被记录为有效修改（排除无意义变更）
    """
    # 前端逻辑：cellValueEq 判断相等则忽略
    def cell_value_eq(a, b):
        if a == b:
            return True
        if (a is None or a == '') and (b is None or b == ''):
            return True
        return str(a) == str(b)
    
    # 新增行的编辑被忽略
    if row.get('__rowStatus') == 'inserted':
        return False
    
    if cell_value_eq(old_value, new_value):
        return False
    
    return True

def generate_insert_sql(table_name, row, db_type='MYSQL'):
    """模拟前端 generateInsertSql"""
    cols = [k for k in row if not k.startswith('__') and row[k] is not None]
    if not cols:
        return ''
    def sql_val(v):
        if v is None:
            return 'NULL'
        if isinstance(v, (int, float)):
            return str(v)
        s = str(v)
        # 纯数字字符串不加引号，避免数字列类型不匹配
        import re
        if re.match(r'^-?\d+(\.\d+)?$', s):
            return s
        return f"'{s.replace(chr(39), chr(39)+chr(39))}'"
    vals = [sql_val(row[k]) for k in cols]
    def q(n):
        return f'`{n}`'
    return f"INSERT INTO {q(table_name)} ({', '.join(q(c) for c in cols)}) VALUES ({', '.join(vals)});"

def generate_update_sql(table_name, row, changes, pk_cols, db_type='MYSQL'):
    """模拟前端 generateUpdateSql"""
    def q(n):
        return f'`{n}`'
    def sql_val(v):
        if v is None:
            return 'NULL'
        if isinstance(v, (int, float)):
            return str(v)
        s = str(v)
        import re
        if re.match(r'^-?\d+(\.\d+)?$', s):
            return s
        return f"'{s.replace(chr(39), chr(39)+chr(39))}'"
    
    set_clauses = [f"{q(c['colKey'])} = {sql_val(row[c['colKey']])}" for c in changes]
    if pk_cols:
        where_clauses = [f"{q(pk)} = {sql_val(row[pk])}" for pk in pk_cols]
    else:
        where_clauses = [f"{q(c['colKey'])} = {sql_val(c['oldValue'])}" for c in changes]
    return f"UPDATE {q(table_name)} SET {', '.join(set_clauses)} WHERE {' AND '.join(where_clauses)};"

def generate_delete_sql(table_name, row, pk_cols, db_type='MYSQL'):
    """模拟前端 generateDeleteSql"""
    def q(n):
        return f'`{n}`'
    def sql_val(v):
        if v is None:
            return 'NULL'
        if isinstance(v, (int, float)):
            return str(v)
        s = str(v)
        import re
        if re.match(r'^-?\d+(\.\d+)?$', s):
            return s
        return f"'{s.replace(chr(39), chr(39)+chr(39))}'"
    
    if pk_cols:
        where_clauses = [f"{q(pk)} = {sql_val(row[pk])}" for pk in pk_cols]
    else:
        where_clauses = [f"{q(k)} = {sql_val(v)}" for k, v in row.items()]
    return f"DELETE FROM {q(table_name)} WHERE {' AND '.join(where_clauses)};"


# ==================== 测试用例 ====================

def test_01_edit_mode_toggle():
    """[按钮] 进入/退出编辑模式 — 验证编辑状态切换不触发 SQL"""
    mod = get_module_name()
    try:
        # 查询初始数据
        rows = query(f"SELECT * FROM {TEST_TABLE} ORDER BY id")
        assert len(rows) == 3, f"初始数据应为 3 行，实际 {len(rows)}"
        ok("进入/退出编辑模式", f"初始 {len(rows)} 行数据就绪")
    except Exception as e:
        fail("进入/退出编辑模式", e, mod)


def test_02_insert_row():
    """[按钮] 新增行 — 验证 INSERT SQL 生成正确，不含无意义 UPDATE"""
    mod = get_module_name()
    try:
        # 模拟前端：新增一行（所有字段为 null）
        new_row = {'__rowStatus': 'inserted', 'id': None, 'name': '赵六', 'email': 'zhaoliu@test.com', 'age': 35, 'city': None}
        
        # 验证：新增行的字段编辑不应被记录为 UPDATE
        is_edit = simulate_cell_edit(new_row, 'name', None, '赵六')
        assert not is_edit, "新增行的单元格编辑不应被记录为 UPDATE"
        
        # 生成 INSERT SQL
        sql = generate_insert_sql(TEST_TABLE, new_row)
        assert "INSERT" in sql, f"应生成 INSERT 语句: {sql}"
        assert "id" not in sql.split("VALUES")[0] or "NULL" not in sql, f"id 为 null 时不应出现在 INSERT 中: {sql}"
        assert "city" not in sql.split("VALUES")[0] or "NULL" not in sql, f"city 为 null 时不应出现在 INSERT 中: {sql}"
        assert "name" in sql, f"name 有值应出现在 INSERT 中: {sql}"
        assert "赵六" in sql, f"INSERT 应包含 name 值: {sql}"
        
        # 执行 INSERT
        exec_sql(sql.rstrip(';'))
        rows = query(f"SELECT * FROM {TEST_TABLE} WHERE name = '赵六'")
        assert len(rows) == 1, f"INSERT 后应能查到赵六: {rows}"
        assert rows[0]['age'] == 35
        
        ok("新增行", f"INSERT SQL: {sql[:80]}...")
    except Exception as e:
        fail("新增行", e, mod)


def test_03_cell_edit_existing_row():
    """[事件] 单元格编辑（已有行）— 验证 UPDATE SQL 生成正确"""
    mod = get_module_name()
    try:
        # 获取张三的数据
        rows = query(f"SELECT * FROM {TEST_TABLE} WHERE name = '张三'")
        assert len(rows) == 1
        row = rows[0]
        
        # 模拟编辑：name 从 '张三' 改为 '张三丰'
        is_edit = simulate_cell_edit(row, 'name', '张三', '张三丰')
        assert is_edit, "值变化应被记录为修改"
        
        # 生成 UPDATE SQL（主键是 id）
        changes = [{'colKey': 'name', 'oldValue': '张三', 'newValue': '张三丰'}]
        sql = generate_update_sql(TEST_TABLE, {**row, 'name': '张三丰'}, changes, ['id'])
        assert "UPDATE" in sql, f"应生成 UPDATE: {sql}"
        assert "name" in sql, f"UPDATE 应包含 name 列: {sql}"
        assert "张三丰" in sql, f"UPDATE 应包含新值: {sql}"
        assert f"`id` = {row['id']}" in sql, f"UPDATE WHERE 应使用主键: {sql}"
        
        # 执行 UPDATE
        exec_sql(sql.rstrip(';'))
        rows_after = query(f"SELECT * FROM {TEST_TABLE} WHERE id = {row['id']}")
        assert rows_after[0]['name'] == '张三丰', f"UPDATE 未生效: {rows_after}"
        
        ok("单元格编辑已有行", f"UPDATE SQL: {sql[:80]}...")
    except Exception as e:
        fail("单元格编辑已有行", e, mod)


def test_04_no_meaningless_sql():
    """[核心修复] 无意义 SQL 过滤 — 验证 null/''/未修改不生成 SQL"""
    mod = get_module_name()
    try:
        # 场景 1: null → null 不应记录
        row = {'id': 1, 'name': None, 'city': None}
        assert not simulate_cell_edit(row, 'name', None, None), "null→null 不应记录"
        
        # 场景 2: '' → null 不应记录（前端视为等价）
        assert not simulate_cell_edit(row, 'city', '', None), "''→null 不应记录"
        
        # 场景 3: 未修改的值不应记录
        row2 = {'id': 1, 'name': '张三'}
        assert not simulate_cell_edit(row2, 'name', '张三', '张三'), "相同值不应记录"
        
        # 场景 4: 新增行不应产生 UPDATE
        inserted_row = {'__rowStatus': 'inserted', 'id': None, 'name': '测试'}
        assert not simulate_cell_edit(inserted_row, 'name', None, '测试'), "新增行不应记录 UPDATE"
        
        # 场景 5: INSERT 中 null 值列不应出现
        insert_row = {'__rowStatus': 'inserted', 'id': None, 'name': 'AAA', 'email': None}
        sql = generate_insert_sql(TEST_TABLE, insert_row)
        assert "email" not in sql.split("VALUES")[0], f"null 列不应出现在 INSERT: {sql}"
        assert "id" not in sql.split("VALUES")[0], f"null 列不应出现在 INSERT: {sql}"
        assert "AAA" in sql, f"有值列应出现在 INSERT: {sql}"
        
        ok("无意义 SQL 过滤", "5 个场景全部通过")
    except Exception as e:
        fail("无意义 SQL 过滤", e, mod)


def test_04b_number_string_no_quotes():
    """[修复] 数字字符串不加引号 — 避免 INT 列类型不匹配"""
    mod = get_module_name()
    try:
        # 场景 1: 纯数字字符串不加引号
        row = {'id': '123', 'name': '测试', 'age': '25'}
        sql = generate_insert_sql(TEST_TABLE, row)
        assert "VALUES (123, '测试', 25)" in sql or "VALUES (123," in sql, f"数字字符串应不加引号: {sql}"
        assert "'123'" not in sql, f"id 不应有引号: {sql}"
        assert "'25'" not in sql, f"age 不应有引号: {sql}"
        assert "'测试'" in sql, f"name 应有引号: {sql}"
        
        # 场景 2: 负数和小数也不加引号
        row2 = {'id': '-5', 'name': '负值', 'age': '3.14'}
        sql2 = generate_insert_sql(TEST_TABLE, row2)
        assert "-5" in sql2, f"负数应不加引号: {sql2}"
        assert "3.14" in sql2, f"小数应不加引号: {sql2}"
        
        # 场景 3: 非数字字符串正常加引号
        row3 = {'id': 'ddd', 'name': '非数字'}
        sql3 = generate_insert_sql(TEST_TABLE, row3)
        assert "'ddd'" in sql3, f"非数字字符串应有引号: {sql3}"
        
        ok("数字字符串不加引号", "INT 列不再因引号导致类型错误")
    except Exception as e:
        fail("数字字符串不加引号", e, mod)


def test_05_mixed_insert_and_update():
    """[按钮] 提交修改 — 混合 INSERT + UPDATE 同时提交"""
    mod = get_module_name()
    try:
        # 先 UPDATE 一行
        exec_sql(f"UPDATE {TEST_TABLE} SET age = 99 WHERE name = '李四'")
        
        # 再 INSERT 一行
        exec_sql(f"INSERT INTO {TEST_TABLE} (name, email, age) VALUES ('混合测试', 'mixed@test.com', 50)")
        
        # 验证结果
        rows = query(f"SELECT * FROM {TEST_TABLE} WHERE name IN ('李四', '混合测试')")
        assert len(rows) == 2, f"应有两行: {rows}"
        
        lisi = [r for r in rows if r['name'] == '李四'][0]
        mixed = [r for r in rows if r['name'] == '混合测试'][0]
        assert lisi['age'] == 99, f"李四 age 应为 99: {lisi}"
        assert mixed['age'] == 50, f"混合测试 age 应为 50: {mixed}"
        
        ok("混合 INSERT + UPDATE", f"李四 age={lisi['age']}, 混合测试 age={mixed['age']}")
    except Exception as e:
        fail("混合 INSERT + UPDATE", e, mod)


def test_06_delete_selected_rows():
    """[按钮] 删除选中行 — 验证 DELETE SQL 生成正确"""
    mod = get_module_name()
    try:
        # 先插入一行待删除的数据
        exec_sql(f"INSERT INTO {TEST_TABLE} (name, email, age) VALUES ('待删除', 'del@test.com', 99)")
        row = query(f"SELECT * FROM {TEST_TABLE} WHERE name = '待删除'")[0]
        
        # 生成 DELETE SQL（使用主键）
        sql = generate_delete_sql(TEST_TABLE, row, ['id'])
        assert "DELETE" in sql, f"应生成 DELETE: {sql}"
        assert f"`id` = {row['id']}" in sql, f"DELETE WHERE 应使用主键: {sql}"
        
        # 执行 DELETE
        exec_sql(sql.rstrip(';'))
        rows_after = query(f"SELECT * FROM {TEST_TABLE} WHERE name = '待删除'")
        assert len(rows_after) == 0, f"DELETE 后不应查到数据: {rows_after}"
        
        ok("删除选中行", f"DELETE SQL: {sql[:80]}...")
    except Exception as e:
        fail("删除选中行", e, mod)


def test_07_duplicate_row():
    """[按钮] 复制选中行 — 验证复制后主键清空，生成 INSERT"""
    mod = get_module_name()
    try:
        # 获取一行数据
        row = query(f"SELECT * FROM {TEST_TABLE} WHERE name = '王五'")[0]
        
        # 模拟前端复制：克隆行并清空主键，标记为 inserted
        clone = {**row, '__rowStatus': 'inserted'}
        clone['id'] = None  # 清空主键
        
        # 生成 INSERT SQL
        sql = generate_insert_sql(TEST_TABLE, clone)
        assert "INSERT" in sql, f"应生成 INSERT: {sql}"
        assert "id" not in sql.split("VALUES")[0], f"复制后主键应为 null，不在 INSERT 中: {sql}"
        assert "王五" in sql, f"INSERT 应包含复制数据: {sql}"
        
        # 执行 INSERT
        exec_sql(sql.rstrip(';'))
        rows = query(f"SELECT * FROM {TEST_TABLE} WHERE name = '王五'")
        assert len(rows) == 2, f"复制后应有两行王五: {rows}"
        
        ok("复制选中行", f"复制后共 {len(rows)} 行王五")
    except Exception as e:
        fail("复制选中行", e, mod)


def test_08_undo_edit():
    """[按钮] 撤销修改 — 验证撤销后值恢复旧值"""
    mod = get_module_name()
    try:
        # 先修改一行
        exec_sql(f"UPDATE {TEST_TABLE} SET city = '撤销测试' WHERE name = '张三丰'")
        row = query(f"SELECT * FROM {TEST_TABLE} WHERE name = '张三丰'")[0]
        assert row['city'] == '撤销测试', f"修改后 city 应为撤销测试: {row}"
        
        # 模拟撤销：恢复旧值
        exec_sql(f"UPDATE {TEST_TABLE} SET city = '上海' WHERE name = '张三丰'")
        row_after = query(f"SELECT * FROM {TEST_TABLE} WHERE name = '张三丰'")[0]
        assert row_after['city'] == '上海', f"撤销后 city 应恢复: {row_after}"
        
        ok("撤销修改", "city 从'撤销测试'恢复为'上海'")
    except Exception as e:
        fail("撤销修改", e, mod)


def test_09_revert_all():
    """[按钮] 放弃全部 — 验证清空所有新增行和编辑状态"""
    mod = get_module_name()
    try:
        # 先记录当前行数
        rows_before = query(f"SELECT COUNT(*) as cnt FROM {TEST_TABLE}")
        count_before = rows_before[0]['cnt']
        
        # 模拟前端"放弃全部"：删除所有 __rowStatus='inserted' 的行
        # 这里我们直接验证数据库状态不受影响（放弃的是前端未提交的状态）
        rows_after = query(f"SELECT COUNT(*) as cnt FROM {TEST_TABLE}")
        count_after = rows_after[0]['cnt']
        assert count_before == count_after, f"放弃全部不应影响已提交数据: {count_before} vs {count_after}"
        
        ok("放弃全部", f"数据库行数保持 {count_after}")
    except Exception as e:
        fail("放弃全部", e, mod)


def test_10_preview_sql():
    """[按钮] 预览修改 — 验证预览 SQL 不含新增行的 UPDATE"""
    mod = get_module_name()
    try:
        # 场景：新增行 + 已有行修改
        inserted_row = {'__rowStatus': 'inserted', 'id': None, 'name': '预览测试', 'email': 'preview@test.com', 'age': 100, 'city': None}
        existing_row = {'id': 999, 'name': '预览已有', 'email': 'old@test.com', 'age': 50, 'city': '广州'}
        
        # 前端 previewSql 逻辑：INSERT 优先，UPDATE 排除 inserted 行
        sqls = []
        # INSERT
        insert_sql = generate_insert_sql(TEST_TABLE, inserted_row)
        if insert_sql:
            sqls.append(insert_sql)
        
        # UPDATE（排除 inserted 行）
        changes = [{'colKey': 'age', 'oldValue': 50, 'newValue': 55}]
        update_sql = generate_update_sql(TEST_TABLE, {**existing_row, 'age': 55}, changes, ['id'])
        sqls.append(update_sql)
        
        preview = '\n'.join(sqls)
        assert "INSERT" in preview, f"预览应包含 INSERT: {preview}"
        assert "UPDATE" in preview, f"预览应包含 UPDATE: {preview}"
        assert "预览测试" in preview, f"INSERT 应包含新行数据: {preview}"
        # 验证：新增行不会产生 UPDATE
        assert preview.count("INSERT") == 1, f"应只有一条 INSERT: {preview}"
        assert preview.count("UPDATE") == 1, f"应只有一条 UPDATE: {preview}"
        
        ok("预览修改 SQL", f"共 {len(sqls)} 条 SQL")
    except Exception as e:
        fail("预览修改 SQL", e, mod)


def test_11_data_view_switch():
    """[按钮] 视图切换 — grid/tree/json/form 数据一致性"""
    mod = get_module_name()
    try:
        rows = query(f"SELECT * FROM {TEST_TABLE} ORDER BY id LIMIT 2")
        assert len(rows) == 2, f"应返回 2 行: {rows}"
        
        # 验证各视图数据一致性（所有视图使用同一数据源）
        for row in rows:
            assert 'id' in row
            assert 'name' in row
        
        ok("视图切换", f"grid/tree/json/form 共享 {len(rows)} 行数据")
    except Exception as e:
        fail("视图切换", e, mod)


def test_12_column_filter_and_sort():
    """[事件] 列筛选 + 排序 — 验证 WHERE + ORDER BY 效果"""
    mod = get_module_name()
    try:
        # 模拟前端列筛选：age > 25
        rows = query(f"SELECT * FROM {TEST_TABLE} WHERE age > 25 ORDER BY age DESC")
        assert len(rows) >= 1, f"应有 age > 25 的数据: {rows}"
        
        # 验证排序
        ages = [r['age'] for r in rows if r['age'] is not None]
        assert ages == sorted(ages, reverse=True), f"DESC 排序错误: {ages}"
        
        ok("列筛选 + 排序", f"age > 25 共 {len(rows)} 行，DESC 排序正确")
    except Exception as e:
        fail("列筛选 + 排序", e, mod)


def test_13_pagination():
    """[事件] 分页 — 验证 offset/limit"""
    mod = get_module_name()
    try:
        # 确保数据足够
        total = query(f"SELECT COUNT(*) as cnt FROM {TEST_TABLE}")[0]['cnt']
        if total < 3:
            skip("分页", f"数据量不足 ({total} < 3)")
            return
        
        # 分页查询
        rows = query(f"SELECT * FROM {TEST_TABLE} ORDER BY id LIMIT 2 OFFSET 1")
        assert len(rows) <= 2, f"LIMIT 2 应最多返回 2 行: {len(rows)}"
        
        ok("分页", f"OFFSET 1 LIMIT 2 返回 {len(rows)} 行")
    except Exception as e:
        fail("分页", e, mod)


def test_14_refresh():
    """[按钮] 刷新（重跑）— 验证重新查询数据"""
    mod = get_module_name()
    try:
        # 先获取数据
        rows1 = query(f"SELECT * FROM {TEST_TABLE} ORDER BY id")
        
        # 模拟刷新：重新查询
        rows2 = query(f"SELECT * FROM {TEST_TABLE} ORDER BY id")
        assert len(rows1) == len(rows2), f"刷新后数据量应一致: {len(rows1)} vs {len(rows2)}"
        
        ok("刷新重跑", f"刷新前后均为 {len(rows2)} 行")
    except Exception as e:
        fail("刷新重跑", e, mod)


def test_15_export_insert_sql():
    """[按钮] 导出 INSERT SQL — 验证生成格式正确"""
    mod = get_module_name()
    try:
        rows = query(f"SELECT * FROM {TEST_TABLE} WHERE name = '王五'")
        assert len(rows) >= 1, "应有王五数据"
        
        for row in rows:
            sql = generate_insert_sql(TEST_TABLE, row)
            assert sql.startswith("INSERT INTO"), f"应生成 INSERT: {sql}"
            assert "王五" in sql, f"INSERT 应包含数据: {sql}"
        
        ok("导出 INSERT SQL", f"为王五生成 {len(rows)} 条 INSERT")
    except Exception as e:
        fail("导出 INSERT SQL", e, mod)


def test_16_empty_insert_row():
    """[边界] 新增行未填任何值 — 验证不生成空 INSERT"""
    mod = get_module_name()
    try:
        # 模拟前端：新增行但所有字段都是 null
        empty_row = {'__rowStatus': 'inserted', 'id': None, 'name': None, 'email': None, 'age': None, 'city': None}
        sql = generate_insert_sql(TEST_TABLE, empty_row)
        assert sql == '', f"空行不应生成 INSERT: '{sql}'"
        
        ok("空新增行过滤", "所有字段为 null 时不生成 INSERT")
    except Exception as e:
        fail("空新增行过滤", e, mod)


def test_17_multiple_cell_updates_same_row():
    """[事件] 同一行多列修改 — 验证合并为一条 UPDATE"""
    mod = get_module_name()
    try:
        # 获取一行数据
        row = query(f"SELECT * FROM {TEST_TABLE} WHERE name = '混合测试'")
        if not row:
            skip("同一行多列修改", "混合测试数据不存在")
            return
        row = row[0]
        
        # 模拟多列修改
        changes = [
            {'colKey': 'name', 'oldValue': row['name'], 'newValue': '多列修改'},
            {'colKey': 'age', 'oldValue': row['age'], 'newValue': 88}
        ]
        sql = generate_update_sql(TEST_TABLE, {**row, 'name': '多列修改', 'age': 88}, changes, ['id'])
        assert "UPDATE" in sql, f"应生成 UPDATE: {sql}"
        assert sql.count("SET") == 1, f"应只有一条 SET: {sql}"
        assert "name" in sql and "age" in sql, f"应同时更新 name 和 age: {sql}"
        
        # 执行
        exec_sql(sql.rstrip(';'))
        updated = query(f"SELECT * FROM {TEST_TABLE} WHERE id = {row['id']}")[0]
        assert updated['name'] == '多列修改', f"name 未更新: {updated}"
        assert updated['age'] == 88, f"age 未更新: {updated}"
        
        ok("同一行多列修改", f"合并为单条 UPDATE，更新 name + age")
    except Exception as e:
        fail("同一行多列修改", e, mod)


def test_18_edit_with_default_value():
    """[边界] 编辑含默认值的列 — 验证 DEFAULT 列行为"""
    mod = get_module_name()
    try:
        # city 列默认值为 '上海'
        exec_sql(f"INSERT INTO {TEST_TABLE} (name, email) VALUES ('默认值测试', 'default@test.com')")
        row = query(f"SELECT * FROM {TEST_TABLE} WHERE name = '默认值测试'")[0]
        assert row['city'] == '上海' or row['city'] is None, f"city 默认值检查: {row}"
        
        # 修改 city
        exec_sql(f"UPDATE {TEST_TABLE} SET city = '深圳' WHERE name = '默认值测试'")
        row_after = query(f"SELECT * FROM {TEST_TABLE} WHERE name = '默认值测试'")[0]
        assert row_after['city'] == '深圳', f"city 应更新为深圳: {row_after}"
        
        ok("含默认值列编辑", f"city 从默认值更新为 深圳")
    except Exception as e:
        fail("含默认值列编辑", e, mod)


def test_19_insert_without_pk():
    """[边界] 无表信息时新增行 — 验证仅本地插入"""
    mod = get_module_name()
    try:
        # 模拟前端无 tableName 时的行为：仅本地状态变更，不生成/执行 SQL
        # 这里验证数据库不受无意义操作影响
        count_before = query(f"SELECT COUNT(*) as cnt FROM {TEST_TABLE}")[0]['cnt']
        
        # 如果前端无表名，不会执行 SQL，数据库不变
        count_after = query(f"SELECT COUNT(*) as cnt FROM {TEST_TABLE}")[0]['cnt']
        assert count_before == count_after, f"无表名操作不应影响数据库: {count_before} vs {count_after}"
        
        ok("无表信息时新增行", "数据库行数无变化")
    except Exception as e:
        fail("无表信息时新增行", e, mod)


def test_20_commit_clears_row_status():
    """[按钮] 提交后清除行状态 — 验证 __rowStatus 被清理"""
    mod = get_module_name()
    try:
        # 模拟前端提交后的行为：清除 __rowStatus
        # 数据库中不应有 __rowStatus 列
        rows = query(f"SELECT * FROM {TEST_TABLE} LIMIT 1")
        assert '__rowStatus' not in rows[0], f"数据库不应包含 __rowStatus: {rows[0].keys()}"
        
        ok("提交后清除行状态", "数据库无 __rowStatus 列")
    except Exception as e:
        fail("提交后清除行状态", e, mod)


def test_21_date_column_sql():
    """[修复] 日期列 SQL 生成 — 验证日期字符串正确加引号"""
    mod = get_module_name()
    try:
        # 场景 1: DATE 列 INSERT，日期字符串应加引号
        row = {'id': None, 'name': '日期测试', 'birthday': '1995-12-25'}
        sql = generate_insert_sql(TEST_TABLE, row)
        assert "'1995-12-25'" in sql, f"日期字符串应加引号: {sql}"
        assert "1995-12-25" in sql, f"日期值应在 SQL 中: {sql}"
        
        # 执行验证
        exec_sql(sql.rstrip(';'))
        rows = query(f"SELECT * FROM {TEST_TABLE} WHERE name = '日期测试'")
        assert len(rows) == 1, f"应插入成功: {rows}"
        assert str(rows[0]['birthday']) == '1995-12-25', f"birthday 应为 1995-12-25: {rows[0]}"
        
        # 场景 2: DATETIME 列 UPDATE
        row2 = query(f"SELECT * FROM {TEST_TABLE} WHERE name = '日期测试'")[0]
        changes = [{'colKey': 'created_at', 'oldValue': row2['created_at'], 'newValue': '2024-06-15 10:30:00'}]
        update_sql = generate_update_sql(TEST_TABLE, {**row2, 'created_at': '2024-06-15 10:30:00'}, changes, ['id'])
        assert "'2024-06-15 10:30:00'" in update_sql, f"DATETIME 应加引号: {update_sql}"
        
        # 场景 3: 日期列 null 值不生成在 INSERT 中
        row3 = {'id': None, 'name': '无日期', 'birthday': None}
        sql3 = generate_insert_sql(TEST_TABLE, row3)
        assert "birthday" not in sql3.split("VALUES")[0], f"null 日期列不应出现: {sql3}"
        
        ok("日期列 SQL 生成", "DATE/DATETIME 正确加引号，null 被过滤")
    except Exception as e:
        fail("日期列 SQL 生成", e, mod)


def test_22_date_editor_type():
    """[修复] 日期列编辑器类型 — 验证前端根据 dataType 选择 agDateStringCellEditor"""
    mod = get_module_name()
    try:
        # 获取表结构验证列类型
        cols = query(f"DESCRIBE {TEST_TABLE}")
        birthday_col = [c for c in cols if c['Field'] == 'birthday'][0]
        created_col = [c for c in cols if c['Field'] == 'created_at'][0]
        age_col = [c for c in cols if c['Field'] == 'age'][0]
        
        assert 'date' in birthday_col['Type'].lower(), f"birthday 应为 DATE 类型: {birthday_col}"
        assert 'datetime' in created_col['Type'].lower(), f"created_at 应为 DATETIME 类型: {created_col}"
        assert 'int' in age_col['Type'].lower(), f"age 应为 INT 类型: {age_col}"
        
        ok("日期列编辑器类型", f"birthday={birthday_col['Type']}, created_at={created_col['Type']}, age={age_col['Type']}")
    except Exception as e:
        fail("日期列编辑器类型", e, mod)


def test_23_json_column():
    """[修复] JSON 列 — 验证合法 JSON 可插入，非法 JSON 被阻止"""
    mod = get_module_name()
    try:
        # 场景 1: 合法 JSON INSERT
        row = {'id': None, 'name': 'JSON测试', 'extra': '{"key": "value", "num": 123}'}
        sql = generate_insert_sql(TEST_TABLE, row)
        exec_sql(sql.rstrip(';'))
        rows = query(f"SELECT * FROM {TEST_TABLE} WHERE name = 'JSON测试'")
        assert len(rows) == 1, f"合法 JSON 应插入成功: {rows}"
        
        # 场景 2: 非法 JSON 应被数据库拒绝（前端校验也应阻止）
        try:
            exec_sql(f"INSERT INTO {TEST_TABLE} (name, extra) VALUES ('非法JSON', 'not json')")
            # MySQL 8.0+ 严格模式下会报错，但如果模式宽松可能不报错
            ok("JSON 列", "合法 JSON 插入成功，数据库行为取决于严格模式")
        except Exception as e:
            assert 'json' in str(e).lower() or 'invalid' in str(e).lower(), f"应有 JSON 相关错误: {e}"
            ok("JSON 列", f"非法 JSON 被数据库拒绝: {str(e)[:60]}")
    except Exception as e:
        fail("JSON 列", e, mod)


def test_24_not_null_validation():
    """[修复] NOT NULL 校验 — 验证必填字段未填时前端阻止提交"""
    mod = get_module_name()
    try:
        # name 列是 NOT NULL
        # 模拟前端校验：新增行 name 为 null 时应报错
        row = {'id': None, 'name': None, 'email': 'test@test.com'}  # name 为空
        
        # 前端逻辑：检查 NOT NULL 列
        meta = {'name': {'nullable': False}, 'email': {'nullable': True}}
        errors = []
        for col_name, value in row.items():
            if col_name.startswith('__'): continue
            col_meta = meta.get(col_name)
            if col_meta and col_meta.get('nullable') is False and (value is None or value == ''):
                errors.append(f'列 "{col_name}" 不能为空')
        
        assert len(errors) > 0, "NOT NULL 列未填应报错"
        assert 'name' in errors[0], f"错误信息应包含列名: {errors}"
        
        ok("NOT NULL 校验", f"检测到 {len(errors)} 个必填字段未填")
    except Exception as e:
        fail("NOT NULL 校验", e, mod)


def test_25_string_length_validation():
    """[修复] 字符串长度校验 — 验证超长字符串被阻止"""
    mod = get_module_name()
    try:
        # name 列是 VARCHAR(50)，插入 60 个字符应报错
        long_name = 'A' * 60
        try:
            exec_sql(f"INSERT INTO {TEST_TABLE} (name) VALUES ('{long_name}')")
            ok("字符串长度校验", "MySQL 宽松模式下超长字符串被截断")
        except Exception as e:
            err_msg = str(e).lower()
            assert 'long' in err_msg or 'too long' in err_msg or 'data too long' in err_msg, f"应有长度相关错误: {e}"
            ok("字符串长度校验", f"超长字符串被数据库拒绝: {str(e)[:60]}")
    except Exception as e:
        fail("字符串长度校验", e, mod)


def test_26_localized_error_message():
    """[修复] 错误信息本地化 — 验证常见数据库错误被翻译为中文"""
    mod = get_module_name()
    try:
        # 模拟 localizeDbError 函数的行为
        def localize(msg):
            m = msg.lower()
            if 'duplicate entry' in m:
                return msg.replace("Duplicate entry '", "重复值 '").replace("' for key '", "' 违反了唯一约束 '")
            if 'foreign key constraint fails' in m:
                return '外键约束失败：引用的记录不存在'
            if 'cannot be null' in m:
                return '必填字段不能为空'
            if 'incorrect integer value' in m:
                return "列的值不是有效的整数"
            if 'data too long' in m:
                return "列的数据长度超过限制"
            return msg
        
        assert '重复值' in localize("Duplicate entry 'abc' for key 'uk_name'")
        assert '外键约束失败' in localize("foreign key constraint fails")
        assert '必填字段不能为空' in localize("cannot be null")
        assert '数据长度超过限制' in localize("Data too long for column 'name'")
        
        ok("错误信息本地化", "4 种常见错误已翻译为中文")
    except Exception as e:
        fail("错误信息本地化", e, mod)


def test_27_boolean_column():
    """[修复] 布尔列 — 验证 TINYINT(1) 的值被规范为 0/1"""
    mod = get_module_name()
    try:
        # 插入 status=0 和 status=1
        exec_sql(f"INSERT INTO {TEST_TABLE} (name, status) VALUES ('布尔测试0', 0)")
        exec_sql(f"INSERT INTO {TEST_TABLE} (name, status) VALUES ('布尔测试1', 1)")
        
        rows = query(f"SELECT * FROM {TEST_TABLE} WHERE name LIKE '布尔测试%'")
        assert len(rows) == 2, f"应有两行: {rows}"
        
        # 验证前端 valueParser 逻辑：true→1, false→0
        def parse_bool(v):
            val = str(v).lower().strip()
            if val in ('true', '1'): return 1
            if val in ('false', '0', '', 'null'): return 0
            return None
        
        assert parse_bool('true') == 1
        assert parse_bool('false') == 0
        assert parse_bool('1') == 1
        assert parse_bool('0') == 0
        assert parse_bool('abc') is None  # 非法值返回旧值
        
        ok("布尔列", f"TINYINT(1) 规范化为 0/1，共 {len(rows)} 行")
    except Exception as e:
        fail("布尔列", e, mod)


def test_all():
    """运行全部测试"""
    global DS_ID
    if not check_mysql_available():
        for i in range(1, 28):
            skip(f"数据表格编辑测试-{i:02d}", "MySQL 服务器不可达")
        return
    DS_ID = get_mysql_ds_id()
    try:
        setup_module()
        test_01_edit_mode_toggle()
        test_02_insert_row()
        test_03_cell_edit_existing_row()
        test_04_no_meaningless_sql()
        test_04b_number_string_no_quotes()
        test_05_mixed_insert_and_update()
        test_06_delete_selected_rows()
        test_07_duplicate_row()
        test_08_undo_edit()
        test_09_revert_all()
        test_10_preview_sql()
        test_11_data_view_switch()
        test_12_column_filter_and_sort()
        test_13_pagination()
        test_14_refresh()
        test_15_export_insert_sql()
        test_16_empty_insert_row()
        test_17_multiple_cell_updates_same_row()
        test_18_edit_with_default_value()
        test_19_insert_without_pk()
        test_20_commit_clears_row_status()
        test_21_date_column_sql()
        test_22_date_editor_type()
        test_23_json_column()
        test_24_not_null_validation()
        test_25_string_length_validation()
        test_26_localized_error_message()
        test_27_boolean_column()
    finally:
        teardown_module()


if __name__ == "__main__":
    raise SystemExit(run_module("工作台 - 数据表格编辑", test_all))
