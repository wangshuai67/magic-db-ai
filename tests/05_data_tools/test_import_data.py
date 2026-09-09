"""数据导入（CSV/JSON）— 真实链路：解析文件 -> 生成 INSERT -> 执行 -> 核对行数与内容

前端 ImportWizard 在本地解析文件生成 INSERT SQL，经 POST /api/sql/execute 执行。
本模块复刻该链路并核对导入结果，而非只读本地文件。
"""
import csv
import json
import os
import uuid

from tests import config as cfg
from tests.config import *
from tests.config import check_mysql_available, get_mysql_ds_id
from tests.utils import api_get, api_post, ok, fail, skip, run_module, get_module_name

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "data")
RUN_ID = uuid.uuid4().hex[:10]
IMPORT_DB = cfg.MYSQL_DB
DS_ID = None


def _set_guard(enabled, safety=None):
    """设置 SQL 安全守卫并核验；首次调用返回完整原状态。"""
    from tests.utils import api_put
    original = safety or (api_get("/api/settings/sql-safety").get("data") or {})
    assert isinstance(original.get("guardEnabled"), bool), f"SQL 安全设置结构异常: {original!r}"
    api_put("/api/settings/sql-safety", {
        "guardEnabled": enabled,
        "readOnlyDefault": bool(original.get("readOnlyDefault", False)),
    })
    current = api_get("/api/settings/sql-safety").get("data") or {}
    assert current.get("guardEnabled") is enabled, f"SQL 安全守卫设置失败: {current!r}"
    return original


def _sql(sql):
    resp = api_post("/api/sql/execute", {
        "dataSourceId": DS_ID, "databaseName": IMPORT_DB, "sql": sql,
    })
    payload = resp.get("data") or {}
    if not isinstance(payload, dict) or payload.get("success") is not True:
        raise AssertionError(f"SQL 执行失败: {sql[:60]} -> {payload.get('message')}")
    return payload


def _quote(v):
    if v is None or v == "":
        return "NULL"
    try:
        float(v)
        return str(v)
    except (TypeError, ValueError):
        return "'" + str(v).replace("'", "''") + "'"


def _import_rows(table, columns, rows):
    """模拟前端 ImportWizard：批量生成 INSERT 并执行"""
    cols = ", ".join(f"`{c}`" for c in columns)
    values = ", ".join("(" + ", ".join(_quote(v) for v in row) + ")" for row in rows)
    _sql(f"INSERT INTO `{table}` ({cols}) VALUES {values}")


def _count(table):
    return _sql(f"SELECT COUNT(*) AS c FROM `{table}`").get("data")[0].get("c")


def _cleanup_table(table):
    _sql(f"DROP TABLE IF EXISTS `{table}`")
    rows = _sql(f"SHOW TABLES LIKE '{table}'").get("data") or []
    assert not rows, f"清理后表仍在 catalog: {IMPORT_DB}.{table}"


def test_all():
    global DS_ID
    mod = get_module_name()

    csv_path = os.path.join(DATA_DIR, "import_sample.csv")
    json_path = os.path.join(DATA_DIR, "import_sample.json")

    if not check_mysql_available():
        skip("CSV 导入", "MySQL 服务器不可达")
        skip("JSON 导入", "MySQL 服务器不可达")
        return
    if not IMPORT_DB:
        fail("数据导入环境准备", "MAGIC_TEST_MYSQL_DATABASE 未配置", mod)
        return

    DS_ID = get_mysql_ds_id()
    original_safety = None
    created_tables = []
    try:
        original_safety = _set_guard(False)

        # CSV 导入：建表 -> 解析 -> 插入 -> 核对行数与首行内容
        csv_table = f"mdb_e2e_{RUN_ID}_import_csv"
        if not os.path.exists(csv_path):
            skip("CSV 导入", f"缺少测试文件 {os.path.basename(csv_path)}")
        else:
            try:
                with open(csv_path, "r", encoding="utf-8") as f:
                    reader = list(csv.reader(f))
                header, data_rows = reader[0], reader[1:]
                assert header and data_rows, "CSV 内容为空"
                _sql(f"CREATE TABLE `{csv_table}` (id INT PRIMARY KEY, name VARCHAR(50), "
                     f"email VARCHAR(100), age INT, city VARCHAR(50))")
                created_tables.append(csv_table)
                _import_rows(csv_table, header, data_rows)
                cnt = _count(csv_table)
                assert cnt == len(data_rows), f"导入 {cnt} 行, 期望 {len(data_rows)}"
                first = _sql(f"SELECT name FROM `{csv_table}` WHERE id = {_quote(data_rows[0][0])}").get("data")
                assert first and first[0].get("name") == data_rows[0][1], \
                    f"首行内容不符: {first} vs {data_rows[0]}"
                ok("CSV 导入", f"{cnt} 行已核对")
            except Exception as e:
                fail("CSV 导入", e, mod)

        # JSON 导入：建表 -> 解析 -> 插入 -> 核对行数与首行内容
        json_table = f"mdb_e2e_{RUN_ID}_import_json"
        if not os.path.exists(json_path):
            skip("JSON 导入", f"缺少测试文件 {os.path.basename(json_path)}")
        else:
            try:
                with open(json_path, "r", encoding="utf-8") as f:
                    records = json.load(f)
                assert isinstance(records, list) and records, "JSON 内容为空"
                columns = list(records[0].keys())
                _sql(f"CREATE TABLE `{json_table}` (id INT PRIMARY KEY, name VARCHAR(50), "
                     f"email VARCHAR(100), age INT, city VARCHAR(50))")
                created_tables.append(json_table)
                _import_rows(json_table, columns, [[r.get(c) for c in columns] for r in records])
                cnt = _count(json_table)
                assert cnt == len(records), f"导入 {cnt} 行, 期望 {len(records)}"
                first = _sql(f"SELECT name FROM `{json_table}` WHERE id = {_quote(records[0]['id'])}").get("data")
                assert first and first[0].get("name") == records[0]["name"], \
                    f"首行内容不符: {first} vs {records[0]}"
                ok("JSON 导入", f"{cnt} 行已核对")
            except Exception as e:
                fail("JSON 导入", e, mod)
    finally:
        cleanup_errors = []
        while created_tables:
            table = created_tables.pop()
            try:
                _cleanup_table(table)
            except Exception as cleanup_exc:
                cleanup_errors.append(f"{table}: {cleanup_exc}")
        if original_safety is not None:
            try:
                _set_guard(original_safety["guardEnabled"], original_safety)
            except Exception as restore_exc:
                cleanup_errors.append(f"SQL 安全守卫恢复失败: {restore_exc}")
        if cleanup_errors:
            fail("数据导入清理", "; ".join(cleanup_errors), mod)


if __name__ == "__main__":
    raise SystemExit(run_module("数据工具 - 数据导入", test_all))
