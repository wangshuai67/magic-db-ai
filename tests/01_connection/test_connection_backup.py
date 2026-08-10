"""连接加密备份与恢复测试（导出/检查/恢复）。

实际契约见 ConnectionBackupController：
  POST /api/datasource/backup/export   JSON 入参，返回 **裸字节**（octet-stream 的备份信封）
  POST /api/datasource/backup/inspect  **multipart**：file + passphrase
  POST /api/datasource/backup/restore  **multipart**：file + passphrase
本文件早期版本按 `/api/connection-backup/*` + `Result{data:{encryptedData}}` 写的，
那套接口从未存在；导出用例因此报 KeyError 'data'。
"""
import base64
import json
import uuid

from tests.utils import (
    ApiError,
    api_delete,
    api_get,
    api_post,
    api_post_bytes,
    api_post_raw,
    fail,
    get_module_name,
    ok,
    run_module,
    skip,
)

_created_ids = []


def test_all():
    global _created_ids
    _created_ids = []
    mod = get_module_name()

    # 准备测试数据：创建 2 个数据源用于备份
    datasources = []
    for i in range(2):
        suffix = uuid.uuid4().hex[:10]
        datasource_name = f"backup_test_{i}_{suffix}"
        database_name = f"backup_test_{i}_{suffix}"
        h2_url = f"jdbc:h2:mem:{database_name};DB_CLOSE_DELAY=-1"

        payload = {
            "name": datasource_name,
            "dbType": "H2",
            "host": "localhost",
            "port": 0,
            "username": "sa",
            "password": "test_password",
            "databaseName": database_name,
            "url": h2_url,
            "folderPath": "测试分组",
        }

        try:
            data = api_post("/api/datasource", payload)
            result = data["data"]
            ds_id = result.get("id") if isinstance(result, dict) else result
            assert ds_id is not None, f"创建数据源 {i} 返回 id 为空"
            _created_ids.append(ds_id)
            datasources.append({"id": ds_id, "name": datasource_name})
        except Exception as e:
            fail(f"准备测试数据-创建数据源{i}", e, mod)
            # 清理已创建的数据源
            for ds_id in _created_ids:
                try:
                    api_delete(f"/api/datasource/{ds_id}")
                except Exception:
                    pass
            return

    if len(_created_ids) < 2:
        skip("导出加密备份", "前置数据源创建失败，依赖用例不重复计为失败")
        skip("检查备份文件", "前置数据源创建失败，依赖用例不重复计为失败")
        skip("恢复加密备份", "前置数据源创建失败，依赖用例不重复计为失败")
        skip("口令错误拒绝", "前置数据源创建失败，依赖用例不重复计为失败")
        return

    backup_content = None
    passphrase = f"test_passphrase_{uuid.uuid4().hex[:8]}"

    # 1. 导出加密备份
    try:
        # 构造客户端元数据（收藏/分组/标签）
        client_metadata = {
            "favorites": [_created_ids[0]],
            "groups": {str(_created_ids[0]): "测试分组", str(_created_ids[1]): "测试分组"},
            "tags": {str(_created_ids[0]): ["生产", "主库"]},
        }

        payload = {"passphrase": passphrase, "clientMetadata": client_metadata}

        backup_content = api_post_raw("/api/datasource/backup/export", payload)
        assert backup_content, "导出的备份内容为空"

        envelope = json.loads(backup_content.decode("utf-8"))
        assert envelope.get("format") == "magicdb-backup", f"信封 format 异常: {envelope.get('format')}"
        for field in ("version", "kdf", "cipher", "payload"):
            assert field in envelope, f"信封缺少 {field} 字段"
        assert envelope["kdf"].get("salt"), "KDF salt 为空"
        assert envelope["cipher"].get("iv"), "GCM iv 为空"

        # 密文必须是 Base64，且不能明文泄露口令/数据源名
        base64.b64decode(envelope["payload"])
        assert passphrase not in backup_content.decode("utf-8", "ignore"), "备份信封明文包含口令"
        assert datasources[0]["name"] not in backup_content.decode("utf-8", "ignore"), \
            "备份信封明文包含数据源名称，说明未真正加密"

        # 注意：导出是**全量**的，不止本用例新建的 2 个，所以这里不报数据源个数，
        # 个数留给下一步 inspect 解密后核对。
        ok("导出加密备份",
           f"成功导出全量连接，信封 {len(backup_content)} 字节，"
           f"{envelope['kdf']['algorithm']}/{envelope['cipher']['algorithm']}")
    except Exception as e:
        fail("导出加密备份", e, mod)
        # 清理
        for ds_id in _created_ids:
            try:
                api_delete(f"/api/datasource/{ds_id}")
            except Exception:
                pass
        return

    # 2. 检查备份文件（正确口令）
    try:
        data = api_post_bytes(
            "/api/datasource/backup/inspect", backup_content,
            filename="magicdb-backup.json", extra_params={"passphrase": passphrase},
        )
        result = data["data"]

        # inspect 返回的是**计数 + 冲突清单**（ConnectionBackupInspectResponse），
        # 不是数据源明细列表；导出也是全量导出，不止本用例新建的 2 个。
        for field in ("dataSourceCount", "sshProfileCount", "fingerprint", "conflicts"):
            assert field in result, f"检查响应缺少 {field} 字段"

        assert result["dataSourceCount"] >= 2, \
            f"备份至少应含本用例新建的 2 个数据源，实际 {result['dataSourceCount']}"
        assert result["fingerprint"], "fingerprint 为空"

        # 此刻两个数据源仍在库中，所以必须以「重名冲突」的形式被识别出来，
        # 这是唯一能证明它们确实进了备份的可观测信号。
        conflict_names = {c["name"] for c in result["conflicts"]}
        for ds in datasources:
            assert ds["name"] in conflict_names, \
                f"备份中未识别到数据源 {ds['name']}（冲突清单: {sorted(conflict_names)[:5]}…）"

        ok("检查备份文件",
           f"成功检查备份：{result['dataSourceCount']} 个数据源 / "
           f"{result['sshProfileCount']} 个 SSH 配置 / {len(result['conflicts'])} 项重名冲突")
    except Exception as e:
        fail("检查备份文件", e, mod)

    # 3. 检查备份文件（错误口令）
    try:
        wrong_passphrase = "wrong_passphrase_12345"

        api_post_bytes(
            "/api/datasource/backup/inspect", backup_content,
            filename="magicdb-backup.json", extra_params={"passphrase": wrong_passphrase},
        )
        fail("口令错误拒绝-检查", "应拒绝错误口令但成功了", mod)
    except ApiError as e:
        assert e.code in (400, 500), f"异常状态码: {e.code}"
        assert "口令" in str(e.msg or e) or "密码" in str(e.msg or e) or "passphrase" in str(
            e.msg or ""
        ).lower(), f"错误信息应提示口令错误: {e}"
        ok("口令错误拒绝-检查", "正确拒绝错误的备份口令")
    except Exception as e:
        fail("口令错误拒绝-检查", f"返回了非 API 业务异常: {e}", mod)

    # 4. 删除原数据源（模拟数据丢失）
    try:
        for ds_id in _created_ids:
            api_delete(f"/api/datasource/{ds_id}")

        # 验证已删除
        remaining_ids = {item["id"] for item in api_get("/api/datasource/list")["data"]}
        for ds_id in _created_ids:
            assert ds_id not in remaining_ids, f"删除后列表仍包含 id={ds_id}"

        ok("删除原数据源", f"成功删除 {len(_created_ids)} 个数据源，模拟数据丢失")
    except Exception as e:
        fail("删除原数据源", e, mod)

    # 5. 恢复加密备份
    try:
        data = api_post_bytes(
            "/api/datasource/backup/restore", backup_content,
            filename="magicdb-backup.json", extra_params={"passphrase": passphrase},
        )
        result = data["data"]

        # 真实字段名是 dataSourcesCreated/Updated/Skipped（ConnectionBackupRestoreResult），
        # 没有 created/skipped/failed 这套简称。
        for field in ("dataSourcesCreated", "dataSourcesUpdated", "dataSourcesSkipped",
                      "sshProfilesCreated", "messages"):
            assert field in result, f"恢复响应缺少 {field} 字段"

        original_names = {ds["name"] for ds in datasources}

        # 步骤 4 已删掉这 2 个，所以它们必须是「新建」而不是「跳过」
        assert result["dataSourcesCreated"] >= 2, \
            f"预期至少新建 2 项，实际 {result['dataSourcesCreated']}"

        all_datasources = api_get("/api/datasource/list")["data"]
        restored_names = {ds["name"] for ds in all_datasources if ds["name"].startswith("backup_test_")}
        assert original_names <= restored_names, \
            f"恢复后缺少数据源: {original_names - restored_names}"

        # 收集新 ID 用于清理
        _created_ids = [ds["id"] for ds in all_datasources if ds["name"].startswith("backup_test_")]

        ok("恢复加密备份",
           f"新建 {result['dataSourcesCreated']} / 更新 {result['dataSourcesUpdated']} / "
           f"跳过 {result['dataSourcesSkipped']}，本用例 2 个数据源已还原")
    except Exception as e:
        fail("恢复加密备份", e, mod)

    # 6. 重复恢复（测试去重逻辑）
    try:
        data = api_post_bytes(
            "/api/datasource/backup/restore", backup_content,
            filename="magicdb-backup.json", extra_params={"passphrase": passphrase},
        )
        result = data["data"]

        # 上一步刚恢复过，这一轮全部同名 → 必须 0 新建、全部跳过
        assert result["dataSourcesCreated"] == 0, \
            f"重复恢复应新建 0 项，实际 {result['dataSourcesCreated']}"
        assert result["dataSourcesSkipped"] >= 2, \
            f"重复恢复应跳过本用例 2 个数据源，实际跳过 {result['dataSourcesSkipped']}"

        # 跳过原因必须落到 messages 里，否则「跳过」无从核对
        skipped_text = " ".join(result.get("messages") or [])
        for ds in datasources:
            assert ds["name"] in skipped_text, f"messages 未记录 {ds['name']} 的跳过原因"

        ok("重复恢复去重",
           f"正确跳过 {result['dataSourcesSkipped']} 个重名数据源，新建 0 项")
    except Exception as e:
        fail("重复恢复去重", e, mod)

    # 7. 恢复备份（错误口令）
    try:
        wrong_passphrase = "wrong_passphrase_12345"

        api_post_bytes(
            "/api/datasource/backup/restore", backup_content,
            filename="magicdb-backup.json", extra_params={"passphrase": wrong_passphrase},
        )
        fail("口令错误拒绝-恢复", "应拒绝错误口令但成功了", mod)
    except ApiError as e:
        assert e.code in (400, 500), f"异常状态码: {e.code}"
        assert "口令" in str(e.msg or e) or "密码" in str(e.msg or e) or "passphrase" in str(
            e.msg or ""
        ).lower(), f"错误信息应提示口令错误: {e}"
        ok("口令错误拒绝-恢复", "正确拒绝错误的备份口令")
    except Exception as e:
        fail("口令错误拒绝-恢复", f"返回了非 API 业务异常: {e}", mod)

    # 清理：删除恢复的数据源
    if _created_ids:
        for ds_id in _created_ids:
            try:
                api_delete(f"/api/datasource/{ds_id}")
            except Exception:
                pass


if __name__ == "__main__":
    raise SystemExit(run_module("连接管理 - 加密备份", test_all))
