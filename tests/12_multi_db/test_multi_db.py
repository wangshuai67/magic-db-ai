"""
多数据库类型全功能回归测试。

真实连接清单必须通过仓库外 ``MAGIC_TEST_MULTI_DB_CONFIG_FILE`` 提供；未配置时
整个模块明确跳过，不会读取公共仓库中的真实地址或凭据。
"""
import sys
import os
import json
import time

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..'))

from tests.utils import api_get, api_post, api_delete, api_put, ok, fail, skip, run_module, get_module_name

_config_path = (
    os.environ.get("MAGIC_TEST_MULTI_DB_CONFIG_FILE")
    or os.environ.get("MAGIC_TEST_DATABASES_FILE")
)
if _config_path:
    with open(os.path.expanduser(_config_path), "r", encoding="utf-8") as _f:
        _HOME_CONFIG = json.load(_f)
else:
    _HOME_CONFIG = {"host": "", "databases": []}

HOME_HOST = _HOME_CONFIG.get("host") or ""
IMPORTED_IDS = []  # 记录导入的数据源 ID，用于清理


# ============ 辅助函数 ============

def _find_db(name_keyword):
    """根据名称关键词查找数据源配置"""
    for db in _HOME_CONFIG["databases"]:
        if name_keyword.lower() in db["name"].lower():
            return db
    return None


def _import_datasource(db_config):
    """导入单个数据源，返回 (ds_id, db_type) 或 (None, None)"""
    try:
        result = api_post("/api/datasource", db_config)
        if result.get("code") == 200:
            ds_id = result["data"]["id"]
            IMPORTED_IDS.append(ds_id)
            return ds_id, db_config["dbType"]
    except Exception:
        pass
    return None, None


def _cleanup():
    """删除所有导入的数据源"""
    for ds_id in IMPORTED_IDS:
        try:
            api_delete(f"/api/datasource/{ds_id}")
        except Exception:
            pass
    IMPORTED_IDS.clear()


# ============ 测试函数 ============

def test_01_import_all():
    """批量导入所有家用服务器数据源（已存在则跳过）"""
    mod = get_module_name()
    imported = 0
    failed = 0
    existed = 0

    # 先获取已有数据源名称列表，避免重复导入
    existing_names = set()
    try:
        r = api_get("/api/datasource/list")
        for ds in r.get("data", []):
            existing_names.add(ds.get("name", ""))
    except Exception:
        pass

    for db in _HOME_CONFIG["databases"]:
        name = db["name"]
        db_type = db["dbType"]
        if name in existing_names:
            existed += 1
            # 找到已有数据源ID并记录
            try:
                r = api_get("/api/datasource/list")
                for ds in r.get("data", []):
                    if ds.get("name") == name:
                        IMPORTED_IDS.append(ds["id"])
                        break
            except Exception:
                pass
            continue
        try:
            result = api_post("/api/datasource", db)
            if result.get("code") == 200:
                ds_id = result["data"]["id"]
                IMPORTED_IDS.append(ds_id)
                imported += 1
                print(f"       {name} ({db_type}) -> id={ds_id}")
            else:
                failed += 1
                print(f"       {name} FAIL: {result.get('message', '')[:60]}")
        except Exception as e:
            failed += 1
            print(f"       {name} ERROR: {str(e)[:60]}")

    if failed:
        fail("批量导入数据源", f"失败={failed} (新建={imported}, 已存在={existed})", mod)
    else:
        ok("批量导入数据源", f"新建={imported}, 已存在={existed}")
    return len(IMPORTED_IDS) > 0, imported, failed


def test_02_connection_tests():
    """逐个测试数据源连通性"""
    mod = get_module_name()
    success = 0
    failed = 0

    for ds_id in IMPORTED_IDS:
        try:
            result = api_post(f"/api/datasource/{ds_id}/test", {}, timeout=30)
            if result.get("code") == 200 and result.get("data") == True:
                success += 1
            else:
                failed += 1
                print(f"       ds_id={ds_id} FAIL: {result.get('message', '')[:60]}")
        except Exception as e:
            failed += 1
            print(f"       ds_id={ds_id} ERROR: {str(e)[:60]}")

    if failed:
        fail("数据源连通性测试", f"失败={failed}/{success + failed}", mod)
    elif success == 0:
        skip("数据源连通性测试", "无数据源可测")
    else:
        ok("数据源连通性测试", f"成功={success}")


