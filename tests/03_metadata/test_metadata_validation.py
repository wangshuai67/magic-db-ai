"""元数据接口响应结构验证"""
from tests.config import *
from tests.config import check_mysql_available
from tests.utils import api_get, ok, fail, skip, run_module, get_module_name


def _find_user_db(ds_id):
    data = api_get("/api/metadata/databases", {"dataSourceId": ds_id})
    sys_dbs = {"information_schema", "performance_schema", "sys", "mysql",
               "INFORMATION_SCHEMA", "default", "system"}
    for db in data["data"]:
        if db not in sys_dbs:
            return db
    return None


def _find_table(ds_id, db_name):
    data = api_get("/api/metadata/tables", {"dataSourceId": ds_id, "databaseName": db_name})
    tables = data["data"]
    return tables[0] if tables else None


def test_all():
    mod = get_module_name()

    # 1. 数据库列表响应验证
    if not check_mysql_available():
        skip("数据库列表结构", "MySQL 服务器不可达")
        skip("表详情结构验证", "MySQL 服务器不可达")
        skip("SchemaHint 结构验证", "MySQL 服务器不可达")
        skip("DDL导出结构验证", "MySQL 服务器不可达")
        skip("元数据策略结构", "MySQL 服务器不可达")
        for label in ["视图", "函数", "存储过程", "触发器"]:
            skip(f"{label}响应类型", "MySQL 服务器不可达")
        return

    try:
        data = api_get("/api/metadata/databases", {"dataSourceId": MYSQL_DS_ID})
        dbs = data["data"]
        assert isinstance(dbs, list), "数据库列表应为数组"
        assert len(dbs) > 0, "数据库列表为空"
        ok("数据库列表结构", f"{len(dbs)} 个数据库")
    except Exception as e:
        fail("数据库列表结构", e, mod)

    # 2. 表详情响应结构验证
    mysql_db = _find_user_db(MYSQL_DS_ID)
    if mysql_db:
        table = _find_table(MYSQL_DS_ID, mysql_db)
        if table:
            try:
                detail = api_get("/api/metadata/table-detail", {
                    "dataSourceId": MYSQL_DS_ID,
                    "databaseName": mysql_db,
                    "tableName": table,
                })
                d = detail["data"]
                assert "columns" in d, "表详情缺少 columns"
                cols = d["columns"]
                if len(cols) > 0:
                    col = cols[0]
                    required = ["columnName", "dataType"]
                    missing = [f for f in required if f not in col]
                    assert not missing, f"列信息缺少字段: {missing}"
                ok("表详情结构验证", f"{table}: {len(cols)} 列, keys={list(d.keys())}")
            except Exception as e:
                fail("表详情结构验证", e, mod)
        else:
            ok("表详情结构验证", "跳过（无表）")
    else:
        ok("表详情结构验证", "跳过（无用户库）")

    # 3. Schema Hint 响应结构验证
    try:
        data = api_get("/api/metadata/schema-hint", {
            "dataSourceId": MYSQL_DS_ID,
            "databaseName": mysql_db or "mysql",
        })
        hint = data["data"]
        assert isinstance(hint, dict), f"schema-hint 应为 dict, 实际 {type(hint)}"
        assert "tables" in hint, "schema-hint 缺少 tables"
        assert "columns" in hint, "schema-hint 缺少 columns"
        tables = hint["tables"]
        columns = hint["columns"]
        assert isinstance(tables, list), f"tables 应为 list, 实际 {type(tables)}"
        assert isinstance(columns, dict), f"columns 应为 dict, 实际 {type(columns)}"
        ok("SchemaHint 结构验证", f"{len(tables)} 个表, {len(columns)} 个表有列信息")
    except Exception as e:
        fail("SchemaHint 结构验证", e, mod)

    # 4. DDL 导出响应验证
    if mysql_db:
        table = _find_table(MYSQL_DS_ID, mysql_db)
        if table:
            try:
                data = api_get("/api/metadata/ddl/table", {
                    "dataSourceId": MYSQL_DS_ID,
                    "databaseName": mysql_db,
                    "tableName": table,
                })
                ddl = data["data"]
                ddl_str = str(ddl)
                assert len(ddl_str) > 0, "DDL 为空"
                assert "CREATE" in ddl_str.upper(), f"DDL 不包含 CREATE: {ddl_str[:50]}"
                ok("DDL导出结构验证", f"包含 CREATE, {len(ddl_str)} 字符")
            except Exception as e:
                fail("DDL导出结构验证", e, mod)

    # 5. 元数据策略响应验证
    try:
        data = api_get("/api/metadata/strategy", {"dataSourceId": MYSQL_DS_ID})
        result = data["data"]
        assert isinstance(result, str), f"策略应为 str (enum), 实际 {type(result)}"
        valid_strategies = ["CATALOG_ONLY", "SCHEMA_CATALOG", "FULL"]
        assert result in valid_strategies, f"未知策略: {result}"
        ok("元数据策略结构", f"strategy={result}")
    except Exception as e:
        fail("元数据策略结构", e, mod)

    # 6. 视图/函数/存储过程/触发器 响应类型验证
    if mysql_db:
        sub_resources = [
            ("视图", "views"),
            ("函数", "functions"),
            ("存储过程", "procedures"),
            ("触发器", "triggers"),
        ]
        for label, endpoint in sub_resources:
            try:
                data = api_get(f"/api/metadata/{endpoint}", {
                    "dataSourceId": MYSQL_DS_ID,
                    "databaseName": mysql_db,
                })
                result = data["data"]
                assert isinstance(result, list), f"{label}列表应为数组, 实际 {type(result)}"
                ok(f"{label}响应类型", f"{len(result)} 个")
            except Exception as e:
                fail(f"{label}响应类型", e, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("元数据 - 响应结构验证", test_all))
