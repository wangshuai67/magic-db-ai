"""数据工具执行流程测试（同步执行、数据对比脚本、数据迁移执行）— 全流程真实验证

对比/同步跨数据源场景：源 = 本地 MySQL(testdata)，目标 = 第二台 MySQL(默认 DS id=2 / test_magic_db)，
可通过环境变量 MAGIC_TEST_COMPARE_DS_ID / MAGIC_TEST_COMPARE_DB 覆盖。
"""
import os
import time
from tests.config import *
from tests.config import check_mysql_available, check_datasource_available
from tests.utils import api_get, api_post, api_put, ok, fail, skip, run_module, get_module_name

TARGET_DS_ID = int(os.environ.get("MAGIC_TEST_COMPARE_DS_ID", "2"))
TARGET_DB = os.environ.get("MAGIC_TEST_COMPARE_DB", "test_magic_db")
LOCAL_DB = "testdata"

CMP_TABLE = "_cmp_t"
COPY_TABLE = "_cmp_t_copy"

_cmp_scripts = []         # 用例 3 生成，用例 7 执行
_transfer_task_id = None  # 用例 8 生成，用例 10 轮询


def _sql(ds_id, db, sql):
    """执行 SQL 并校验业务 success 字段（信封 code=200 不代表 SQL 执行成功）"""
    resp = api_post("/api/sql/execute", {
        "dataSourceId": ds_id, "databaseName": db, "sql": sql,
    })
    payload = resp.get("data") or {}
    if isinstance(payload, dict) and payload.get("success") is False:
        raise AssertionError(f"SQL 执行失败: {sql[:60]} -> {payload.get('message')}")
    return payload


def _fetch_rows(ds_id, db, table):
    payload = _sql(ds_id, db, f"SELECT id, v FROM `{table}` ORDER BY id")
    return [(r.get("id"), r.get("v")) for r in (payload.get("data") or [])]


def _disable_guard():
    """临时关闭 SQL 安全守卫（允许 DROP），返回 (safety, original) 供恢复"""
    safety = api_get("/api/settings/sql-safety").get("data", {})
    original = safety.get("guardEnabled", False)
    if original is True:
        api_put("/api/settings/sql-safety", {
            "guardEnabled": False,
            "readOnlyDefault": safety.get("readOnlyDefault", False),
        })
    return safety, original


def _restore_guard(safety, original):
    if original is True:
        api_put("/api/settings/sql-safety", {
            "guardEnabled": True,
            "readOnlyDefault": safety.get("readOnlyDefault", False),
        })


def _setup_env():
    """在源/目标两库各建一张数据有差异的同名表：源 (1,a),(2,b)；目标 (1,a),(3,c)"""
    ddl = f"CREATE TABLE `{CMP_TABLE}` (id INT PRIMARY KEY, v VARCHAR(20))"
    for ds_id, db in ((MYSQL_DS_ID, LOCAL_DB), (TARGET_DS_ID, TARGET_DB)):
        _sql(ds_id, db, f"DROP TABLE IF EXISTS `{CMP_TABLE}`")
        _sql(ds_id, db, ddl)
    _sql(MYSQL_DS_ID, LOCAL_DB, f"INSERT INTO `{CMP_TABLE}` VALUES (1, 'a'), (2, 'b')")
    _sql(TARGET_DS_ID, TARGET_DB, f"INSERT INTO `{CMP_TABLE}` VALUES (1, 'a'), (3, 'c')")


def _teardown_env():
    try:
        safety, original = _disable_guard()
        try:
            for ds_id, db, table in (
                (MYSQL_DS_ID, LOCAL_DB, COPY_TABLE),
                (MYSQL_DS_ID, LOCAL_DB, CMP_TABLE),
                (TARGET_DS_ID, TARGET_DB, CMP_TABLE),
            ):
                try:
                    _sql(ds_id, db, f"DROP TABLE IF EXISTS `{table}`")
                except Exception:
                    pass
        finally:
            _restore_guard(safety, original)
    except Exception:
        pass


