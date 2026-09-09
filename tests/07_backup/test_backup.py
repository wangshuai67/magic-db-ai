"""备份文件存储测试 — 验证从内存改为文件存储后的正确性"""
import os
import uuid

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
        for name in ["备份列表", "创建备份", "下载备份", "创建第二个备份",
                     "列表验证-两个备份均在", "删除备份", "下载已删除备份", "备份清理"]:
            skip(name, "MySQL 服务器不可达")
        return

    ds_id = cfg.get_mysql_ds_id()
    backup_db = cfg.MYSQL_DB
    try:
        dbs = assert_data(api_get("/api/metadata/databases", {"dataSourceId": ds_id}), "备份数据库列表")
        assert isinstance(dbs, list), f"databases 应为 list: {type(dbs).__name__}"
        assert backup_db and backup_db in dbs, f"显式配置的测试库不存在: {backup_db!r}"
    except Exception as exc:
        fail("备份数据库发现", exc, mod)
        return

    run_id = uuid.uuid4().hex[:10]
    cleanup_stack = []
    created_file_paths = []
    deleted_backup_id = None
    try:
        backups = assert_data(api_get("/api/backup/list"), "备份列表")
        assert isinstance(backups, list), f"backups 应为 list: {type(backups).__name__}"
        assert all(isinstance(item, dict) and isinstance(item.get("id"), int) for item in backups), \
            "备份列表包含无效记录"
        ok("备份列表", f"{len(backups)} 条记录，ID结构有效")

        result = assert_data(api_post(
            "/api/backup/create",
            params={
                "dataSourceId": ds_id,
                "databaseName": backup_db,
                "name": f"mdb_e2e_{run_id}_backup_data",
                "includeData": "true",
                "includeStructure": "true",
                "compressed": "true",
            },
        ), "创建压缩备份")
        _backup_id = result.get("id") if isinstance(result, dict) else None
        file_path = result.get("filePath") if isinstance(result, dict) else ""
        if file_path:
            created_file_paths.append(file_path)
        if _backup_id:
            cleanup_stack.append((_backup_id, file_path))
        file_path = _assert_backup_record(result, database_name=backup_db, compressed=True)
        cleanup_stack[-1] = (_backup_id, file_path)
        ok("创建备份", f"id={_backup_id}, size={result['fileSize']} bytes")

        response = requests.get(f"{cfg.BASE_URL}/api/backup/download/{_backup_id}", timeout=60)
        response.raise_for_status()
        content_type = response.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
        disposition = response.headers.get("Content-Disposition", "")
        content_length = response.headers.get("Content-Length")
        assert content_type == "application/octet-stream", f"Content-Type={content_type!r}"
        assert "attachment" in disposition.lower(), f"Content-Disposition={disposition!r}"
        assert content_length is not None and int(content_length) == len(response.content), \
            f"Content-Length={content_length}, body={len(response.content)}"
        assert len(response.content) == os.path.getsize(file_path), "下载大小与物理文件不一致"
        assert response.content[:2] == b"\x1f\x8b", "压缩头不是 0x1F8B"
        ok("下载备份", f"{len(response.content)} bytes，响应头与 GZIP 内容有效")

        result2 = assert_data(api_post(
            "/api/backup/create",
            params={
                "dataSourceId": ds_id,
                "databaseName": backup_db,
                "name": f"mdb_e2e_{run_id}_backup_ddl",
                "includeData": "false",
                "includeStructure": "true",
                "compressed": "false",
            },
        ), "创建DDL备份")
        _backup_id2 = result2.get("id") if isinstance(result2, dict) else None
        file_path2 = result2.get("filePath") if isinstance(result2, dict) else ""
        if file_path2:
            created_file_paths.append(file_path2)
        if _backup_id2:
            cleanup_stack.append((_backup_id2, file_path2))
        file_path2 = _assert_backup_record(result2, database_name=backup_db, compressed=False)
        cleanup_stack[-1] = (_backup_id2, file_path2)
        assert _backup_id2 != _backup_id, f"两个备份 ID 相同: {_backup_id}"
        assert file_path2 != file_path, f"两个备份文件路径相同: {file_path2}"
        ok("创建第二个备份", f"id={_backup_id2}, 两个路径不同")

        current = assert_data(api_get("/api/backup/list"), "备份列表复查")
        by_id = {item.get("id"): item for item in current if isinstance(item, dict)}
        assert _backup_id in by_id and _backup_id2 in by_id, f"缺少测试备份: ids={set(by_id)}"
        assert by_id[_backup_id].get("filePath") == file_path, "第一个备份路径被串写"
        assert by_id[_backup_id2].get("filePath") == file_path2, "第二个备份路径被串写"
        ok("列表验证-两个备份均在", "记录与文件路径匹配")

        api_delete(f"/api/backup/{_backup_id2}")
        cleanup_stack.pop()
        deleted_backup_id = _backup_id2
        remaining = assert_data(api_get("/api/backup/list"), "删除后备份列表")
        ids = {item.get("id") for item in remaining if isinstance(item, dict)}
        assert _backup_id2 not in ids, f"删除后记录仍存在: {_backup_id2}"
        assert not os.path.exists(file_path2), f"删除后物理文件仍存在: {file_path2}"
        ok("删除备份", f"id={_backup_id2}，记录与文件均删除")

        response = requests.get(f"{cfg.BASE_URL}/api/backup/download/{_backup_id2}", timeout=10)
        assert response.status_code >= 400, f"HTTP={response.status_code}，已删除备份不应下载成功"
        assert "application/json" in response.headers.get("Content-Type", "").lower(), \
            f"错误响应 Content-Type={response.headers.get('Content-Type')!r}"
        body = response.json()
        assert isinstance(body, dict) and body.get("code") != 200, f"错误包体={body!r}"
        assert body.get("data") is None and body.get("message"), f"错误响应结构异常: {body!r}"
        ok("下载已删除备份", f"HTTP={response.status_code}, code={body['code']}")
    except Exception as exc:
        fail("备份主链路", exc, mod)
    finally:
        cleanup_errors = []
        while cleanup_stack:
            backup_id, file_path = cleanup_stack.pop()
            try:
                api_delete(f"/api/backup/{backup_id}")
            except Exception as cleanup_exc:
                cleanup_errors.append(f"backupId={backup_id}: {cleanup_exc}")
        try:
            remaining = assert_data(api_get("/api/backup/list"), "最终备份列表")
            ids = {item.get("id") for item in remaining if isinstance(item, dict)}
            for backup_id in (_backup_id, _backup_id2):
                if backup_id and backup_id != deleted_backup_id:
                    assert backup_id not in ids, f"清理后备份记录仍存在: {backup_id}"
            for file_path in created_file_paths:
                assert not os.path.exists(file_path), f"清理后物理文件仍存在: {file_path}"
        except Exception as verify_exc:
            cleanup_errors.append(str(verify_exc))
        if cleanup_errors:
            fail("备份清理", "; ".join(cleanup_errors), mod)
        else:
            ok("备份清理", "本轮备份记录零残留")


if __name__ == "__main__":
    raise SystemExit(run_module("备份文件存储", test_all))
