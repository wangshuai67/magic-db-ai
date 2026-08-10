"""备份文件存储测试 — 验证从内存改为文件存储后的正确性"""
import os
import requests
from tests import config as cfg
from tests.utils import api_get, api_post, api_delete, assert_data, ok, fail, skip, run_module, get_module_name

_backup_id = None
_backup_id2 = None


def _assert_backup_record(record, *, database_name, compressed):
    assert isinstance(record, dict), f"备份记录应为 dict: {type(record).__name__}"
    assert isinstance(record.get("id"), int) and record["id"] > 0, f"id={record.get('id')!r}"
    assert record.get("dataSourceId") == cfg.MYSQL_DS_ID, f"dataSourceId={record.get('dataSourceId')}"
    assert record.get("databaseName") == database_name, f"databaseName={record.get('databaseName')!r}"
    assert record.get("status") == "completed", \
        f"status={record.get('status')}, errorMsg={record.get('errorMsg')}"
    assert record.get("compressed") in ({1, True} if compressed else {0, False}), \
        f"compressed={record.get('compressed')!r}"
    file_path = record.get("filePath") or ""
    file_size = record.get("fileSize")
    assert file_path and not file_path.startswith("memory://"), f"filePath={file_path!r}"
    assert isinstance(file_size, int) and file_size > 0, f"fileSize={file_size!r}"
    assert os.path.isfile(file_path), f"备份文件不存在: {file_path}"
    assert os.path.getsize(file_path) == file_size, \
        f"文件大小不一致: record={file_size}, disk={os.path.getsize(file_path)}"
    return file_path


