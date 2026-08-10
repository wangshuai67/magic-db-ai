"""跨库数据迁移预览契约。"""
from tests import config as cfg
from tests.utils import api_get, api_post, assert_data, fail, get_module_name, ok, run_module, skip


def _table_names(items):
    names = []
    for item in items:
        name = item if isinstance(item, str) else item.get("tableName") or item.get("name") if isinstance(item, dict) else None
        if name:
            names.append(name)
    return names


def _assert_preview(envelope, source_table, target_table):
    result = assert_data(envelope, "数据迁移预览")
    assert isinstance(result, dict), f"preview data 应为 dict: {type(result).__name__}"
    tables = result.get("tables")
    assert isinstance(tables, list) and len(tables) == 1, f"tables={tables!r}"
    preview = tables[0]
    assert preview.get("sourceTableName") == source_table, f"sourceTableName={preview.get('sourceTableName')}"
    assert preview.get("targetTableName") == target_table, f"targetTableName={preview.get('targetTableName')}"
    assert isinstance(preview.get("existsInTarget"), bool), f"existsInTarget={preview.get('existsInTarget')!r}"
    assert isinstance(preview.get("columnMappings"), list) and preview["columnMappings"], \
        "已确认存在的源表必须返回非空 columnMappings"
    assert isinstance(preview.get("warnings"), list), "warnings 应为 list"
    for mapping in preview["columnMappings"]:
        for field in ("sourceColumn", "targetColumn", "sourceType", "targetType"):
            assert isinstance(mapping.get(field), str) and mapping[field], f"列映射缺少 {field}: {mapping}"
    return preview


def test_all():
    mod = get_module_name()
    if not cfg.check_mysql_available():
        skip("数据迁移-预览", "MySQL 服务器不可达")
        return

    source_database = "bingdian_sql_demo1"
    target_database = "magic_db"
    source_table = "products"
    try:
        databases = assert_data(api_get("/api/metadata/databases", {"dataSourceId": cfg.MYSQL_DS_ID}), "数据库列表")
        if source_database not in databases or target_database not in databases:
            skip("数据迁移-预览", f"测试夹具缺失: 需要数据库 {source_database} 和 {target_database}")
            return
        tables = assert_data(api_get("/api/metadata/tables", {
            "dataSourceId": cfg.MYSQL_DS_ID, "databaseName": source_database,
        }), "源表列表")
        if source_table not in _table_names(tables):
            skip("数据迁移-预览", f"测试夹具缺失: {source_database}.{source_table}")
            return
    except Exception as exc:
        fail("数据迁移-夹具检查", exc, mod)
        skip("数据迁移-预览", "测试夹具检查失败")
        return

    payload = {
        "sourceDataSourceId": cfg.MYSQL_DS_ID,
        "sourceDatabaseName": source_database,
        "targetDataSourceId": cfg.MYSQL_DS_ID,
        "targetDatabaseName": target_database,
        "tables": [{
            "sourceTableName": source_table,
            "targetTableName": source_table,
            "createTargetTable": True,
        }],
        "transferStructure": True,
        "transferData": False,
    }
    try:
        preview = _assert_preview(api_post("/api/data-transfer/preview", payload), source_table, source_table)
        ok("数据迁移-预览", f"columns={len(preview['columnMappings'])}, exists={preview['existsInTarget']}")
    except Exception as exc:
        fail("数据迁移-预览", exc, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("数据工具 - 数据迁移", test_all))
