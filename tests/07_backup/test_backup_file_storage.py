"""
备份文件存储验证 — 使用 stdlib urllib，无需安装 requests
验证：内存 → 文件存储改造的正确性
"""
import urllib.request
import urllib.error
import json
import sys
import os

BASE_URL = "http://localhost:18080"
MYSQL_DS_ID = 2
DB_NAME = "bingdian_sql_demo1"

passed = 0
failed = 0


def api_get(path):
    req = urllib.request.Request(f"{BASE_URL}{path}", headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode())


def api_post(path, params=None):
    from urllib.parse import urlencode
    url = f"{BASE_URL}{path}"
    if params:
        url += "?" + urlencode(params)
    data = json.dumps({}).encode()
    req = urllib.request.Request(url, data=data,
                                 headers={"Content-Type": "application/json", "Accept": "application/json"},
                                 method="POST")
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read().decode())


def api_delete(path):
    req = urllib.request.Request(f"{BASE_URL}{path}", method="DELETE",
                                 headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode())


def ok(name, detail=""):
    global passed
    passed += 1
    print(f"  [PASS] {name}" + (f" -- {detail}" if detail else ""))


def fail(name, reason=""):
    global failed
    failed += 1
    print(f"  [FAIL] {name} -- {reason}")


# ============================================================
print()
print("=" * 60)
print(" Backup File Storage Test")
print("=" * 60)

backup_id = None
backup_id2 = None

# ---- 0. 检查 MySQL 是否可达 ----
try:
    data = api_get("/api/backup/list")
    ok("Server reachable", "OK")
except Exception as e:
    fail("Server reachable", str(e))
    sys.exit(1)

# ---- 1. 备份列表 ----
try:
    data = api_get("/api/backup/list")
    backups = data.get("data", [])
    cnt = len(backups) if isinstance(backups, list) else 0
    ok("GET /api/backup/list", f"{cnt} records")
except Exception as e:
    fail("GET /api/backup/list", str(e))

# ---- 2. 创建备份（DDL only，不压缩，先确保基础流程通） ----
try:
    data = api_post("/api/backup/create", {
        "dataSourceId": str(MYSQL_DS_ID),
        "databaseName": DB_NAME,
        "name": "file_store_ddl_test",
        "includeData": "false",
        "includeStructure": "true",
        "compressed": "false",
    })
    rec = data.get("data", {})
    backup_id = rec.get("id")
    file_path = rec.get("filePath", "")
    file_size = rec.get("fileSize", 0)
    status = rec.get("status", "")

    ok(f"POST /api/backup/create (DDL)", f"id={backup_id}, status={status}")

    if status == "completed":
        # 文件存储核心验证
        if file_path and not file_path.startswith("memory://"):
            ok("  filePath is disk path", file_path)
        elif file_path and file_path.startswith("memory://"):
            fail("  filePath still in-memory", file_path)
        else:
            fail("  filePath is empty/null", "")

        if file_path and os.path.exists(file_path):
            actual = os.path.getsize(file_path)
            if actual == file_size:
                ok("  file exists & size matches", f"{actual} bytes")
            else:
                fail("  file size mismatch", f"DB={file_size}, disk={actual}")
        elif file_path:
            fail("  file not found on disk", file_path)
    else:
        fail("  backup status", f"expected completed, got {status}: {rec.get('errorMsg')}")

except Exception as e:
    fail("POST /api/backup/create (DDL)", str(e))

# ---- 3. 创建第二个备份（数据+结构+压缩） ----
try:
    data = api_post("/api/backup/create", {
        "dataSourceId": str(MYSQL_DS_ID),
        "databaseName": DB_NAME,
        "name": "file_store_full_test",
        "includeData": "true",
        "includeStructure": "true",
        "compressed": "true",
    })
    rec = data.get("data", {})
    backup_id2 = rec.get("id")
    file_path2 = rec.get("filePath", "")
    file_size2 = rec.get("fileSize", 0)
    status2 = rec.get("status", "")

    ok(f"POST /api/backup/create (full+compress)", f"id={backup_id2}, status={status2}")

    if status2 == "completed":
        if file_path2 and not file_path2.startswith("memory://"):
            ok("  filePath is disk path", file_path2)
        elif file_path2 and file_path2.startswith("memory://"):
            fail("  filePath still in-memory", file_path2)

        if file_path2 and os.path.exists(file_path2):
            actual = os.path.getsize(file_path2)
            if actual == file_size2:
                ok("  file exists & size matches", f"{actual} bytes")
            else:
                fail("  file size mismatch", f"DB={file_size2}, disk={actual}")

            # 验证 GZIP 压缩
            with open(file_path2, "rb") as f:
                header = f.read(2)
            if header == b'\x1f\x8b':
                ok("  GZIP magic header", "0x1F8B correct")
            else:
                fail("  GZIP magic header", f"got {header.hex()}")
        elif file_path2:
            fail("  file not found on disk", file_path2)
    else:
        fail("  backup2 status", f"expected completed, got {status2}: {rec.get('errorMsg')}")

    # 验证两个备份 ID 不同
    if backup_id and backup_id2 and backup_id != backup_id2:
        ok("  two backups have different IDs", f"{backup_id} vs {backup_id2}")
    else:
        fail("  two backups have different IDs", "same or missing")

