"""Real multi-database backup regression tests.

Success cases only use reachable data sources whose target database is confirmed by
metadata. A reachable source with a missing configured database is kept as a negative
case to verify HTTP, backup-record, and tool-audit failure propagation.
"""
from __future__ import annotations

import os
import time
from collections import defaultdict

import requests

from tests.config import BASE_URL
from tests.utils import api_delete, api_get, api_post, fail, get_module_name, ok, run_module, skip

WANTED_TYPES = ["MYSQL", "POSTGRESQL", "MARIADB", "SQLSERVER", "SQLITE", "H2", "CLICKHOUSE"]
SYSTEM_DATABASES = {
    "MYSQL": {"information_schema", "performance_schema", "mysql", "sys"},
    "MARIADB": {"information_schema", "performance_schema", "mysql", "sys"},
    "POSTGRESQL": {"template0", "template1"},
    "SQLSERVER": {"master", "model", "msdb", "tempdb"},
}

_backup_ids: list[int] = []
_tool_record_ids: list[int] = []


def _normalized_type(ds: dict) -> str:
    return str(ds.get("dbType", "")).upper()


def _is_stable_candidate(ds: dict) -> bool:
    name = str(ds.get("name", "")).lower()
    return not any(marker in name for marker in ("e2e", "temp"))


def _reachable(ds_id: int) -> bool:
    try:
        response = requests.post(f"{BASE_URL}/api/datasource/{ds_id}/test", timeout=10)
        body = response.json()
        return response.ok and body.get("code") == 200 and body.get("data") is True
    except Exception:
        return False


def _list_databases(ds_id: int) -> list[str]:
    data = api_get("/api/metadata/databases", params={"dataSourceId": ds_id}, timeout=60)
    return [str(item) for item in (data.get("data") or []) if item is not None]


def _match_database(databases: list[str], requested: str | None) -> str | None:
    if not requested:
        return None
    requested_lower = requested.lower()
    return next((name for name in databases if name.lower() == requested_lower), None)


def _fallback_database(db_type: str, databases: list[str]) -> str | None:
    system_names = SYSTEM_DATABASES.get(db_type, set())
    return next((name for name in databases if name.lower() not in system_names), None)


def _discover_datasources() -> tuple[dict[str, tuple[dict, str]], list[tuple[dict, str]]]:
    """Return valid success targets and reachable sources with invalid configured targets."""
    envelope = api_get("/api/datasource/list")
    candidates: dict[str, list[dict]] = defaultdict(list)
    for ds in envelope.get("data", []):
        db_type = _normalized_type(ds)
        if db_type in WANTED_TYPES and _is_stable_candidate(ds):
            candidates[db_type].append(ds)

    selected: dict[str, tuple[dict, str]] = {}
    invalid_targets: list[tuple[dict, str]] = []

    for db_type in WANTED_TYPES:
        fallbacks: list[tuple[dict, str]] = []
        for ds in candidates.get(db_type, []):
            if not _reachable(int(ds["id"])):
                continue
            try:
                databases = _list_databases(int(ds["id"]))
            except Exception:
                # A success target must never be selected if existence cannot be confirmed.
                continue

            configured = "main" if db_type == "SQLITE" else str(ds.get("databaseName") or "").strip()
            exact = _match_database(databases, configured)
            if exact:
                selected[db_type] = (ds, exact)
                break

            if configured:
                invalid_targets.append((ds, configured))

            fallback = _fallback_database(db_type, databases)
            if fallback:
                fallbacks.append((ds, fallback))

        # Prefer correctly configured sources; use a metadata-confirmed fallback only if needed.
        if db_type not in selected and fallbacks:
            selected[db_type] = fallbacks[0]

    return selected, invalid_targets


def _record_backup_id(record: dict) -> None:
    backup_id = record.get("id")
    if backup_id:
        _backup_ids.append(int(backup_id))


def _assert_backup_artifact(label: str, record: dict) -> None:
    if record.get("status") != "completed":
        raise AssertionError(f"status={record.get('status')}, errorMsg={record.get('errorMsg')}")

    file_path = record.get("filePath") or ""
    table_count = int(record.get("tableCount") or 0)
    if table_count <= 0:
        ok(label, "completed, tables=0 (target existence confirmed)")
        return

    if not (file_path and os.path.isfile(file_path) and os.path.getsize(file_path) > 0):
        raise AssertionError(f"backup artifact is missing or empty: {file_path!r}")
    with open(file_path, "r", encoding="utf-8", errors="replace") as handle:
        content = handle.read()
    if "CREATE TABLE" not in content.upper():
        raise AssertionError(f"backup artifact has no CREATE TABLE (tables={table_count})")
    ok(label, f"completed, tables={table_count}, size={record.get('fileSize')}")


def _tool_records(data_source_id: int) -> list[dict]:
    envelope = api_get(
        "/api/tool-records",
        params={"toolType": "BACKUP", "dataSourceId": data_source_id, "page": 1, "pageSize": 100},
    )
    return (envelope.get("data") or {}).get("records", [])