def test_03_metadata_databases():
    """测试每个数据源获取数据库列表"""
    mod = get_module_name()
    tested = 0
    skipped = 0
    failed = 0

    for ds_id in IMPORTED_IDS:
        try:
            data = api_get("/api/metadata/databases", {
                "dataSourceId": ds_id,
            }, timeout=30)
            dbs = data.get("data", [])
            if isinstance(dbs, list) and len(dbs) > 0:
                tested += 1
            else:
                skipped += 1
        except Exception:
            failed += 1

    if failed:
        fail("元数据-数据库列表", f"失败={failed}, 成功={tested}", mod)
    elif tested == 0:
        skip("元数据-数据库列表", f"全部跳过({skipped})")
    else:
        ok("元数据-数据库列表", f"成功={tested}, 跳过={skipped}")


def test_04_metadata_tables():
    """测试每个数据源获取表列表（使用第一个数据库）"""
    mod = get_module_name()
    tested = 0
    skipped = 0
    failed = 0

    for ds_id in IMPORTED_IDS:
        try:
            # 先获取数据库列表
            data = api_get("/api/metadata/databases", {
                "dataSourceId": ds_id,
            }, timeout=30)
            dbs = data.get("data", [])
            if not dbs:
                skipped += 1
                continue

            first_db = dbs[0]
            tables_data = api_get("/api/metadata/tables", {
                "dataSourceId": ds_id,
                "database": first_db,
            }, timeout=30)
            tables = tables_data.get("data", [])
            if isinstance(tables, list):
                tested += 1
            else:
                skipped += 1
        except Exception:
            failed += 1

    if failed:
        fail("元数据-表列表", f"失败={failed}, 成功={tested}", mod)
    elif tested == 0:
        skip("元数据-表列表", f"全部跳过({skipped})")
    else:
        ok("元数据-表列表", f"成功={tested}, 跳过={skipped}")


def test_05_metadata_table_detail():
    """对第一个有表的数据源测试表详情"""
    mod = get_module_name()
    tested = 0
    skipped = 0
    failed = 0

    for ds_id in IMPORTED_IDS:
        try:
            data = api_get("/api/metadata/databases", {
                "dataSourceId": ds_id,
            }, timeout=30)
            dbs = data.get("data", [])
            if not dbs:
                continue

            first_db = dbs[0]
            tables_data = api_get("/api/metadata/tables", {
                "dataSourceId": ds_id,
                "database": first_db,
            }, timeout=30)
            tables = tables_data.get("data", [])
            if not tables:
                continue

            first_table = tables[0]
            detail = api_get("/api/metadata/table-detail", {
                "dataSourceId": ds_id,
                "database": first_db,
                "tableName": first_table,
            }, timeout=30)
            columns = detail.get("data", {}).get("columns", [])
            if isinstance(columns, list) and len(columns) > 0:
                tested += 1
            else:
                skipped += 1
        except Exception:
            failed += 1

        # 只测前 3 个，避免过慢
        if tested + skipped + failed >= 3:
            break

    if failed:
        fail("元数据-表详情", f"失败={failed}, 成功={tested}", mod)
    elif tested == 0:
        skip("元数据-表详情", f"全部跳过({skipped})")
    else:
        ok("元数据-表详情", f"成功={tested}, 跳过={skipped}")


def test_06_sql_execute():
    """对每个数据源执行基础 SELECT 查询"""
    mod = get_module_name()
    tested = 0
    skipped = 0
    failed = 0

    # 不同数据库类型的 SELECT 查询
    type_queries = {
        "oracle": "SELECT 1 FROM DUAL",
        "dm": "SELECT 1 FROM DUAL",
    }

    for ds_id in IMPORTED_IDS:
        try:
            # 获取数据源详情以确定 dbType
            detail = api_get(f"/api/datasource/{ds_id}")
            db_type = detail.get("data", {}).get("dbType", "").lower()

            # 先获取数据库
            data = api_get("/api/metadata/databases", {
                "dataSourceId": ds_id,
            }, timeout=30)
            dbs = data.get("data", [])
            if not dbs:
                skipped += 1
                continue

            first_db = dbs[0]
            sql = type_queries.get(db_type, "SELECT 1")
            result = api_post("/api/sql/execute", {
                "dataSourceId": ds_id,
                "databaseName": first_db,
                "sql": sql,
            }, timeout=30)
            if result.get("code") == 200:
                tested += 1
            else:
                skipped += 1
        except Exception:
            failed += 1

    if failed:
        fail("SQL执行-SELECT", f"失败={failed}, 成功={tested}", mod)
    elif tested == 0:
        skip("SQL执行-SELECT", f"全部跳过({skipped})")
    else:
        ok("SQL执行-SELECT", f"成功={tested}, 跳过={skipped}")


