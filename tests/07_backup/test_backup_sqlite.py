"""SQLite 备份回归 — 锁定「SQLite 走 INFORMATION_SCHEMA 兜底导致备份失败」的修复

覆盖:
1. 内置 SQLite 示例库(id=1, main)结构+数据备份必须 status=completed
2. 备份文件内容必须含真实 CREATE TABLE 与 INSERT 语句(不是空壳/错误注释)
3. 备份 SQL 可真实恢复:导入全新 sqlite 库后行数与源一致
4. gzip 压缩备份必须 completed 且带 GZIP 魔数
"""
import os
import sqlite3
import tempfile

from tests.config import BASE_URL, check_datasource_available
from tests.utils import api_get, api_post, api_delete, ok, fail, skip, run_module, get_module_name

SQLITE_DS_ID = 1          # 内置「演示：SQLite 示例库」
SQLITE_DB = "main"

_backup_ids = []


def _create_backup(name, compressed):
    data = api_post(
        "/api/backup/create",
        params={
            "dataSourceId": SQLITE_DS_ID,
            "databaseName": SQLITE_DB,
            "name": name,
            "includeData": "true",
            "includeStructure": "true",
            "compressed": "true" if compressed else "false",
        },
        timeout=120,
    )
    rec = data.get("data") or {}
    if rec.get("id"):
        _backup_ids.append(rec["id"])
    return rec


def test_all():
    mod = get_module_name()
    _backup_ids.clear()

    if not check_datasource_available(SQLITE_DS_ID):
        for name in ["SQLite备份-状态completed", "SQLite备份-表数行数", "SQLite备份-文件存在且非空",
                     "SQLite备份-内容含DDL与INSERT", "SQLite备份-可恢复且行数一致",
                     "SQLite压缩备份-状态与GZIP头"]:
            skip(name, "内置 SQLite 示例库(id=1)不可用")
        return

    # ===== 1. 结构+数据备份 =====
    rec = {}
    try:
        rec = _create_backup("sqlite_regression_full", compressed=False)
        if rec.get("status") == "completed":
            ok("SQLite备份-状态completed", f"id={rec.get('id')}")
        else:
            fail("SQLite备份-状态completed",
                 f"status={rec.get('status')}, errorMsg={rec.get('errorMsg')}", mod)
    except Exception as e:
        fail("SQLite备份-状态completed", e, mod)

    # ===== 2. 表数/行数 =====
    try:
        if (rec.get("tableCount") or 0) > 0 and (rec.get("rowCount") or 0) > 0:
            ok("SQLite备份-表数行数", f"tables={rec.get('tableCount')}, rows={rec.get('rowCount')}")
        else:
            fail("SQLite备份-表数行数", f"tableCount={rec.get('tableCount')}, rowCount={rec.get('rowCount')}", mod)
    except Exception as e:
        fail("SQLite备份-表数行数", e, mod)

    # ===== 3. 文件存在且非空 =====
    file_path = rec.get("filePath") or ""
    sql_text = ""
    try:
        if file_path and os.path.isfile(file_path) and os.path.getsize(file_path) > 0:
            ok("SQLite备份-文件存在且非空", f"{os.path.getsize(file_path)} bytes")
            with open(file_path, "r", encoding="utf-8") as f:
                sql_text = f.read()
        else:
            fail("SQLite备份-文件存在且非空", f"path={file_path!r}", mod)
    except Exception as e:
        fail("SQLite备份-文件存在且非空", e, mod)

    # ===== 4. 内容含真实 DDL 与 INSERT =====
    if sql_text:
        if "CREATE TABLE" in sql_text.upper():
            ok("SQLite备份-内容含DDL与INSERT", "含 CREATE TABLE")
        else:
            fail("SQLite备份-内容含DDL与INSERT", "缺少 CREATE TABLE", mod)
        if "INSERT INTO" in sql_text.upper():
            ok("SQLite备份-内容含INSERT", f"{sql_text.upper().count('INSERT INTO')} 条")
        else:
            fail("SQLite备份-内容含DDL与INSERT", "缺少 INSERT INTO", mod)

    # ===== 5. 可恢复:导入全新 sqlite 库校验行数 =====
    if sql_text:
        tmp_db = None
        try:
            fd, tmp_db = tempfile.mkstemp(suffix=".db")
            os.close(fd)
            con = sqlite3.connect(tmp_db)
            con.executescript(sql_text)
            restored = {}
            for (t,) in con.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"):
                restored[t] = con.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0]
            con.close()
            total = sum(restored.values())
            if restored and total == rec.get("rowCount"):
                ok("SQLite备份-可恢复且行数一致", f"{restored}")
            else:
                fail("SQLite备份-可恢复且行数一致",
                     f"restored={restored}, rowCount={rec.get('rowCount')}", mod)
        except Exception as e:
            fail("SQLite备份-可恢复且行数一致", e, mod)
        finally:
            if tmp_db and os.path.exists(tmp_db):
                os.remove(tmp_db)

    # ===== 6. gzip 压缩备份 =====
    rec2 = {}
    try:
        rec2 = _create_backup("sqlite_regression_gzip", compressed=True)
        file_path2 = rec2.get("filePath") or ""
        gzip_ok = False
        if rec2.get("status") == "completed" and file_path2 and os.path.isfile(file_path2):
            with open(file_path2, "rb") as f:
                gzip_ok = f.read(2) == b"\x1f\x8b"
        if gzip_ok:
            ok("SQLite压缩备份-状态与GZIP头", f"id={rec2.get('id')}")
        else:
            fail("SQLite压缩备份-状态与GZIP头",
                 f"status={rec2.get('status')}, errorMsg={rec2.get('errorMsg')}", mod)
    except Exception as e:
        fail("SQLite压缩备份-状态与GZIP头", e, mod)

    # ===== 清理：删除失败必须显式暴露，避免回归环境持续泄漏文件和记录 =====
    for bid in list(_backup_ids):
        try:
            api_delete(f"/api/backup/{bid}")
            remaining = api_get("/api/backup/list").get("data") or []
            assert bid not in {item.get("id") for item in remaining}, f"备份记录仍存在: id={bid}"
        except Exception as exc:
            fail("SQLite备份-清理", f"id={bid}: {exc}", mod)
    _backup_ids.clear()


if __name__ == "__main__":
    raise SystemExit(run_module("SQLite备份回归", test_all))