def _test_invalid_target_failure(ds: dict, invalid_database: str, module: str) -> None:
    """A missing target database must never become a zero-table completed backup."""
    label = f"backup-failure-propagation-{_normalized_type(ds)}"
    backup_name = f"failure_propagation_{int(time.time() * 1000)}"
    before_tool_ids = {int(item["id"]) for item in _tool_records(int(ds["id"])) if item.get("id")}
    failed_backup_ids: list[int] = []

    try:
        response = requests.post(
            f"{BASE_URL}/api/backup/create",
            params={
                "dataSourceId": ds["id"],
                "databaseName": invalid_database,
                "name": backup_name,
                "backupType": "schema",
                "includeData": "false",
                "includeStructure": "true",
                "compressed": "false",
            },
            timeout=60,
        )
        try:
            body = response.json()
        except Exception as exc:
            raise AssertionError(f"failure response is not JSON: HTTP {response.status_code}") from exc

        assert response.status_code == 500, f"HTTP={response.status_code}, body={body}"
        assert body.get("code") == 500, f"body.code={body.get('code')}"
        assert body.get("success") is False, f"body.success={body.get('success')}"
        assert body.get("message"), "failure response has no message"

        backups = api_get("/api/backup/list", params={"dataSourceId": ds["id"]}).get("data") or []
        matches = [item for item in backups if item.get("name") == backup_name]
        assert matches, "failed BackupRecord was not persisted"
        failed = matches[-1]
        failed_backup_ids.extend(int(item["id"]) for item in matches if item.get("id"))
        assert failed.get("status") == "failed", f"backup.status={failed.get('status')}"
        assert failed.get("errorMsg"), "failed BackupRecord.errorMsg is empty"

        new_tool_records = [
            item for item in _tool_records(int(ds["id"]))
            if item.get("id") and int(item["id"]) not in before_tool_ids
        ]
        audit = next(
            (item for item in new_tool_records
             if item.get("toolType") == "BACKUP" and item.get("databaseName") == invalid_database),
            None,
        )
        assert audit, "BACKUP ToolUsageRecord was not persisted"
        assert audit.get("status") == "failed", f"toolUsage.status={audit.get('status')}"
        assert audit.get("errorMessage"), "ToolUsageRecord.errorMessage is empty"
        _tool_record_ids.append(int(audit["id"]))
        ok(label, "HTTP 500 + failed backup record + failed audit record")
    except Exception as exc:
        fail(label, exc, module)
    finally:
        for backup_id in failed_backup_ids:
            try:
                api_delete(f"/api/backup/{backup_id}")
            except Exception as cleanup_exc:
                fail(f"{label}-cleanup", f"backupId={backup_id}: {cleanup_exc}", module)


def test_all() -> None:
    module = get_module_name()
    _backup_ids.clear()
    _tool_record_ids.clear()
    try:
        selected, invalid_targets = _discover_datasources()
    except Exception as exc:
        fail("multidb-backup-discovery", exc, module)
        return

    if not selected:
        skip("multidb-backup", "no reachable relational source with a confirmed target database")
        return

    try:
        for db_type in WANTED_TYPES:
            target = selected.get(db_type)
            if not target:
                skip(f"multidb-backup-{db_type}", "no reachable source with a confirmed target database")
                continue
            ds, database_name = target
            label = f"multidb-backup-{db_type}"
            try:
                data = api_post(
                    "/api/backup/create",
                    params={
                        "dataSourceId": ds["id"],
                        "databaseName": database_name,
                        "name": f"multidb_regression_{db_type.lower()}_{int(time.time() * 1000)}",
                        "backupType": "schema",
                        "includeData": "false",
                        "includeStructure": "true",
                        "compressed": "false",
                    },
                    timeout=180,
                )
                record = data.get("data") or {}
                _record_backup_id(record)
                _assert_backup_artifact(label, record)
            except Exception as exc:
                fail(label, exc, module)

        # Prefer MySQL because the original empty-success defect was reproduced there.
        invalid = next((item for item in invalid_targets if _normalized_type(item[0]) == "MYSQL"), None)
        if invalid:
            _test_invalid_target_failure(invalid[0], invalid[1], module)
        else:
            skip("backup-failure-propagation", "no stable reachable source with a missing configured database")
    finally:
        for backup_id in list(_backup_ids):
            try:
                api_delete(f"/api/backup/{backup_id}")
            except Exception as cleanup_exc:
                fail("multidb-backup-cleanup", f"backupId={backup_id}: {cleanup_exc}", module)
        for tool_record_id in list(_tool_record_ids):
            try:
                api_delete(f"/api/tool-records/{tool_record_id}")
            except Exception as cleanup_exc:
                fail("multidb-tool-record-cleanup", f"recordId={tool_record_id}: {cleanup_exc}", module)
        _backup_ids.clear()
        _tool_record_ids.clear()


if __name__ == "__main__":
    raise SystemExit(run_module("multi-database backup regression", test_all))