def test_07_ddl_export():
    """对有表的数据源测试 DDL 导出"""
    mod = get_module_name()
    tested = 0
    skipped = 0
    failed = 0

    for ds_id in IMPORTED_IDS[:3]:  # 只测前 3 个
        try:
            data = api_get("/api/metadata/databases", {
                "dataSourceId": ds_id,
            }, timeout=30)
            dbs = data.get("data", [])
            if not dbs:
                continue

            first_db = dbs[0]
            tables_data = api_get("/api/metadata/tables", {
                "dataSourceId": ds_id,
                "database": first_db,
            }, timeout=30)
            tables = tables_data.get("data", [])
            if not tables:
                continue

            first_table = tables[0]
            ddl_data = api_get("/api/metadata/ddl/table", {
                "dataSourceId": ds_id,
                "tableName": first_table,
                "databaseName": first_db,
            }, timeout=30)
            ddl = ddl_data.get("data", "")
            if ddl and "CREATE" in str(ddl).upper():
                tested += 1
            else:
                skipped += 1
        except Exception:
            failed += 1

    if failed:
        fail("DDL导出", f"失败={failed}, 成功={tested}", mod)
    elif tested == 0:
        skip("DDL导出", f"全部跳过({skipped})")
    else:
        ok("DDL导出", f"成功={tested}, 跳过={skipped}")


def test_08_schema_hint():
    """测试 Schema Hint（仅测第一个数据源，耗时较长）"""
    mod = get_module_name()
    if not IMPORTED_IDS:
        skip("SchemaHint", "无可用数据源")
        return

    ds_id = IMPORTED_IDS[0]
    try:
        data = api_get("/api/metadata/schema-hint", {
            "dataSourceId": ds_id,
        }, timeout=120)
        result = data.get("data", {})
        tables = result.get("tables", []) if isinstance(result, dict) else []
        columns = result.get("columns", {}) if isinstance(result, dict) else {}
        ok("SchemaHint", f"tables={len(tables)}, columns_keys={len(columns)}")
    except Exception as e:
        fail("SchemaHint", e, mod)


def test_99_cleanup():
    """清理所有导入的数据源"""
    mod = get_module_name()
    total = len(IMPORTED_IDS)
    deleted = 0
    for ds_id in IMPORTED_IDS:
        try:
            api_delete(f"/api/datasource/{ds_id}")
            deleted += 1
        except Exception:
            pass
    IMPORTED_IDS.clear()
    if deleted < total:
        fail("清理数据源", f"仅删除 {deleted}/{total}", mod)
    else:
        ok("清理数据源", f"已删除={deleted}")


# ============ DDL 操作测试（每种数据库类型） ============