except Exception as e:
    fail("POST /api/backup/create (full+compress)", str(e))

# ---- 4. 下载备份 ----
if backup_id:
    try:
        req = urllib.request.Request(
            f"{BASE_URL}/api/backup/download/{backup_id}",
            headers={"Accept": "application/octet-stream"},
        )
        with urllib.request.urlopen(req, timeout=60) as r:
            content = r.read()
            ct = r.headers.get("Content-Type", "")
            cd = r.headers.get("Content-Disposition", "")

        if len(content) > 0:
            ok(f"GET /api/backup/download/{backup_id}", f"{len(content)} bytes")
            if ct:
                ok("  Content-Type", ct)
            if cd:
                ok("  Content-Disposition", cd)
        else:
            fail(f"GET /api/backup/download/{backup_id}", "empty response body")
    except urllib.error.HTTPError as e:
        fail(f"GET /api/backup/download/{backup_id}", f"HTTP {e.code}")
    except Exception as e:
        fail(f"GET /api/backup/download/{backup_id}", str(e))

# ---- 5. 列表验证两个记录都在 ----
if backup_id and backup_id2:
    try:
        data = api_get("/api/backup/list")
        ids = {b["id"] for b in data.get("data", [])}
        if backup_id in ids and backup_id2 in ids:
            ok("Both backups in list", f"{len(data['data'])} total")
        else:
            fail("Both backups in list", f"missing: {ids}")
    except Exception as e:
        fail("Both backups in list", str(e))

# ---- 6. 删除备份 + 验证物理文件删除 ----
deleted_file_path = None
delete_target = backup_id2 or backup_id
if delete_target:
    try:
        for b in api_get("/api/backup/list").get("data", []):
            if b["id"] == delete_target:
                deleted_file_path = b.get("filePath", "")
                break
    except Exception as e:
        fail(f"Lookup backup before DELETE id={delete_target}", str(e))

    try:
        api_delete(f"/api/backup/{delete_target}")
        # 验证 DB 记录删除
        ids = {b["id"] for b in api_get("/api/backup/list").get("data", [])}
        if delete_target not in ids:
            ok(f"DELETE /api/backup/{delete_target} (DB record)", "deleted")
        else:
            fail(f"DELETE /api/backup/{delete_target} (DB record)", "still in list")

        # 验证物理文件删除
        if deleted_file_path and not os.path.exists(deleted_file_path):
            ok("  physical file deleted", deleted_file_path)
        elif deleted_file_path:
            fail("  physical file NOT deleted", deleted_file_path)
        else:
            ok("  (no filePath to check)", "")
    except Exception as e:
        fail(f"DELETE /api/backup/{delete_target}", str(e))

# ---- 7. 下载已删除备份应拒绝 ----
if delete_target:
    try:
        req = urllib.request.Request(
            f"{BASE_URL}/api/backup/download/{delete_target}",
            headers={"Accept": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=10) as r:
            resp = json.loads(r.read().decode())
            if resp.get("code") != 200:
                ok(f"GET download deleted id={delete_target}", f"rejected code={resp.get('code')}")
            else:
                fail(f"GET download deleted id={delete_target}", "should reject, returned 200")
    except urllib.error.HTTPError as e:
        ok(f"GET download deleted id={delete_target}", f"HTTP {e.code} (rejected)")
    except Exception as e:
        fail(f"GET download deleted id={delete_target}", str(e))

# ---- 8. 清理 ----
if backup_id and backup_id != delete_target:
    try:
        api_delete(f"/api/backup/{backup_id}")
        ok("Cleanup", f"id={backup_id}")
    except Exception as e:
        fail("Cleanup", str(e))

# ---- 验证 backupDir 配置 ----
# via health check or direct observation
try:
    backup_dir = os.path.join(os.getcwd(), "backups")
    if os.path.isdir(backup_dir):
        files = os.listdir(backup_dir)
        ok(f"Backup directory exists", f"backups/ ({len(files)} files)")
    else:
        ok("Backup directory", "(not created yet, no successful backups)")
except Exception as e:
    fail("Backup directory", str(e))

# ---- 总结 ----
print()
total = passed + failed
color = "\033[92m" if failed == 0 else "\033[91m"
print(f"  {color}Total: {total}  Passed: {passed}  Failed: {failed}\033[0m")
print()

sys.exit(0 if failed == 0 else 1)