def test_all():
    global _cmp_scripts, _transfer_task_id
    mod = get_module_name()

    if not check_mysql_available():
        for name in ["同步-生成脚本验证", "同步-执行脚本", "数据对比-生成脚本", "数据迁移-预览验证",
                     "数据对比-单表验证", "数据对比-批量验证", "数据对比-执行脚本", "数据迁移-执行",
                     "数据对比-进度查询", "数据迁移-进度查询"]:
            skip(name, "MySQL 服务器不可达")
        return

    # 本地源表（同步/迁移用例使用）
    try:
        tables = api_get("/api/metadata/tables", {
            "dataSourceId": MYSQL_DS_ID, "databaseName": LOCAL_DB,
        }).get("data", [])
        first_table = next((t for t in tables if not t.startswith("_cmp")), tables[0] if tables else None)
    except Exception as e:
        fail("获取源库表", e, mod)
        return

    # 对比目标数据源（跨库对比/同步前置）
    target_ok = check_datasource_available(TARGET_DS_ID)

    # 环境准备：真实差异数据（DROP 需临时关闭安全守卫）
    env_ready = False
    guard_ctx = None
    if target_ok:
        try:
            guard_ctx = _disable_guard()
            _setup_env()
            env_ready = True
        except Exception as e:
            fail("环境准备", e, mod)

    try:
        # 1. 同步-生成脚本（跨数据源结构同步脚本，验证返回结构）
        if not target_ok:
            skip("同步-生成脚本验证", f"对比目标数据源 {TARGET_DS_ID} 不可达")
        elif not first_table:
            skip("同步-生成脚本验证", "源库无表")
        else:
            try:
                data = api_post("/api/sync/scripts", {
                    "sourceDataSourceId": MYSQL_DS_ID,
                    "sourceDatabaseName": LOCAL_DB,
                    "targetDataSourceId": TARGET_DS_ID,
                    "targetDatabaseName": TARGET_DB,
                    "tableNames": [first_table],
                })
                result = data["data"]
                assert isinstance(result, (dict, list)), f"脚本返回类型异常: {type(result)}"
                ok("同步-生成脚本验证", f"table={first_table}, type={type(result).__name__}")
            except Exception as e:
                fail("同步-生成脚本验证", e, mod)

        # 2. 同步-执行脚本（真实结构差异：源建 _sync_t -> 生成脚本 -> 执行 -> 目标必须有该表）
        if not target_ok:
            skip("同步-执行脚本", f"对比目标数据源 {TARGET_DS_ID} 不可达")
        else:
            sync_table = "_sync_t"
            try:
                _sql(MYSQL_DS_ID, LOCAL_DB, f"DROP TABLE IF EXISTS `{sync_table}`")
                _sql(TARGET_DS_ID, TARGET_DB, f"DROP TABLE IF EXISTS `{sync_table}`")
                _sql(MYSQL_DS_ID, LOCAL_DB,
                     f"CREATE TABLE `{sync_table}` (id INT PRIMARY KEY, note VARCHAR(20))")
                # DDL 后刷新元数据缓存（等价用户点“刷新”），否则元数据接口读到旧缓存
                api_post("/api/metadata/cache/evict", params={"dataSourceId": MYSQL_DS_ID})
                api_post("/api/metadata/cache/evict", params={"dataSourceId": TARGET_DS_ID})
                data = api_post("/api/sync/scripts", {
                    "sourceDataSourceId": MYSQL_DS_ID,
                    "sourceDatabaseName": LOCAL_DB,
                    "targetDataSourceId": TARGET_DS_ID,
                    "targetDatabaseName": TARGET_DB,
                    "tableNames": [sync_table],
                })
                items = (data["data"] or {}).get("scripts") or []
                scripts = [it["sql"] for it in items if isinstance(it, dict) and it.get("sql")]
                assert scripts, "目标缺少表但结构同步脚本为空"
                assert any("CREATE" in s.upper() for s in scripts), f"脚本不含建表语句: {scripts[:2]}"
                result = api_post("/api/sync/execute", {
                    "targetDataSourceId": TARGET_DS_ID,
                    "targetDatabaseName": TARGET_DB,
                    "scripts": scripts,
                }).get("data") or {}
                assert result.get("failed", 0) == 0, f"脚本执行存在失败: {result}"
                # 地面真值验证：目标库必须能查到该表
                _sql(TARGET_DS_ID, TARGET_DB, f"SELECT COUNT(*) AS c FROM `{sync_table}`")
                ok("同步-执行脚本", f"{len(scripts)} 条脚本执行成功, 目标表已创建")
            except Exception as e:
                fail("同步-执行脚本", e, mod)
            finally:
                try:
                    _sql(MYSQL_DS_ID, LOCAL_DB, f"DROP TABLE IF EXISTS `{sync_table}`")
                    _sql(TARGET_DS_ID, TARGET_DB, f"DROP TABLE IF EXISTS `{sync_table}`")
                except Exception:
                    pass

        # 3. 数据对比-生成脚本（真实差异，必须生成非空 DML 脚本）
        if not env_ready:
            skip("数据对比-生成脚本", "对比目标不可达或环境准备失败")
        else:
            try:
                cmp_data = api_post("/api/data-compare/compare", {
                    "sourceDataSourceId": MYSQL_DS_ID,
                    "sourceDatabaseName": LOCAL_DB,
                    "targetDataSourceId": TARGET_DS_ID,
                    "targetDatabaseName": TARGET_DB,
                    "tableName": CMP_TABLE,
                })["data"]
                data = api_post("/api/data-compare/scripts", {
                    "sourceDataSourceId": MYSQL_DS_ID,
                    "sourceDatabaseName": LOCAL_DB,
                    "targetDataSourceId": TARGET_DS_ID,
                    "targetDatabaseName": TARGET_DB,
                    "tableName": CMP_TABLE,
                    "selectedDiffs": cmp_data.get("diffs") or [],
                })
                items = (data["data"] or {}).get("scripts") or []
                _cmp_scripts = [it["sql"] for it in items if isinstance(it, dict) and it.get("sql")]
                joined = " ".join(_cmp_scripts).upper()
                assert _cmp_scripts, "存在数据差异但生成脚本为空"
                assert any(k in joined for k in ("INSERT", "UPDATE", "DELETE")), \
                    f"脚本不含 DML 语句: {_cmp_scripts[:3]}"
                ok("数据对比-生成脚本", f"{len(_cmp_scripts)} 条脚本")
            except Exception as e:
                fail("数据对比-生成脚本", e, mod)

        # 4. 数据迁移-预览（验证响应结构）
        if not first_table:
            skip("数据迁移-预览验证", "源库无表")
        else:
            try:
                data = api_post("/api/data-transfer/preview", {
                    "sourceDataSourceId": MYSQL_DS_ID,
                    "sourceDatabaseName": LOCAL_DB,
                    "targetDataSourceId": MYSQL_DS_ID,
                    "targetDatabaseName": LOCAL_DB,
                    "tables": [{
                        "sourceTableName": first_table,
                        "targetTableName": first_table + "_prev",
                        "createTargetTable": True,
                    }],
                    "transferStructure": True,
                    "transferData": False,
                })
                result = data["data"]
                assert isinstance(result, (dict, list)), f"迁移预览返回类型异常: {type(result)}"
                ok("数据迁移-预览验证", f"type={type(result).__name__}")
            except Exception as e:
                fail("数据迁移-预览验证", e, mod)

        # 5. 数据对比-单表（真实差异：源多 id=2，目标多 id=3）
        if not env_ready:
            skip("数据对比-单表验证", "对比目标不可达或环境准备失败")
        else:
            try:
                result = api_post("/api/data-compare/compare", {
                    "sourceDataSourceId": MYSQL_DS_ID,
                    "sourceDatabaseName": LOCAL_DB,
                    "targetDataSourceId": TARGET_DS_ID,
                    "targetDatabaseName": TARGET_DB,
                    "tableName": CMP_TABLE,
                })["data"]
                summary = (result or {}).get("summary") or {}
                assert summary.get("addedRows") == 1, f"addedRows 应为 1: {summary}"
                assert summary.get("deletedRows") == 1, f"deletedRows 应为 1: {summary}"
                ok("数据对比-单表验证", f"added=1 deleted=1 unchanged={summary.get('unchangedRows')}")
            except Exception as e:
                fail("数据对比-单表验证", e, mod)

        # 6. 数据对比-批量（结果必须包含该表且摘要正确）
        if not env_ready:
            skip("数据对比-批量验证", "对比目标不可达或环境准备失败")
        else:
            try:
                data = api_post("/api/data-compare/compare-batch", {
                    "sourceDataSourceId": MYSQL_DS_ID,
                    "sourceDatabaseName": LOCAL_DB,
                    "targetDataSourceId": TARGET_DS_ID,
                    "targetDatabaseName": TARGET_DB,
                    "tableNames": [CMP_TABLE],
                })
                results = (data["data"] or {}).get("results") or []
                entry = next((r for r in results if r.get("tableName") == CMP_TABLE), None)
                assert entry, f"批量对比结果缺少 {CMP_TABLE}: {results}"
                summary = ((entry.get("result") or {}).get("summary")) or {}
                assert summary.get("addedRows") == 1 and summary.get("deletedRows") == 1, \
                    f"批量对比摘要异常: {summary}"
                ok("数据对比-批量验证", f"{len(results)} 个表结果")
            except Exception as e:
                fail("数据对比-批量验证", e, mod)

        # 7. 数据对比-执行脚本（执行后目标数据必须收敛为与源一致）
        if not env_ready:
            skip("数据对比-执行脚本", "对比目标不可达或环境准备失败")
        elif not _cmp_scripts:
            skip("数据对比-执行脚本", "前置脚本生成用例已失败，依赖用例不重复计为失败")
        else:
            try:
                data = api_post("/api/data-compare/execute", {
                    "targetDataSourceId": TARGET_DS_ID,
                    "targetDatabaseName": TARGET_DB,
                    "scripts": _cmp_scripts,
                })
                result = data.get("data") or {}
                assert result.get("failed", 0) == 0, f"脚本执行存在失败: {result}"
                src_rows = _fetch_rows(MYSQL_DS_ID, LOCAL_DB, CMP_TABLE)
                tgt_rows = _fetch_rows(TARGET_DS_ID, TARGET_DB, CMP_TABLE)
                assert src_rows == tgt_rows, f"执行后数据未收敛: 源={src_rows} 目标={tgt_rows}"
                ok("数据对比-执行脚本", f"执行后两边 {len(tgt_rows)} 行一致")
            except Exception as e:
                fail("数据对比-执行脚本", e, mod)

        # 8. 数据迁移-执行（同库复制表，验证目标表真实创建）
        src_table = CMP_TABLE if env_ready else first_table
        if not src_table:
            skip("数据迁移-执行", "源库无表")
        else:
            try:
                data = api_post("/api/data-transfer/execute", {
                    "sourceDataSourceId": MYSQL_DS_ID,
                    "sourceDatabaseName": LOCAL_DB,
                    "targetDataSourceId": MYSQL_DS_ID,
                    "targetDatabaseName": LOCAL_DB,
                    "tables": [{
                        "sourceTableName": src_table,
                        "targetTableName": COPY_TABLE,
                        "createTargetTable": True,
                    }],
                    "transferStructure": True,
                    "transferData": False,
                })
                result = data.get("data") or {}
                _transfer_task_id = result.get("taskId") if isinstance(result, dict) else None
                assert _transfer_task_id, f"迁移执行未返回 taskId: {result}"
                # 地面真值验证：目标表真实可查（任务可能异步，轮询等待）
                created = False
                for _ in range(15):
                    try:
                        _sql(MYSQL_DS_ID, LOCAL_DB, f"SELECT COUNT(*) AS c FROM `{COPY_TABLE}`")
                        created = True
                        break
                    except Exception:
                        time.sleep(1)
                assert created, f"迁移执行后目标表 {COPY_TABLE} 未创建"
                # 显式刷新元数据缓存后，对象树接口必须能看到新表
                api_post("/api/metadata/cache/evict", params={"dataSourceId": MYSQL_DS_ID})
                tbls = api_get("/api/metadata/tables", {
                    "dataSourceId": MYSQL_DS_ID, "databaseName": LOCAL_DB,
                }).get("data", [])
                assert COPY_TABLE in tbls, f"缓存刷新后对象树接口仍无 {COPY_TABLE}"
                ok("数据迁移-执行", f"taskId={_transfer_task_id}, 目标表已创建")
            except Exception as e:
                fail("数据迁移-执行", e, mod)

        # 9. 数据对比-进度查询（不存在的任务，禁止返回伪造的成功进度）
        try:
            data = api_get("/api/data-compare/progress/test-task-id")
            payload = data.get("data")
            if isinstance(payload, dict):
                meaningful = [v for v in payload.values() if v not in (None, 0, "", [], {})]
                assert not meaningful, f"不存在的任务返回了进度数据: {payload}"
            else:
                assert payload in (None, [], ""), f"不存在的任务返回了进度数据: {payload}"
            ok("数据对比-进度查询", "不存在任务返回空进度，符合预期")
        except Exception as e:
            if "code=" in str(e):
                ok("数据对比-进度查询", "不存在任务正确返回错误")
            else:
                fail("数据对比-进度查询", e, mod)

        # 10. 数据迁移-进度查询（轮询真实任务直到终态，且不能是失败）
        if not src_table:
            skip("数据迁移-进度查询", "源库无表，前置迁移执行未运行")
        elif not _transfer_task_id:
            skip("数据迁移-进度查询", "前置迁移执行用例已失败，依赖用例不重复计为失败")
        else:
            try:
                terminal = {"completed", "success", "finished", "done"}
                last_payload = None
                reached = None
                for _ in range(30):
                    payload = api_get(f"/api/data-transfer/progress/{_transfer_task_id}").get("data")
                    last_payload = payload
                    status = ""
                    if isinstance(payload, dict):
                        status = str(payload.get("status") or payload.get("state") or "").lower()
                    if status in terminal:
                        reached = status
                        break
                    if status in ("failed", "error"):
                        raise AssertionError(f"迁移任务终态为失败: {payload}")
                    time.sleep(1)
                assert reached, f"任务 30s 内未到达终态, 最后进度: {last_payload}"
                ok("数据迁移-进度查询", f"终态={reached}")
            except Exception as e:
                fail("数据迁移-进度查询", e, mod)
    finally:
        _teardown_env()
        if guard_ctx:
            try:
                _restore_guard(*guard_ctx)
            except Exception:
                pass


if __name__ == "__main__":
    raise SystemExit(run_module("数据工具 - 执行流程验证", test_all))