# 不同方言的 SQL 模板
_DIALECT_SQL = {
    "MYSQL": {
        "create_db": "CREATE DATABASE IF NOT EXISTS {db} DEFAULT CHARACTER SET utf8mb4",
        "create_table": "CREATE TABLE IF NOT EXISTS {table} ("
            "id INT AUTO_INCREMENT PRIMARY KEY, "
            "name VARCHAR(100) NOT NULL, "
            "val INT DEFAULT 0, "
            "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP"
            ")",
        "create_view": "CREATE OR REPLACE VIEW {view} AS SELECT id, name, val FROM {table}",
        "drop_view": "DROP VIEW IF EXISTS {view}",
        "drop_table": "DROP TABLE IF EXISTS {table}",
        "drop_db": "DROP DATABASE IF EXISTS {db}",
        "insert": "INSERT INTO {table} (name, val) VALUES ('{n}', {v})",
        "quoted_insert": "INSERT INTO `{table}` (`name`, `val`) VALUES ('{n}', {v})",
    },
    "MARIADB": {
        "create_db": "CREATE DATABASE IF NOT EXISTS {db} DEFAULT CHARACTER SET utf8mb4",
        "create_table": "CREATE TABLE IF NOT EXISTS {table} ("
            "id INT AUTO_INCREMENT PRIMARY KEY, "
            "name VARCHAR(100) NOT NULL, "
            "val INT DEFAULT 0, "
            "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP"
            ")",
        "create_view": "CREATE OR REPLACE VIEW {view} AS SELECT id, name, val FROM {table}",
        "drop_view": "DROP VIEW IF EXISTS {view}",
        "drop_table": "DROP TABLE IF EXISTS {table}",
        "drop_db": "DROP DATABASE IF EXISTS {db}",
        "insert": "INSERT INTO {table} (name, val) VALUES ('{n}', {v})",
    },
    "OCEANBASE": {
        "create_db": "CREATE DATABASE IF NOT EXISTS {db}",
        "create_table": "CREATE TABLE IF NOT EXISTS {table} ("
            "id INT AUTO_INCREMENT PRIMARY KEY, "
            "name VARCHAR(100) NOT NULL, "
            "val INT DEFAULT 0, "
            "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP"
            ")",
        "create_view": "CREATE OR REPLACE VIEW {view} AS SELECT id, name, val FROM {table}",
        "drop_view": "DROP VIEW IF EXISTS {view}",
        "drop_table": "DROP TABLE IF EXISTS {table}",
        "drop_db": "DROP DATABASE IF EXISTS {db}",
        "insert": "INSERT INTO {table} (name, val) VALUES ('{n}', {v})",
    },
    "TIDB": {
        "create_db": "CREATE DATABASE IF NOT EXISTS {db}",
        "create_table": "CREATE TABLE IF NOT EXISTS {table} ("
            "id INT AUTO_INCREMENT PRIMARY KEY, "
            "name VARCHAR(100) NOT NULL, "
            "val INT DEFAULT 0, "
            "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP"
            ")",
        "create_view": "CREATE OR REPLACE VIEW {view} AS SELECT id, name, val FROM {table}",
        "drop_view": "DROP VIEW IF EXISTS {view}",
        "drop_table": "DROP TABLE IF EXISTS {table}",
        "drop_db": "DROP DATABASE IF EXISTS {db}",
        "insert": "INSERT INTO {table} (name, val) VALUES ('{n}', {v})",
    },
    "POSTGRESQL": {
        "create_db": None,  # 用后端 API 创建
        "create_table": "CREATE TABLE IF NOT EXISTS {table} ("
            "id SERIAL PRIMARY KEY, "
            "name VARCHAR(100) NOT NULL, "
            "val INT DEFAULT 0, "
            "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP"
            ")",
        "create_view": "CREATE OR REPLACE VIEW {view} AS SELECT id, name, val FROM {table}",
        "drop_view": "DROP VIEW IF EXISTS {view}",
        "drop_table": "DROP TABLE IF EXISTS {table}",
        "drop_db": None,  # PG 不允许在连接到的数据库上 DROP
        "insert": "INSERT INTO {table} (name, val) VALUES ('{n}', {v})",
    },
    "KINGBASE": {
        "create_db": None,
        "create_table": "CREATE TABLE IF NOT EXISTS {table} ("
            "id SERIAL PRIMARY KEY, "
            "name VARCHAR(100) NOT NULL, "
            "val INT DEFAULT 0, "
            "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP"
            ")",
        "create_view": "CREATE OR REPLACE VIEW {view} AS SELECT id, name, val FROM {table}",
        "drop_view": "DROP VIEW IF EXISTS {view}",
        "drop_table": "DROP TABLE IF EXISTS {table}",
        "drop_db": None,
        "insert": "INSERT INTO {table} (name, val) VALUES ('{n}', {v})",
    },
    "SQLSERVER": {
        "create_db": None,  # 用后端 API 创建
        "create_table": "IF OBJECT_ID('{table}', 'U') IS NULL "
            "CREATE TABLE {table} ("
            "id INT IDENTITY(1,1) PRIMARY KEY, "
            "name VARCHAR(100) NOT NULL, "
            "val INT DEFAULT 0, "
            "created_at DATETIME DEFAULT GETDATE()"
            ")",
        "create_view": "CREATE OR ALTER VIEW {view} AS SELECT id, name, val FROM {table}",
        "drop_view": "DROP VIEW IF EXISTS {view}",
        "drop_table": "DROP TABLE IF EXISTS {table}",
        "drop_db": None,
        "insert": "INSERT INTO {table} (name, val) VALUES ('{n}', {v})",
    },
    "CLICKHOUSE": {
        "create_db": None,  # ClickHouse 不支持通过后端 API 创建
        "create_table": "CREATE TABLE IF NOT EXISTS {table} ("
            "id Int32, "
            "name String, "
            "val Int32 DEFAULT 0, "
            "created_at DateTime DEFAULT now()"
            ") ENGINE = MergeTree() ORDER BY id",
        "create_view": "CREATE OR REPLACE VIEW {view} AS SELECT id, name, val FROM {table}",
        "drop_view": "DROP VIEW IF EXISTS {view}",
        "drop_table": "DROP TABLE IF EXISTS {table}",
        "drop_db": None,
        "insert": "INSERT INTO {table} (id, name, val, created_at) VALUES ({i}, '{n}', {v}, now())",
    },
    "ORACLE": {
        "create_db": None,  # Oracle 需要表空间/用户，跳过
        "create_table": "BEGIN EXECUTE IMMEDIATE 'CREATE TABLE {table} ("
            "id NUMBER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "
            "name VARCHAR2(100) NOT NULL, "
            "val NUMBER DEFAULT 0, "
            "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP"
            ")'; EXCEPTION WHEN OTHERS THEN IF SQLCODE != -955 THEN RAISE; END IF; END;",
        "create_view": "CREATE OR REPLACE VIEW {view} AS SELECT id, name, val FROM {table}",
        "drop_view": "BEGIN EXECUTE IMMEDIATE 'DROP VIEW {view}'; EXCEPTION WHEN OTHERS THEN NULL; END;",
        "drop_table": "BEGIN EXECUTE IMMEDIATE 'DROP TABLE {table}'; EXCEPTION WHEN OTHERS THEN NULL; END;",
        "drop_db": None,
        "insert": "INSERT INTO {table} (id, name, val) VALUES ({i}, '{n}', {v})",
    },
    "DM": {
        "create_db": None,  # DM8 不支持通过后端 API 创建
        "create_table": "CREATE TABLE {table} ("
            "id INT IDENTITY PRIMARY KEY, "
            "name VARCHAR(100) NOT NULL, "
            "val INT DEFAULT 0, "
            "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP"
            ")",
        "create_view": "CREATE OR REPLACE VIEW {view} AS SELECT id, name, val FROM {table}",
        "drop_view": "DROP VIEW IF EXISTS {view}",
        "drop_table": "DROP TABLE IF EXISTS {table}",
        "drop_db": None,
        "insert": "INSERT INTO {table} (name, val) VALUES ('{n}', {v})",
    },
}