def test_all():
    global _backup_id, _backup_id2
    _backup_id = None
    _backup_id2 = None
    mod = get_module_name()

    if not cfg.check_mysql_available():
        for name in ["备份列表", "创建备份-filePath格式", "创建备份-文件存在且大小一致", "创建备份",
                     "下载备份-ContentType", "下载备份-ContentDisposition", "下载备份", "下载备份-GZIP有效",
                     "创建第二个备份", "两个备份-路径不同", "列表验证-两个备份均在",
                     "删除备份-DB记录已删除", "删除备份-物理文件已删除", "下载已删除备份-正确拒绝",
                     "清理第一个备份"]:
            skip(name, "MySQL 服务器不可达")
        return

    # 动态选择一个真实存在的用户库（硬编码库可能已被清理）
    sys_dbs = {"information_schema", "performance_schema", "sys", "mysql"}
    try:
        dbs = assert_data(api_get("/api/metadata/databases", {"dataSourceId": cfg.MYSQL_DS_ID}), "备份数据库列表")
        assert isinstance(dbs, list), f"databases 应为 list: {type(dbs).__name__}"
        backup_db = next((db for db in dbs if isinstance(db, str) and db.lower() not in sys_dbs), None)
    except Exception as exc:
        fail("备份数据库发现", exc, mod)
        for name in ["备份列表", "创建备份", "下载备份", "创建第二个备份", "列表验证-两个备份均在",
                     "删除备份-DB记录已删除", "删除备份-物理文件已删除", "下载已删除备份-正确拒绝",
                     "清理第一个备份"]:
            skip(name, "备份数据库发现失败")
        return
    if not backup_db:
        for name in ["备份列表", "创建备份", "下载备份", "创建第二个备份", "列表验证-两个备份均在",
                     "删除备份-DB记录已删除", "删除备份-物理文件已删除", "下载已删除备份-正确拒绝",
                     "清理第一个备份"]:
            skip(name, "无可用用户库")
        return

    # ===== 1. 备份列表 =====
    try:
        backups = assert_data(api_get("/api/backup/list"), "备份列表")
        assert isinstance(backups, list), f"backups 应为 list: {type(backups).__name__}"
        assert all(isinstance(item, dict) and isinstance(item.get("id"), int) for item in backups), \
            "备份列表包含无效记录"
        ok("备份列表", f"{len(backups)} 条记录，ID结构有效")
    except Exception as exc:
        fail("备份列表", exc, mod)

    # ===== 2. 创建备份（DDL+数据+压缩） =====
    file_path = ""
    try:
        result = assert_data(api_post(
            "/api/backup/create",
            params={
                "dataSourceId": cfg.MYSQL_DS_ID,
                "databaseName": backup_db,
                "name": "file_store_test_backup",
                "includeData": "true",
                "includeStructure": "true",
                "compressed": "true",
            },
        ), "创建压缩备份")
        _backup_id = result.get("id") if isinstance(result, dict) else None
        file_path = _assert_backup_record(result, database_name=backup_db, compressed=True)
        ok("创建备份-filePath格式", file_path)
        ok("创建备份-文件存在且大小一致", f"{result['fileSize']} bytes")
        ok("创建备份", f"id={_backup_id}, status=completed")
    except Exception as exc:
        fail("创建备份", exc, mod)

    # ===== 3. 下载备份（验证响应头、长度与 GZIP 内容） =====
    if _backup_id:
        try:
            response = requests.get(f"{cfg.BASE_URL}/api/backup/download/{_backup_id}", timeout=60)
            response.raise_for_status()
            content_type = response.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
            disposition = response.headers.get("Content-Disposition", "")
            content_length = response.headers.get("Content-Length")
            assert content_type == "application/octet-stream", f"Content-Type={content_type!r}"
            assert "attachment" in disposition.lower(), f"Content-Disposition={disposition!r}"
            assert len(response.content) > 0, "下载响应为空"
            assert content_length is not None and int(content_length) == len(response.content), \
                f"Content-Length={content_length}, body={len(response.content)}"
            assert file_path and len(response.content) == os.path.getsize(file_path), \
                "下载大小与物理文件不一致"
            assert response.content[:2] == b"\x1f\x8b", "压缩头不是 0x1F8B"
            ok("下载备份-ContentType", content_type)
            ok("下载备份-ContentDisposition", disposition)
            ok("下载备份", f"{len(response.content)} bytes，与文件一致")
            ok("下载备份-GZIP有效", "压缩头 0x1F8B 正确")
        except Exception as exc:
            fail("下载备份", exc, mod)

    # ===== 4. 创建第二个备份（DDL only，不压缩） =====
    file_path2 = ""
    try:
        result = assert_data(api_post(
            "/api/backup/create",
            params={
                "dataSourceId": cfg.MYSQL_DS_ID,
                "databaseName": backup_db,
                "name": "file_store_test_backup_ddl",
                "includeData": "false",
                "includeStructure": "true",
                "compressed": "false",
            },
        ), "创建DDL备份")
        _backup_id2 = result.get("id") if isinstance(result, dict) else None
        file_path2 = _assert_backup_record(result, database_name=backup_db, compressed=False)
        assert _backup_id2 != _backup_id, f"两个备份 ID 相同: {_backup_id}"
        assert file_path2 != file_path, f"两个备份文件路径相同: {file_path2}"
        ok("创建第二个备份", f"id={_backup_id2}, path={file_path2}")
        ok("两个备份-路径不同", f"{file_path} != {file_path2}")
    except Exception as exc:
        fail("创建第二个备份", exc, mod)

    # ===== 5. 验证两个备份记录均存在且字段未串写 =====
    try:
        backups = assert_data(api_get("/api/backup/list"), "备份列表复查")
        by_id = {item.get("id"): item for item in backups if isinstance(item, dict)}
        assert _backup_id in by_id and _backup_id2 in by_id, f"缺少测试备份: ids={set(by_id)}"
        assert by_id[_backup_id].get("filePath") == file_path, "第一个备份路径被串写"
        assert by_id[_backup_id2].get("filePath") == file_path2, "第二个备份路径被串写"
        ok("列表验证-两个备份均在", f"共 {len(backups)} 条，路径匹配")
    except Exception as exc:
        fail("列表验证-两个备份均在", exc, mod)

    # ===== 6. 删除第二个备份并验证记录与物理文件副作用 =====
    if _backup_id2:
        try:
            api_delete(f"/api/backup/{_backup_id2}")
            remaining = assert_data(api_get("/api/backup/list"), "删除后备份列表")
            ids = {item.get("id") for item in remaining if isinstance(item, dict)}
            assert _backup_id2 not in ids, f"删除后记录仍存在: {_backup_id2}"
            assert file_path2 and not os.path.exists(file_path2), f"删除后物理文件仍存在: {file_path2}"
            ok("删除备份-DB记录已删除", f"id={_backup_id2}")
            ok("删除备份-物理文件已删除", file_path2)
        except Exception as exc:
            fail("删除备份", exc, mod)

    # ===== 7. 下载已删除备份必须以 HTTP + 业务错误共同拒绝 =====
    if _backup_id2:
        try:
            response = requests.get(f"{cfg.BASE_URL}/api/backup/download/{_backup_id2}", timeout=10)
            assert response.status_code >= 400, f"HTTP={response.status_code}，已删除备份不应下载成功"
            assert "application/json" in response.headers.get("Content-Type", "").lower(), \
                f"错误响应 Content-Type={response.headers.get('Content-Type')!r}"
            body = response.json()
            assert isinstance(body, dict) and body.get("code") != 200, f"错误包体={body!r}"
            assert body.get("data") is None, f"错误响应 data 应为空: {body.get('data')!r}"
            assert isinstance(body.get("message"), str) and body["message"], "错误响应 message 为空"
            ok("下载已删除备份-正确拒绝", f"HTTP={response.status_code}, code={body['code']}")
        except Exception as exc:
            fail("下载已删除备份-正确拒绝", exc, mod)

    # ===== 8. 清理第一个备份并复核无残留 =====
    if _backup_id:
        try:
            api_delete(f"/api/backup/{_backup_id}")
            remaining = assert_data(api_get("/api/backup/list"), "最终备份列表")
            ids = {item.get("id") for item in remaining if isinstance(item, dict)}
            assert _backup_id not in ids, f"清理后记录仍存在: {_backup_id}"
            assert file_path and not os.path.exists(file_path), f"清理后物理文件仍存在: {file_path}"
            ok("清理第一个备份", f"id={_backup_id}，记录和文件均删除")
        except Exception as exc:
            fail("清理第一个备份", exc, mod)


if __name__ == "__main__":
    raise SystemExit(run_module("备份文件存储", test_all))