def _get_dialect_sql(db_type, template_key, **kwargs):
    """获取指定方言的 SQL 模板并填充参数"""
    dialect = _DIALECT_SQL.get(db_type, _DIALECT_SQL["MYSQL"])
    template = dialect.get(template_key)
    if template is None:
        return None
    return template.format(**kwargs)


def _get_db_info(ds_id):
    """获取数据源的 dbType、name 和可用数据库列表"""
    try:
        detail = api_get(f"/api/datasource/{ds_id}")
        ds_info = detail.get("data", {})
        db_type = ds_info.get("dbType", "").upper()
        ds_name = ds_info.get("name", "")

        dbs_data = api_get("/api/metadata/databases", {"dataSourceId": ds_id}, timeout=30)
        dbs = dbs_data.get("data", [])
        return db_type, ds_name, dbs
    except Exception:
        return None, None, []


def _exec_sql_ddl(ds_id, db_name, sql):
    """执行 DDL SQL，返回是否成功"""
    try:
        result = api_post("/api/sql/execute", {
            "dataSourceId": ds_id,
            "databaseName": db_name,
            "sql": sql,
        }, timeout=30)
        return result.get("code") == 200 and result.get("data", {}).get("success", False)
    except Exception:
        return False


def _exec_sql_query(ds_id, db_name, sql):
    """执行查询 SQL，返回行列表"""
    try:
        result = api_post("/api/sql/execute", {
            "dataSourceId": ds_id,
            "databaseName": db_name,
            "sql": sql,
        }, timeout=30)
        if result.get("code") == 200:
            data = result.get("data", {})
            if data.get("success"):
                return data.get("data", [])
    except Exception:
        pass
    return None


def _select_work_database(db_type, ds_name, databases):
    """选择 DDL 测试工作库；Oracle 必须使用当前连接用户 schema。"""
    if str(db_type).upper() == "ORACLE":
        config = next(
            (item for item in _HOME_CONFIG.get("databases", []) if item.get("name") == ds_name),
            {},
        )
        username = str(config.get("username") or "").strip()
        if username:
            return username.upper()
    return databases[0] if databases else None


def test_09_ddl_operations():
    """对每种数据库类型执行 DDL 操作：CREATE DATABASE → TABLE → VIEW → CRUD → DROP"""
    mod = get_module_name()
    TEST_DB = "test_ddl_db"
    TEST_TABLE = "test_ddl_t"
    TEST_VIEW = "test_ddl_v"

    # 临时关闭安全守卫以允许 DROP 清理
    def _disable_guard():
        try:
            api_put("/api/settings/sql-safety", {"guardEnabled": False})
        except Exception:
            pass

    def _enable_guard():
        try:
            api_put("/api/settings/sql-safety", {"guardEnabled": True})
        except Exception:
            pass

    total_dbs = 0
    ok_count = 0

    for ds_id in IMPORTED_IDS:
        db_type, ds_name, dbs = _get_db_info(ds_id)
        if not db_type:
            continue

        print(f"\n  [{db_type}] {ds_name} (id={ds_id})")
        total_dbs += 1
        steps_ok = 0
        steps_total = 0

        # Oracle 的 metadata/databases 会返回大量可见 schema，首项不一定是当前用户。
        # 在其他用户 schema 下建表会触发 ORA-01031，因此 Oracle 固定使用连接用户名。
        work_db = _select_work_database(db_type, ds_name, dbs)
        if not work_db:
            print(f"      无可用数据库，跳过")
            continue

        # 对于没有 CREATE DATABASE 或后端 API 不支持的，跳过创建数据库
        has_created_db = False

        # Step 0: 清理上次测试残留（关闭安全守卫以允许 DROP）
        _disable_guard()
        for cleanup_obj, obj_type in [(TEST_VIEW, "view"), (TEST_TABLE, "table")]:
            drop_sql = _get_dialect_sql(db_type, f"drop_{obj_type}", **{obj_type: cleanup_obj})
            if drop_sql:
                try:
                    _exec_sql_ddl(ds_id, work_db, drop_sql)
                except Exception:
                    pass
        # 尝试删除旧 test_ddl_db（如果存在）
        drop_db_sql = _get_dialect_sql(db_type, "drop_db", db=TEST_DB)
        if drop_db_sql:
            admin_db = "mysql" if db_type in ("MYSQL", "MARIADB", "TIDB", "OCEANBASE") else work_db
            try:
                _exec_sql_ddl(ds_id, admin_db, drop_db_sql)
            except Exception:
                pass
        _enable_guard()

        # Step 1: CREATE DATABASE（能力探测；不属于 CRUD+VIEW 必测计分）
        create_db_success = False
        try:
            result = api_post("/api/metadata/databases", {
                "dataSourceId": ds_id,
                "databaseName": TEST_DB,
            }, timeout=30)
            if result.get("code") == 200 and result.get("data"):
                create_db_success = True
                has_created_db = True
                work_db = TEST_DB
                print(f"      [OK] CREATE DATABASE {TEST_DB}")
            else:
                msg = result.get("message", "")[:40]
                if "already exists" in str(msg).lower() or "exists" in str(msg).lower():
                    # DB already exists — use it
                    has_created_db = False  # 不是我们创建的，不删除
                    work_db = TEST_DB
                    print(f"      [OK] DATABASE {TEST_DB} 已存在，复用")
                else:
                    print(f"      [SKIP] CREATE DATABASE: {msg}")
        except Exception as e:
            err = str(e)[:60]
            if "不支持的数据库类型" in err or "Oracle 语法体系" in err:
                print(f"      [SKIP] CREATE DATABASE 不支持")
            else:
                # 尝试直接用 SQL 创建
                create_sql = _get_dialect_sql(db_type, "create_db", db=TEST_DB)
                if create_sql:
                    create_db_success = _exec_sql_ddl(ds_id, work_db, create_sql)
                    if create_db_success:
                        has_created_db = True
                        work_db = TEST_DB
                        print(f"      [OK] CREATE DATABASE (SQL) {TEST_DB}")
                    else:
                        # 可能 DB 已存在，尝试直接使用
                        if work_db:
                            print(f"      [SKIP] CREATE DATABASE 失败，使用已有库 {work_db}")
                        else:
                            print(f"      [FAIL] CREATE DATABASE")
                            continue
                else:
                    print(f"      [SKIP] CREATE DATABASE 不支持，使用已有库 {work_db}")

        # Step 2: CREATE TABLE
        steps_total += 1
        create_tbl_sql = _get_dialect_sql(db_type, "create_table", table=TEST_TABLE)
        if create_tbl_sql and _exec_sql_ddl(ds_id, work_db, create_tbl_sql):
            steps_ok += 1
            print(f"      [OK] CREATE TABLE {TEST_TABLE}")
        else:
            print(f"      [FAIL] CREATE TABLE")
            continue

        # Step 3: INSERT 数据
        steps_total += 1
        inserted = 0
        test_data = [("Alice", 100), ("Bob", 200), ("Carol", 300)]
        for i, (n, v) in enumerate(test_data, 1):
            insert_sql = _get_dialect_sql(db_type, "insert", table=TEST_TABLE, n=n, v=v, i=i)
            if insert_sql and _exec_sql_ddl(ds_id, work_db, insert_sql):
                inserted += 1
        if inserted == 3:
            steps_ok += 1
            print(f"      [OK] INSERT 3 rows")
        else:
            print(f"      [FAIL] INSERT ({inserted}/3)")

        # Step 4: SELECT 验证
        steps_total += 1
        rows = _exec_sql_query(ds_id, work_db, f"SELECT * FROM {TEST_TABLE} ORDER BY id")
        if rows is not None and len(rows) >= 3:
            steps_ok += 1
            print(f"      [OK] SELECT {len(rows)} rows")
        else:
            print(f"      [FAIL] SELECT returned {len(rows) if rows else 'error'}")

        # Step 5: UPDATE
        steps_total += 1
        update_sql = _get_dialect_sql(db_type, "update", table=TEST_TABLE, set="val = 999", where="name = 'Alice'")
        if update_sql is None:
            update_sql = f"UPDATE {TEST_TABLE} SET val = 999 WHERE name = 'Alice'"
        if _exec_sql_ddl(ds_id, work_db, update_sql):
            # 验证
            check = _exec_sql_query(ds_id, work_db, f"SELECT val FROM {TEST_TABLE} WHERE name = 'Alice'")
            if check and len(check) > 0:
                # 检查 val 是否为 999（可能是字符串或数字）
                val = list(check[0].values())[0] if check[0] else None
                if val == 999 or str(val) == '999':
                    steps_ok += 1
                    print(f"      [OK] UPDATE val=999")
                else:
                    print(f"      [FAIL] UPDATE val={val}")
            else:
                print(f"      [FAIL] UPDATE verification")
        else:
            print(f"      [FAIL] UPDATE")

        # Step 6: DELETE
        steps_total += 1
        delete_sql = f"DELETE FROM {TEST_TABLE} WHERE name = 'Carol'"
        if _exec_sql_ddl(ds_id, work_db, delete_sql):
            check = _exec_sql_query(ds_id, work_db, f"SELECT COUNT(*) as cnt FROM {TEST_TABLE}")
            if check and len(check) > 0:
                cnt = list(check[0].values())[0] if check[0] else None
                if cnt == 2 or str(cnt) == '2':
                    steps_ok += 1
                    print(f"      [OK] DELETE (2 remain)")
                else:
                    print(f"      [FAIL] DELETE count={cnt}")
            else:
                print(f"      [FAIL] DELETE verification")
        else:
            print(f"      [FAIL] DELETE")

        # Step 7: CREATE VIEW
        steps_total += 1
        create_view_sql = _get_dialect_sql(db_type, "create_view", view=TEST_VIEW, table=TEST_TABLE)
        if create_view_sql and _exec_sql_ddl(ds_id, work_db, create_view_sql):
            steps_ok += 1
            print(f"      [OK] CREATE VIEW {TEST_VIEW}")
        else:
            # ClickHouse/SQL Server 等可能语法不同
            alt_view_sql = f"CREATE VIEW {TEST_VIEW} AS SELECT id, name, val FROM {TEST_TABLE}"
            if _exec_sql_ddl(ds_id, work_db, alt_view_sql):
                steps_ok += 1
                print(f"      [OK] CREATE VIEW (alt) {TEST_VIEW}")
            else:
                print(f"      [SKIP] CREATE VIEW 不支持")

        # Step 8: SELECT from VIEW
        steps_total += 1
        view_rows = _exec_sql_query(ds_id, work_db, f"SELECT * FROM {TEST_VIEW} ORDER BY id")
        if view_rows is not None and len(view_rows) >= 1:
            steps_ok += 1
            print(f"      [OK] SELECT VIEW {len(view_rows)} rows")
        else:
            print(f"      [SKIP] SELECT VIEW")

        # CLEANUP: DROP VIEW / TABLE / DATABASE（关闭安全守卫）
        _disable_guard()
        # DROP VIEW
        drop_view_sql = _get_dialect_sql(db_type, "drop_view", view=TEST_VIEW)
        if drop_view_sql:
            try:
                _exec_sql_ddl(ds_id, work_db, drop_view_sql)
            except Exception:
                pass

        # DROP TABLE
        drop_table_sql = _get_dialect_sql(db_type, "drop_table", table=TEST_TABLE)
        if drop_table_sql:
            try:
                _exec_sql_ddl(ds_id, work_db, drop_table_sql)
            except Exception:
                pass

        # DROP DATABASE（只有我们创建的新库才删除）
        if has_created_db:
            drop_db_sql = _get_dialect_sql(db_type, "drop_db", db=TEST_DB)
            if drop_db_sql:
                admin_db = "mysql" if db_type in ("MYSQL", "MARIADB", "TIDB", "OCEANBASE") else work_db
                try:
                    _exec_sql_ddl(ds_id, admin_db, drop_db_sql)
                except Exception:
                    pass
        _enable_guard()

        if steps_ok == steps_total:
            ok_count += 1
            print(f"      >>> ALL {steps_ok}/{steps_total} OK")

    if ok_count < total_dbs:
        fail("DDL操作(CRUD+VIEW)", f"仅 {ok_count}/{total_dbs} 种数据库全通过", mod)
    else:
        ok("DDL操作(CRUD+VIEW)", f"全通过={ok_count}/{total_dbs} 种数据库")


def _setup_test_infrastructure():
    """在 MySQL 上创建测试库和测试表，供下游测试模块使用"""
    mysql_id = None
    for ds_id in IMPORTED_IDS:
        try:
            detail = api_get(f"/api/datasource/{ds_id}")
            if detail.get("data", {}).get("dbType") == "MYSQL":
                mysql_id = ds_id
                break
        except Exception:
            pass
    if not mysql_id:
        return

    # 创建 test_auto_created 数据库
    try:
        api_post("/api/sql/execute", {
            "dataSourceId": mysql_id,
            "databaseName": "mysql",
            "sql": "CREATE DATABASE IF NOT EXISTS test_auto_created"
        })
    except Exception:
        pass

    # 创建 wb_edit_test 表（供 test_table_edit 使用）
    try:
        api_post("/api/sql/execute", {
            "dataSourceId": mysql_id,
            "databaseName": "test_auto_created",
            "sql": """CREATE TABLE IF NOT EXISTS wb_edit_test (
                id INT PRIMARY KEY AUTO_INCREMENT,
                name VARCHAR(50) NOT NULL,
                email VARCHAR(100),
                age INT,
                city VARCHAR(50) DEFAULT '上海',
                birthday DATE,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                extra JSON,
                status TINYINT(1) DEFAULT 1
            )"""
        })
    except Exception:
        pass

    # 创建 _test_table（供 test_tables/test_table_detail 使用）
    try:
        api_post("/api/sql/execute", {
            "dataSourceId": mysql_id,
            "databaseName": "test_auto_created",
            "sql": "CREATE TABLE IF NOT EXISTS _test_table (id INT PRIMARY KEY AUTO_INCREMENT, name VARCHAR(50))"
        })
    except Exception:
        pass


def test_all():
    """运行全流程多数据库测试"""
    mod = get_module_name()

    if not HOME_HOST or not _HOME_CONFIG.get("databases"):
        skip("多数据库回归测试", "未配置 MAGIC_TEST_MULTI_DB_CONFIG_FILE，真实数据库测试不可用")
        return

    # 检查私有配置指定的服务器是否可达
    import socket
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.settimeout(3)
    reachable = sock.connect_ex((HOME_HOST, 3306)) == 0  # 以 MySQL 端口探测
    sock.close()

    if not reachable:
        skip("多数据库回归测试", f"主机 {HOME_HOST} 不可达，跳过全部")
        return

    print(f"\n{'='*60}")
    print(f" 多数据库回归测试 — {HOME_HOST}")
    print(f" 数据库数量: {len(_HOME_CONFIG['databases'])}")
    print(f"{'='*60}")

    success, imported, failed_import = test_01_import_all()
    if not success:
        print("  没有成功导入任何数据源，测试终止")
        return

    # 为下游测试创建 MySQL 测试基础设施
    _setup_test_infrastructure()

    test_02_connection_tests()
    test_03_metadata_databases()
    test_04_metadata_tables()
    test_05_metadata_table_detail()
    test_06_sql_execute()
    test_07_ddl_export()
    test_08_schema_hint()
    test_09_ddl_operations()
    # 不自动清理：作为 00 环境初始化 时，其他模块需要用到导入的数据源
    # 需要清理时手动运行: _cleanup()


if __name__ == "__main__":
    raise SystemExit(run_module("多数据库全功能回归", test_all))
