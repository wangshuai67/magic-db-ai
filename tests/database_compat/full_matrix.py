"""Per-type deep verification matrix against the MagicDB test backend.

Reuses MagicDbApi / LabError from lab.py (same directory) and exercises, for
every available database type:

1. connect_unsaved / connect_saved
2. metadata: version / databases / schemas / tables / table-detail(+index)
3. DDL+DML round-trip with Chinese text, NULL, date and decimal assertions
4. pagination (result-query/page preferred, dialect LIMIT/OFFSET fallback)
5. transaction rollback/commit (via transactional batch execution)
6. error handling: bad SQL / bad auth / unreachable host
7. cleanup: drop test table, delete created data source

Usage:
    py tests/database_compat/full_matrix.py [--only mysql,oracle] [--base-url http://127.0.0.1:18080]

Results are written to .tmp/full-matrix-2026-08-24.json by default.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

sys.path.insert(0, str(Path(__file__).resolve().parent))

from lab import LabError, MagicDbApi, load_cases_from_config  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUTPUT = REPO_ROOT / ".tmp" / "full-matrix-2026-08-24.json"
WORK_DIR = REPO_ROOT / ".tmp" / "full-matrix-files"

BAD_HOST = "127.0.0.1"  # loopback-only negative connection probe
BAD_PORT = 59999
BAD_PASSWORD = "wrong-password-probe"

# Scenario templates only; executable endpoints and credentials come from the
# strict private inventory loaded by load_inventory_cases().

SYSTEM_DBS = {"information_schema", "mysql", "performance_schema", "sys"}


def _short(text: Any, limit: int = 400) -> str:
    s = str(text)
    return s if len(s) <= limit else s[: limit - 3] + "..."


def _readable_failure_message(exc: LabError, prefix: str) -> str:
    """Return the server-provided failure message, asserting it is readable."""
    msg = str(exc)
    if not msg.startswith(prefix):
        raise LabError(f"expected API failure, got: {_short(msg)}")
    message = msg[len(prefix):].strip()
    if not message:
        raise LabError("failure message is empty")
    lowered = message.lower()
    for marker in ("nullpointerexception", "\tat com.", "\tat java.", "stacktrace"):
        if marker in lowered:
            raise LabError(f"failure message leaks stack trace: {_short(message)}")
    return message


# ---------------------------------------------------------------------------
# SQL dialect templates
# ---------------------------------------------------------------------------

def _std_inserts(t: str, date_lit: str = "'2026-08-24'", prefix: str = "") -> list[str]:
    p = prefix
    return [
        f"INSERT INTO {t} (id, name, note, created, amount) VALUES (1, {p}'中文测试✓', {p}'第一条', {date_lit}, 3.14)",
        f"INSERT INTO {t} (id, name, note, created, amount) VALUES (2, {p}'special!50%_value', NULL, {date_lit}, 0.01)",
        f"INSERT INTO {t} (id, name, note, created, amount) VALUES (3, {p}'third', {p}'待删除', {date_lit}, 100.00)",
    ]


def _std_dialect(**overrides: Any) -> dict[str, Any]:
    d: dict[str, Any] = {
        "columns": ["id", "name", "note", "created", "amount"],
        "create_table": "CREATE TABLE {t} (id INT PRIMARY KEY, name VARCHAR(100), note VARCHAR(200), created DATE, amount DECIMAL(10,2))",
        "create_index": "CREATE INDEX idx_{t}_name ON {t} (name)",
        "inserts": _std_inserts,
        "select": "SELECT id, name, note, created, amount FROM {t} ORDER BY id",
        "update": "UPDATE {t} SET note = '已更新' WHERE id = 1",
        "delete": "DELETE FROM {t} WHERE id = 3",
        "drop": "DROP TABLE {t}",
        "count": "SELECT COUNT(*) AS c FROM {t}",
        "page_fallback": "SELECT id, name, note, created, amount FROM {t} ORDER BY id LIMIT 1 OFFSET {off}",
        "bad_sql": "SELCT 1 FROMM nonexist",
        "txn_insert": "INSERT INTO {t} (id, name, created, amount) VALUES (10, 'txn', '2026-08-24', 1.00)",
        "txn_bad": "INSERT INTO magic_verify_no_such_table (id) VALUES (1)",
        "txn_cleanup": "DELETE FROM {t} WHERE id = 10",
        "can_update": True,
        "can_delete": True,
        "can_index": True,
        "can_txn": True,
        "can_page": True,
        "select_mode": "std",
    }
    d.update(overrides)
    return d


DIALECTS: dict[str, dict[str, Any]] = {
    "std": _std_dialect(),
    "sqlserver": _std_dialect(
        create_table="CREATE TABLE {t} (id INT PRIMARY KEY, name NVARCHAR(100), note NVARCHAR(200), created DATE, amount DECIMAL(10,2))",
        inserts=lambda t: _std_inserts(t, prefix="N"),
        update="UPDATE {t} SET note = N'已更新' WHERE id = 1",
        page_fallback="SELECT id, name, note, created, amount FROM {t} ORDER BY id OFFSET {off} ROWS FETCH NEXT 1 ROWS ONLY",
    ),
    "oracle": _std_dialect(
        create_table="CREATE TABLE {t} (id NUMBER PRIMARY KEY, name VARCHAR2(100), note VARCHAR2(200), created DATE, amount NUMBER(10,2))",
        inserts=lambda t: _std_inserts(t, date_lit="DATE '2026-08-24'"),
        txn_insert="INSERT INTO {t} (id, name, created, amount) VALUES (10, 'txn', DATE '2026-08-24', 1.00)",
        page_fallback=(
            "SELECT * FROM (SELECT x.*, ROWNUM rn_ FROM (SELECT id, name, note, created, amount FROM {t} ORDER BY id) x "
            "WHERE ROWNUM <= {off} + 1) WHERE rn_ > {off}"
        ),
        bad_sql="SELCT 1 FROMM nonexist",
    ),
    "clickhouse": _std_dialect(
        create_table="CREATE TABLE {t} (id Int32, name String, note Nullable(String), created Date, amount Decimal(10,2)) ENGINE = MergeTree ORDER BY id",
        create_index=None,
        update="ALTER TABLE {t} UPDATE note = '已更新' WHERE id = 1 SETTINGS mutations_sync = 1",
        delete="ALTER TABLE {t} DELETE WHERE id = 3 SETTINGS mutations_sync = 1",
        can_index=False,
        can_txn=False,
    ),
    "hive": _std_dialect(
        create_table="CREATE TABLE {t} (id INT, name STRING, note STRING, created STRING, amount DECIMAL(10,2))",
        create_index=None,
        can_update=False,
        can_delete=False,
        can_index=False,
        can_txn=False,
    ),
    "starrocks": _std_dialect(
        create_table=(
            "CREATE TABLE {t} (id INT, name VARCHAR(100), note VARCHAR(200), created DATE, amount DECIMAL(10,2)) "
            "PRIMARY KEY(id) DISTRIBUTED BY HASH(id) BUCKETS 1 PROPERTIES(\"replication_num\" = \"1\")"
        ),
        can_txn=False,
    ),
    "tdengine": _std_dialect(
        columns=["ts", "name", "note", "amount"],
        create_table="CREATE TABLE {t} (ts TIMESTAMP, name NCHAR(100), note NCHAR(200), amount DOUBLE)",
        create_index=None,
        inserts=lambda t: [
            f"INSERT INTO {t} VALUES ('2026-08-24 10:00:01', '中文测试✓', '第一条', 3.14)",
            f"INSERT INTO {t} VALUES ('2026-08-24 10:00:02', 'second', NULL, 0.01)",
            f"INSERT INTO {t} VALUES ('2026-08-24 10:00:03', 'third', '待删除', 100.00)",
        ],
        select="SELECT ts, name, note, amount FROM {t} ORDER BY ts",
        can_update=False,
        can_delete=False,
        can_index=False,
        can_txn=False,
        page_fallback="SELECT ts, name, note, amount FROM {t} ORDER BY ts LIMIT 1 OFFSET {off}",
        select_mode="timeseries",
    ),
    "questdb": _std_dialect(
        create_table="CREATE TABLE {t} (id INT, name STRING, note STRING, created TIMESTAMP, amount DOUBLE)",
        create_index=None,
        inserts=lambda t: [
            f"INSERT INTO {t} VALUES (1, '中文测试✓', '第一条', '2026-08-24T10:00:01.000000Z', 3.14)",
            f"INSERT INTO {t} VALUES (2, 'second', NULL, '2026-08-24T10:00:02.000000Z', 0.01)",
            f"INSERT INTO {t} VALUES (3, 'third', '待删除', '2026-08-24T10:00:03.000000Z', 100.00)",
        ],
        txn_insert="INSERT INTO {t} VALUES (10, 'txn', '2026-08-24T10:00:10.000000Z', 1.00)",
        can_delete=False,
        can_index=False,
        can_txn=False,
    ),
    "manticore": _std_dialect(
        columns=["id", "name", "note", "amount"],
        create_table="CREATE TABLE {t} (name TEXT, note TEXT, amount FLOAT)",
        create_index=None,
        inserts=lambda t: [
            f"INSERT INTO {t} (id, name, note, amount) VALUES (1, '中文测试✓', '第一条', 3.14)",
            f"INSERT INTO {t} (id, name, note, amount) VALUES (2, 'second', NULL, 0.01)",
            f"INSERT INTO {t} (id, name, note, amount) VALUES (3, 'third', '待删除', 100.00)",
        ],
        select="SELECT id, name, note, amount FROM {t} ORDER BY id ASC",
        update="UPDATE {t} SET note = '已更新' WHERE id = 1",
        page_fallback="SELECT id, name, note, amount FROM {t} ORDER BY id ASC LIMIT {off}, 1",
        can_index=False,
        can_txn=False,
        select_mode="no_date",
    ),
    "neo4j": _std_dialect(
        columns=["id", "name", "note", "created", "amount"],
        create_table=None,
        create_index=None,
        inserts=lambda t: [
            "CREATE (n:magic_verify_neo4j {id: 1, name: '中文测试✓', note: '第一条', created: '2026-08-24', amount: 3.14})",
            "CREATE (n:magic_verify_neo4j {id: 2, name: 'second', created: '2026-08-24', amount: 0.01})",
            "CREATE (n:magic_verify_neo4j {id: 3, name: 'third', note: '待删除', created: '2026-08-24', amount: 100.00})",
        ],
        select="MATCH (n:magic_verify_neo4j) RETURN n.id AS id, n.name AS name, n.note AS note, n.created AS created, n.amount AS amount ORDER BY id",
        update="MATCH (n:magic_verify_neo4j {id: 1}) SET n.note = '已更新'",
        delete="MATCH (n:magic_verify_neo4j {id: 3}) DELETE n",
        drop="MATCH (n:magic_verify_neo4j) DETACH DELETE n",
        count="MATCH (n:magic_verify_neo4j) RETURN count(n) AS c",
        page_fallback="MATCH (n:magic_verify_neo4j) RETURN n.id AS id, n.name AS name ORDER BY id SKIP {off} LIMIT 1",
        bad_sql="MATCHH (n) RETRN n",
        txn_insert="CREATE (n:magic_verify_neo4j {id: 10, name: 'txn'})",
        txn_cleanup="MATCH (n:magic_verify_neo4j {id: 10}) DELETE n",
        can_index=False,
        can_txn=False,
        select_mode="std",
    ),
    "cassandra": _std_dialect(
        create_table=(
            "CREATE KEYSPACE IF NOT EXISTS magic_verify WITH replication = "
            "{{'class': 'SimpleStrategy', 'replication_factor': 1}}; "
            "CREATE TABLE IF NOT EXISTS magic_verify.{t} (id INT PRIMARY KEY, name TEXT, note TEXT, created DATE, amount DECIMAL)"
        ),
        create_index="CREATE INDEX IF NOT EXISTS idx_{t}_name ON magic_verify.{t} (name)",
        inserts=lambda t: [
            f"INSERT INTO magic_verify.{t} (id, name, note, created, amount) VALUES (1, '中文测试✓', '第一条', '2026-08-24', 3.14)",
            f"INSERT INTO magic_verify.{t} (id, name, note, created, amount) VALUES (2, 'second', NULL, '2026-08-24', 0.01)",
            f"INSERT INTO magic_verify.{t} (id, name, note, created, amount) VALUES (3, 'third', '待删除', '2026-08-24', 100.00)",
        ],
        select="SELECT id, name, note, created, amount FROM magic_verify.{t}",
        update="UPDATE magic_verify.{t} SET note = '已更新' WHERE id = 1",
        delete="DELETE FROM magic_verify.{t} WHERE id = 3",
        drop="DROP TABLE IF EXISTS magic_verify.{t}",
        count="SELECT COUNT(*) AS c FROM magic_verify.{t}",
        txn_insert="INSERT INTO magic_verify.{t} (id, name, created, amount) VALUES (10, 'txn', '2026-08-24', 1.00)",
        txn_cleanup="DELETE FROM magic_verify.{t} WHERE id = 10",
        can_txn=False,
        can_page=False,
    ),
    "iotdb": _std_dialect(
        columns=["time", "s_name", "s_note", "s_amount"],
        create_table=(
            "CREATE TIMESERIES root.magic_verify.iotdb.s_name WITH DATATYPE=TEXT; "
            "CREATE TIMESERIES root.magic_verify.iotdb.s_note WITH DATATYPE=TEXT; "
            "CREATE TIMESERIES root.magic_verify.iotdb.s_amount WITH DATATYPE=DOUBLE"
        ),
        create_index=None,
        inserts=lambda t: [
            "INSERT INTO root.magic_verify.iotdb(time, s_name, s_note, s_amount) VALUES (1, '中文测试✓', '第一条', 3.14)",
            "INSERT INTO root.magic_verify.iotdb(time, s_name, s_amount) VALUES (2, 'second', 0.01)",
            "INSERT INTO root.magic_verify.iotdb(time, s_name, s_note, s_amount) VALUES (3, 'third', '待删除', 100.00)",
        ],
        select="SELECT s_name, s_note, s_amount FROM root.magic_verify.iotdb ORDER BY time",
        drop="DELETE TIMESERIES root.magic_verify.iotdb.*",
        can_update=False,
        can_delete=False,
        can_index=False,
        can_txn=False,
        can_page=False,
        select_mode=None,
    ),
    "sqlite": _std_dialect(
        create_table="CREATE TABLE {t} (id INTEGER PRIMARY KEY, name TEXT, note TEXT, created TEXT, amount REAL)",
    ),
}


# ---------------------------------------------------------------------------
# Case definitions
# ---------------------------------------------------------------------------

def _case(key: str, group: str, dialect: str = "std", **kw: Any) -> dict[str, Any]:
    c: dict[str, Any] = {
        "key": key,
        "group": group,
        "dialect": dialect,
        "table": f"magic_verify_{key}",
        "db_type": None,
        "driver_key": None,
        "payload": None,
        "db": None,
        "schema": None,
        "meta_required": ("version", "databases", "schemas", "tables"),
        "can_auth_err": True,
        "auth_relaxed": False,
        "can_unreachable": True,
        "sql_timeout": 120,
        "pick_db": False,
        "expect_blocked": None,
        "identity_probe": None,
        "verification_profile": "DEEP_API",
        "ownership": "TEST_OWNED",
        "service_source": None,
        "write_fixture": True,
    }
    c.update(kw)
    return c


def build_cases() -> list[dict[str, Any]]:
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    cases = [
        # ---- Group A: legacy scenario templates (strict inventory supplies runtime data) ----
        _case("mysql", "A", db="testdata",
              meta_required=("version", "databases", "tables")),
        _case("mariadb", "A", pick_db=True,
              meta_required=("version", "databases", "tables")),
        _case("postgresql", "A", db="postgres", schema="public"),
        _case("clickhouse", "A", "clickhouse", db="default",
              meta_required=("version", "databases", "tables")),
        _case("sqlserver", "A", "sqlserver", db="master", schema="dbo"),
        _case("oracle", "A", "oracle", schema="SYSTEM", table="MAGIC_VERIFY_ORACLE",
              meta_required=("version", "schemas", "tables")),
        _case("tidb", "A", db="test", meta_required=("version", "databases", "tables")),
        _case("cockroachdb", "A", db="magic_test", schema="public", auth_relaxed=True,
              identity_probe=("SELECT version() AS product_identity", "CockroachDB")),
        _case("hive", "A", "hive", db="magic_test",
              meta_required=("version", "databases", "tables"), sql_timeout=300, auth_relaxed=True),
        _case("oceanbase", "A", db="magic_test",
              meta_required=("version", "databases", "tables"),
              identity_probe=("SELECT version() AS product_identity", "OceanBase")),
        _case("starrocks", "A", "starrocks", db="magic_test",
              meta_required=("version", "databases", "tables"),
              identity_probe=("SELECT CURRENT_VERSION() AS product_identity", "")),
        _case("tdengine", "A", "tdengine", db="magic_test",
              meta_required=("version", "databases", "tables")),
        # ---- Group C: embedded templates ----
        _case("sqlite", "C", "sqlite", db_type="SQLite",
              payload={"dbType": "SQLite", "host": "", "port": 0,
                       "databaseName": str(WORK_DIR / "fm-sqlite.db"), "username": "", "password": "",
                       "url": f"jdbc:sqlite:{WORK_DIR / 'fm-sqlite.db'}"},
              expected_product="SQLite",
              meta_required=("version", "databases"),
              can_auth_err=False, can_unreachable=False),
        _case("h2", "C", db_type="H2",
              payload={"dbType": "H2", "host": "", "port": 0,
                       "databaseName": str(WORK_DIR / "fm-h2"), "username": "sa", "password": "",
                       "url": f"jdbc:h2:file:{WORK_DIR / 'fm-h2'};MODE=MYSQL"},
              expected_product="H2",
              meta_required=("version", "databases"),
              db=None,
              schema="PUBLIC",
              identity_probe=("SELECT TABLE_SCHEMA AS product_identity FROM INFORMATION_SCHEMA.TABLES WHERE 1=0", ""),
              can_auth_err=False, can_unreachable=False),
        _case("duckdb", "C", "sqlite", db_type="DuckDB",
              payload={"dbType": "DuckDB", "host": "", "port": 0,
                       "databaseName": str(WORK_DIR / "fm-duckdb.db"), "username": "", "password": "",
                       "url": f"jdbc:duckdb:{WORK_DIR / 'fm-duckdb.db'}"},
              expected_product="DuckDB",
              meta_required=("version", "databases"),
              can_auth_err=False, can_unreachable=False),
        # ---- Group B: scenario templates; strict inventory supplies credentials ----
        _case("opengauss", "B", db_type="openGauss", db="magic_test", schema="public",
              identity_probe=("SELECT version() AS product_identity", "openGauss")),
        _case("greatsql", "B", db_type="GreatSQL", db="magic_test"),
        _case("questdb", "B", "questdb", db_type="QuestDB", db="qdb",
              meta_required=("version", "tables")),
        _case("manticore", "B", "manticore", db_type="Manticore", db="Manticore",
              meta_required=("version", "tables")),
        _case("neo4j", "B", "neo4j", db_type="Neo4j", db="neo4j",
              meta_required=("version",)),
        _case("kingbasees", "B", db_type="KingbaseES", db="magic_test", schema="public"),
        _case("dm8", "B", "oracle", db_type="DM", db="MAGIC_TEST", schema="MAGIC_TEST",
              table="MAGIC_VERIFY_DM8",
              meta_required=("version", "schemas", "tables")),
        _case("trino", "B", db_type="Trino", db="memory.default",
              meta_required=("version", "databases")),
        _case("firebird", "B", db_type="Firebird", db="/var/lib/firebird/data/magic_test.fdb",
              meta_required=("version", "tables")),
        _case("cassandra", "B", "cassandra", db_type="Cassandra", db="system",
              meta_required=("version",), auth_relaxed=True),
        _case("databend", "B", db_type="Databend", db="default",
              meta_required=("version", "databases", "tables"), auth_relaxed=True),
        _case("iotdb", "B", "iotdb", db_type="IoTDB",
              meta_required=("version",)),
        _case("kwdb", "B", db_type="KWDB", db="defaultdb", auth_relaxed=True),
        _case("gbase8s", "B", db_type="GBase8s", db="sysmaster",
              meta_required=("version", "databases"),
              expect_blocked="blocked_credentials: test account credential is not provisioned"),
    ]
    return cases


def load_inventory_cases(path: str | Path) -> list[dict[str, Any]]:
    """Use the strict inventory as the executable set, not as template overrides."""
    templates = {case["key"]: case for case in build_cases()}
    selected: list[dict[str, Any]] = []
    unsupported: list[str] = []
    for inventory_case in load_cases_from_config(path, require_strict=True):
        case = templates.get(inventory_case.key)
        if case is None:
            unsupported.append(inventory_case.inventory_key or inventory_case.key)
            continue
        case["payload"] = dict(inventory_case.payload)
        case["db_type"] = inventory_case.payload.get("dbType")
        case["driver_key"] = inventory_case.payload.get("driverKey")
        case["db"] = inventory_case.metadata_database
        case["schema"] = inventory_case.metadata_schema
        case["probe_sql"] = inventory_case.probe_sql
        case["expected_product"] = inventory_case.expected_product
        case["inventory_key"] = inventory_case.inventory_key
        case["ownership"] = inventory_case.ownership
        case["service_source"] = inventory_case.service_source
        case["write_fixture"] = inventory_case.write_fixture
        if inventory_case.service_source == "permanent" or not inventory_case.write_fixture:
            case["write_fixture"] = False
        if inventory_case.ownership == "FIXED_READ_ONLY":
            case["write_fixture"] = False
        if not case["write_fixture"]:
            case["verification_profile"] = "READ_ONLY_SMOKE"
        selected.append(case)
    if unsupported:
        raise LabError(f"strict inventory contains unsupported matrix keys: {', '.join(sorted(unsupported))}")
    if not selected:
        raise LabError("strict inventory produced an empty JDBC matrix")
    return selected


def select_matrix_cases(cases: list[dict[str, Any]], selected: str | None) -> list[dict[str, Any]]:
    if selected is None:
        return cases
    wanted = {part.strip().lower() for part in selected.split(",") if part.strip()}
    if not wanted:
        raise LabError("matrix case selection produced an empty list")
    known = {case["key"].lower() for case in cases}
    unknown = wanted - known
    if unknown:
        raise LabError(f"matrix selection contains unknown case keys: {', '.join(sorted(unknown))}")
    result = [case for case in cases if case["key"].lower() in wanted]
    if not result:
        raise LabError("matrix case selection produced an empty list")
    return result


# ---------------------------------------------------------------------------
# Runner
# ---------------------------------------------------------------------------

_STEP_STAGE_PREFIXES = (
    ("config", "CONFIG"),
    ("driver", "DRIVER"),
    ("tcp", "TCP"),
    ("identity", "IDENTITY"),
    ("connect", "CONNECT"),
    ("datasource", "CONNECT"),
    ("meta", "METADATA"),
    ("read_only_query", "QUERY"),
    ("result_query", "QUERY"),
    ("pagination", "QUERY"),
    ("err_", "QUERY"),
    ("ddl_", "WRITE"),
    ("dml_", "WRITE"),
    ("transaction", "WRITE"),
    ("write", "WRITE"),
    ("ui", "UI"),
    ("cleanup", "CLEANUP"),
)


def _stage_for_step(name: str) -> str:
    for prefix, stage in _STEP_STAGE_PREFIXES:
        if name == prefix or name.startswith(prefix):
            return stage
    return "DIAGNOSTIC"


class StepLog:
    def __init__(self) -> None:
        self.steps: list[dict[str, Any]] = []

    def run(self, name: str, fn: Callable[[], Any], *, status: str = "PASS") -> Any:
        started = time.monotonic()
        try:
            value = fn()
        except Exception as exc:
            self.steps.append({
                "name": name, "ok": False, "skipped": False,
                "seconds": round(time.monotonic() - started, 2),
                "detail": _short(f"{type(exc).__name__}: {exc}"),
                "status": "FAIL",
                "stage": _stage_for_step(name),
            })
            return None
        detail = ""
        if isinstance(value, str):
            detail = _short(value, 200)
        self.steps.append({
            "name": name, "ok": True, "skipped": False,
            "seconds": round(time.monotonic() - started, 2),
            "detail": detail,
            "status": status,
            "stage": _stage_for_step(name),
        })
        return value if value is not None else True

    def skip(self, name: str, reason: str, *, status: str = "NOT_RUN") -> None:
        self.steps.append({
            "name": name,
            "ok": status == "NA",
            "skipped": True,
            "seconds": 0.0,
            "detail": reason,
            "status": status,
            "stage": _stage_for_step(name),
        })

    def ok(self, name: str) -> bool:
        for step in self.steps:
            if step["name"] == name:
                return bool(step["ok"])
        return False


class MatrixRunner:
    def __init__(self, api: MagicDbApi):
        self.api = api
        self._drivers: dict[str, str] | None = None

    # -- low level helpers -------------------------------------------------

    def driver_status(self, driver_key: str) -> str | None:
        if self._drivers is None:
            try:
                entries = self.api.get("/api/drivers")
            except Exception as exc:
                raise LabError(f"driver inventory unavailable: {_short(exc)}") from exc
            if not isinstance(entries, list):
                raise LabError(f"driver inventory is not a list: {_short(entries)}")
            self._drivers = {}
            for entry in entries:
                if not isinstance(entry, dict):
                    raise LabError(f"driver inventory contains a non-object: {_short(entry)}")
                availability = entry.get("availability")
                if not availability and entry.get("distribution") == "BUNDLED":
                    availability = "BUILT_IN"
                self._drivers[str(entry.get("id", "")).lower()] = str(availability or "UNKNOWN")
        return self._drivers.get(driver_key.lower())

    def sql(self, case: Mapping[str, Any], ds_id: int, sql: str, *, timeout: float | None = None,
            transactional: bool | None = None, expect_fail: bool = False) -> dict[str, Any]:
        body: dict[str, Any] = {
            "dataSourceId": ds_id,
            "databaseName": case.get("db"),
            "schemaName": case.get("schema"),
            "sql": sql,
            "maxRows": 200,
        }
        if transactional is not None:
            body["transactional"] = transactional
        data = self.api.post("/api/sql/execute", body, timeout=timeout or case.get("sql_timeout", 120))
        if not isinstance(data, dict):
            raise LabError(f"SQL execute returned non-object: {_short(data)}")
        if expect_fail:
            return data
        if data.get("success") is not True:
            raise LabError(_short(data.get("message") or data))
        return data

    def rows_of(self, result: Mapping[str, Any]) -> list[dict[str, Any]]:
        rows = result.get("data")
        if not isinstance(rows, list):
            raise LabError(f"query result has no rows: {_short(result)}")
        return rows

    def count_rows(self, case: Mapping[str, Any], ds_id: int, table_sql: str) -> int:
        result = self.sql(case, ds_id, case_dialect(case)["count"].format(t=table_sql))
        rows = self.rows_of(result)
        if not rows:
            raise LabError("count query returned no rows")
        return int(next(iter(rows[0].values())))

    def _check_read_only_query(self, case: Mapping[str, Any], ds_id: int) -> str:
        result = self.sql(case, ds_id, case.get("probe_sql", "SELECT 42 AS connection_probe"))
        rows = self.rows_of(result)
        if not rows:
            raise LabError("read-only probe returned no rows")
        return f"rows={len(rows)}"

    # -- per-case flow ------------------------------------------------------

    def run_case(self, case: dict[str, Any]) -> dict[str, Any]:
        log = StepLog()
        dialect = DIALECTS[case["dialect"]]
        started = time.monotonic()
        ds_id: int | None = None
        created_ds = False
        table_ready = False
        blocked_reason: str | None = None

        def finalize() -> dict[str, Any]:
            status = compute_status(
                log,
                blocked_reason,
                case.get("verification_profile", "DEEP_API"),
                case,
            )
            return {
                "key": case["key"],
                "db_type": case.get("db_type") or self._saved_db_type or "unknown",
                "group": case["group"],
                "status": status,
                "blocked_reason": blocked_reason,
                "seconds": round(time.monotonic() - started, 2),
                "steps": log.steps,
            }

        self._saved_db_type: str | None = case.get("db_type")
        log.run("config", lambda: "case configuration validated")
        if case["group"] == "C":
            log.skip("tcp", "embedded runtime has no remote TCP endpoint", status="NA")
        else:
            # TCP is only PASS after the real connection probe succeeds; a failed
            # probe must not leave a misleading reachability success behind.
            log.skip("tcp", "pending live connection probe", status="NOT_RUN")

        # driver gate (group B with curated drivers)
        driver_key = case.get("driver_key")
        if driver_key:
            status = self.driver_status(driver_key)
            if status not in {"INSTALLED", "BUILT_IN"}:
                blocked_reason = f"blocked_driver: driver '{driver_key}' status={status or 'missing'}"
                log.skip("driver_check", blocked_reason, status="BLOCKED")
                for s in ("connect_unsaved", "connect_saved", "meta_version", "meta_databases",
                          "meta_schemas", "meta_tables", "ddl_create_table", "ddl_create_index",
                          "dml_insert", "dml_select_assert", "dml_update", "dml_delete",
                          "meta_columns_indexes", "pagination", "transaction",
                          "err_bad_sql", "err_bad_auth", "err_unreachable", "cleanup"):
                    log.skip(s, "blocked_by_driver", status="BLOCKED")
                return finalize()
            log.run("driver_check", lambda: f"driver '{driver_key}' status={status}")
        else:
            log.skip("driver_check", "driver center not required", status="NA")

        # --- connection -----------------------------------------------------
        payload = {"name": f"fullmatrix-{case['key']}-{int(time.time())}", "environment": "TEST",
                   **dict(case["payload"])}
        unsaved = log.run("connect_unsaved",
                          lambda: _require_true(self.api.post("/api/datasource/test", payload, timeout=150)))
        if not unsaved:
            blocked_reason = case.get("expect_blocked") or self._classify_connect_failure(log)
            self._finish_tcp_stage(log, blocked_reason)
            return self._with_cleanup(log, case, dialect, None, False, False, finalize)
        self._finish_tcp_stage(log, None)
        created = log.run("datasource_create", lambda: self.api.post("/api/datasource", payload, timeout=150))
        if not created or not isinstance(created, dict) or not isinstance(created.get("id"), int):
            return self._with_cleanup(log, case, dialect, None, False, False, finalize)
        ds_id = int(created["id"])
        created_ds = True
        saved_ok = log.run("connect_saved",
                           lambda: _require_true(self.api.post(f"/api/datasource/{ds_id}/test", timeout=150)))
        if not saved_ok:
            self._finish_tcp_stage(log, self._classify_connect_failure(log))
            return self._with_cleanup(log, case, dialect, ds_id, created_ds, False, finalize)
        self._finish_tcp_stage(log, None)

        assert ds_id is not None

        # mariadb saved ds points at information_schema (read-only): pick a writable db
        if case.get("pick_db"):
            dbs = self.api.get("/api/metadata/databases", {"dataSourceId": ds_id})
            if not isinstance(dbs, list):
                raise LabError(f"database metadata is not a list: {_short(dbs)}")
            candidates = [d for d in dbs if str(d).lower() not in SYSTEM_DBS]
            case["db"] = "test" if "test" in dbs else (str(candidates[0]) if candidates else None)
            log.skip("pick_db", f"writable database resolved to {case['db']!r}")

        # --- metadata --------------------------------------------------------
        meta = case["meta_required"]
        identity = log.run("identity_product", lambda: self._check_metadata_version(case, ds_id))
        if identity:
            log.run("meta_version", lambda: identity)
        log.run("meta_databases", lambda: _require_listy(
            self.api.get("/api/metadata/databases", {"dataSourceId": ds_id}), "databases" in meta))
        log.run("meta_schemas", lambda: _require_listy(
            self.api.get("/api/metadata/schemas",
                         {k: v for k, v in {"dataSourceId": ds_id, "databaseName": case.get("db")}.items() if v}),
            "schemas" in meta))
        log.run("meta_tables", lambda: _require_listy(
            self.api.get("/api/metadata/tables",
                         {k: v for k, v in {"dataSourceId": ds_id, "databaseName": case.get("db"),
                                            "schemaName": case.get("schema")}.items() if v}),
            "tables" in meta and bool(case.get("write_fixture", True))))

        # --- read-only boundary ----------------------------------------------
        if (
            case.get("ownership") == "FIXED_READ_ONLY"
            or not case.get("write_fixture", True)
            or case.get("service_source") == "permanent"
        ):
            for name in (
                "ddl_create_table", "ddl_create_index", "dml_insert", "dml_select_assert",
                "transaction", "dml_update", "dml_update_assert", "dml_delete", "dml_delete_assert",
                "pagination", "err_bad_sql", "err_bad_auth", "err_unreachable",
            ):
                log.skip(name, "outside read-only profile", status="NA")
            log.run("read_only_query", lambda: self._check_read_only_query(case, ds_id))
            return self._with_cleanup(log, case, dialect, ds_id, created_ds, False, finalize)

        table = case["table"]
        create_sql = dialect.get("create_table")
        if create_sql:
            created_tbl = log.run("ddl_create_table", lambda: self.sql(case, ds_id, create_sql.format(t=table)))
            table_ready = bool(created_tbl)
        else:
            log.skip("ddl_create_table", "skipped_na")
            table_ready = True  # e.g. neo4j needs no DDL

        if dialect.get("create_index"):
            if table_ready:
                log.run("ddl_create_index",
                        lambda: self.sql(case, ds_id, dialect["create_index"].format(t=table)))
            else:
                log.skip("ddl_create_index", "blocked_by:ddl_create_table")
        else:
            log.skip("ddl_create_index", "skipped_unsupported")

        if table_ready and create_sql:
            log.run("metadata_cache_evict", lambda: self._evict_cache(ds_id))
            log.run("meta_tables_post_ddl", lambda: self._assert_table_visible(case, ds_id, table))
            log.run("meta_columns_indexes", lambda: self._check_table_detail(case, ds_id, dialect, table))
        elif table_ready:
            log.skip("meta_columns_indexes", "skipped_na")
        else:
            log.skip("meta_columns_indexes", "blocked_by:ddl_create_table")

        inserted = False
        if table_ready:
            def _insert_all() -> str:
                for stmt in dialect["inserts"](table):
                    self.sql(case, ds_id, stmt)
                return "3 rows inserted"
            inserted = bool(log.run("dml_insert", _insert_all))
        else:
            log.skip("dml_insert", "blocked_by:ddl_create_table")

        if inserted:
            log.run("dml_select_assert", lambda: self._assert_select(case, ds_id, dialect, table))
        else:
            log.skip("dml_select_assert", "blocked_by:dml_insert")

        # --- transaction ------------------------------------------------------
        if inserted and dialect.get("can_txn"):
            log.run("transaction", lambda: self._check_transaction(case, ds_id, dialect, table))
        elif inserted:
            log.skip("transaction", "skipped_unsupported")
        else:
            log.skip("transaction", "blocked_by:dml_insert")

        if inserted and dialect.get("can_update"):
            ok = log.run("dml_update", lambda: self.sql(case, ds_id, dialect["update"].format(t=table)))
            if ok:
                log.run("dml_update_assert", lambda: self._assert_note_updated(case, ds_id, dialect, table))
        elif inserted:
            log.skip("dml_update", "skipped_unsupported")
        else:
            log.skip("dml_update", "blocked_by:dml_insert")

        if inserted and dialect.get("can_delete"):
            ok = log.run("dml_delete", lambda: self.sql(case, ds_id, dialect["delete"].format(t=table)))
            if ok:
                log.run("dml_delete_assert",
                        lambda: _expect(self.count_rows(case, ds_id, table) == 2, "row count after delete != 2"))
        elif inserted:
            log.skip("dml_delete", "skipped_unsupported")
        else:
            log.skip("dml_delete", "blocked_by:dml_insert")

        # --- result query / pagination -----------------------------------------
        if inserted and case["key"] in {"mysql", "postgresql", "sqlserver", "oracle"}:
            log.run("result_query_contract", lambda: self._check_result_query_contract(case, ds_id, dialect, table))
        elif inserted:
            log.skip("result_query_contract", "outside four-database release gate", status="NA")
        else:
            log.skip("result_query_contract", "blocked_by:dml_insert")

        if inserted and dialect.get("can_page"):
            log.run("pagination", lambda: self._check_pagination(case, ds_id, dialect, table))
        elif inserted:
            log.skip("pagination", "skipped_unsupported")
        else:
            log.skip("pagination", "blocked_by:dml_insert")

        # --- error handling -----------------------------------------------------
        log.run("err_bad_sql", lambda: self._check_bad_sql(case, ds_id, dialect))

        if case.get("can_auth_err"):
            log.run("err_bad_auth", lambda: self._check_bad_auth(case, ds_id))
        else:
            log.skip("err_bad_auth", "skipped_na_embedded")
        if case.get("can_unreachable"):
            log.run("err_unreachable", lambda: self._check_unreachable(case, ds_id))
        else:
            log.skip("err_unreachable", "skipped_na_embedded")

        return self._with_cleanup(log, case, dialect, ds_id, created_ds, table_ready, finalize)

    def _finish_tcp_stage(self, log: StepLog, blocked_reason: str | None) -> None:
        for step in reversed(log.steps):
            if step.get("name") != "tcp":
                continue
            if step.get("status") != "NOT_RUN":
                return
            if blocked_reason:
                step.update(
                    status="BLOCKED",
                    ok=False,
                    skipped=True,
                    detail=f"connection probe blocked: {_short(blocked_reason)}",
                )
            else:
                step.update(
                    status="PASS",
                    ok=True,
                    skipped=False,
                    detail="endpoint reachability proven by live connection probe",
                )
            return

    # -- cleanup ------------------------------------------------------------

    def _with_cleanup(self, log: StepLog, case: dict[str, Any], dialect: dict[str, Any],
                      ds_id: int | None, created_ds: bool, table_ready: bool,
                      finalize: Callable[[], dict[str, Any]]) -> dict[str, Any]:
        table = case["table"]
        if ds_id is not None and table_ready and dialect.get("drop"):
            log.run("cleanup_drop_table", lambda: self.sql(case, ds_id, dialect["drop"].format(t=table)))
        elif dialect.get("drop"):
            log.skip("cleanup_drop_table", "nothing_to_drop", status="NA")
        if created_ds and ds_id is not None:
            deleted = log.run("cleanup_delete_datasource", lambda: self.api.delete(f"/api/datasource/{ds_id}"))
            if deleted:
                def _assert_gone() -> str:
                    remaining = self.api.get("/api/datasource/list")
                    if not isinstance(remaining, list):
                        raise LabError(f"datasource list is not a list: {_short(remaining)}")
                    ids = {int(x.get("id")) for x in remaining if isinstance(x, dict) and x.get("id") is not None}
                    _expect(ds_id not in ids, f"datasource {ds_id} still present after delete")
                    return "no residue in datasource list"
                log.run("cleanup_list_assert", _assert_gone)
        elif case["group"] == "A":
            log.skip("cleanup_delete_datasource", "skipped_reuse_saved_datasource", status="NA")
        else:
            log.skip("cleanup_no_remote_resource", "no remote resource created", status="NA")
        return finalize()

    def _evict_cache(self, ds_id: int) -> str:
        self.api.request(
            "POST",
            "/api/metadata/cache/evict",
            params={"dataSourceId": ds_id},
            timeout=30,
        )
        return "metadata cache evicted"

    # -- checks ---------------------------------------------------------------

    def _check_metadata_version(self, case: Mapping[str, Any], ds_id: int) -> str:
        version = _require_non_empty(
            self.api.get("/api/metadata/version", {"dataSourceId": ds_id}),
            "version",
        )
        product = self.api.get("/api/metadata/product", {"dataSourceId": ds_id})
        if not isinstance(product, dict):
            raise LabError(f"database product metadata is not an object: {_short(product)}")
        identity = " ".join(str(product.get(key) or "") for key in ("productName", "productVersion")).strip()
        if not identity:
            raise LabError("database product metadata is empty")
        expected = str(case.get("expected_product") or "").strip().lower()
        if expected and expected not in identity.lower():
            probe = case.get("identity_probe")
            if not isinstance(probe, tuple) or len(probe) != 2:
                raise LabError(
                    f"runtime product does not identify expected product "
                    f"{case['expected_product']!r}: {_short(identity, 120)}"
                )
            sql, marker = probe
            result = self.sql(case, ds_id, str(sql))
            rows = self.rows_of(result)
            values = " ".join(
                str(value)
                for row in rows
                for value in row.values()
                if value not in (None, "")
            ).strip()
            if not values or (marker and str(marker).lower() not in values.lower()):
                raise LabError(
                    f"product-specific identity probe does not identify expected product "
                    f"{case['expected_product']!r}: {_short(values, 120)}"
                )
            identity = f"{case['expected_product']} {values} (product-specific probe)"
        return f"{identity}; version={version}"

    def _assert_table_visible(self, case: Mapping[str, Any], ds_id: int, table: str) -> str:
        tables = self.api.get("/api/metadata/tables", {
            k: v for k, v in {"dataSourceId": ds_id, "databaseName": case.get("db"),
                              "schemaName": case.get("schema")}.items() if v})
        if not isinstance(tables, list):
            raise LabError("tables metadata is not a list")
        names = {str(t).lower() for t in tables}
        _expect(table.lower() in names, f"created table {table} not in metadata tables ({len(tables)} entries)")
        return f"table visible among {len(tables)} tables"

    def _check_table_detail(self, case: Mapping[str, Any], ds_id: int,
                            dialect: Mapping[str, Any], table: str) -> str:
        detail = self.api.get("/api/metadata/table-detail", {
            "dataSourceId": ds_id,
            "databaseName": case.get("db"),
            "schemaName": case.get("schema"),
            "tableName": table,
        })
        if not isinstance(detail, dict):
            raise LabError("table-detail returned non-object")
        columns = detail.get("columns")
        if not isinstance(columns, list) or not columns:
            raise LabError("table-detail has no column definitions")
        col_names = {str(c.get("columnName", "")).lower() for c in columns if isinstance(c, dict)}
        if dialect.get("select_mode") in ("std", "no_date") and not {"id", "name"} <= col_names:
            raise LabError(f"table-detail columns missing id/name: {sorted(col_names)}")
        msg = f"columns={len(columns)}"
        if dialect.get("can_index"):
            indices = detail.get("indices")
            if indices is None:
                raise LabError("table-detail 未返回索引信息（端点缺口）: columns ok but indices is null")
            names = {str(i.get("indexName", "")).lower() for i in indices if isinstance(i, dict)}
            if not any(f"idx_{table.lower()}_name" == n or f"idx_{table.lower()}_name" in n for n in names):
                raise LabError(f"created index not visible in table-detail, indices={sorted(names)}")
            msg += f", indices={sorted(names)}"
        return msg

    def _assert_select(self, case: Mapping[str, Any], ds_id: int,
                       dialect: Mapping[str, Any], table: str) -> str:
        result = self.sql(case, ds_id, dialect["select"].format(t=table))
        rows = [{str(k).lower(): v for k, v in r.items()} for r in self.rows_of(result)]
        mode = dialect.get("select_mode")
        if mode == "std":
            _expect(len(rows) == 3, f"expected 3 rows, got {len(rows)}")
            row1 = next((r for r in rows if r.get("id") == 1), None)
            _expect(row1 is not None, "row id=1 missing")
            _expect("中文测试" in str(row1.get("name")), f"chinese text corrupted: {row1.get('name')!r}")
            _expect(abs(float(row1.get("amount")) - 3.14) < 0.001, f"amount mismatch: {row1.get('amount')!r}")
            created = str(row1.get("created") or "")
            _expect(created.startswith("2026-08-24"), f"created mismatch: {created!r}")
            row2 = next((r for r in rows if r.get("id") == 2), None)
            _expect(row2 is not None and row2.get("note") is None, f"NULL note mismatch: {row2!r}")
        elif mode == "no_date":
            _expect(len(rows) == 3, f"expected 3 rows, got {len(rows)}")
            row1 = next((r for r in rows if r.get("id") == 1), None)
            _expect(row1 is not None and "中文测试" in str(row1.get("name")), f"row1 mismatch: {row1!r}")
            _expect(abs(float(row1.get("amount")) - 3.14) < 0.001, f"amount mismatch: {row1.get('amount')!r}")
        elif mode == "timeseries":
            _expect(len(rows) == 3, f"expected 3 rows, got {len(rows)}")
            names = [str(r.get("name", "")).strip() for r in rows]
            _expect(any("中文测试" in n for n in names), f"chinese text corrupted: {names!r}")
            amounts = [float(r.get("amount")) for r in rows if r.get("amount") is not None]
            _expect(any(abs(a - 3.14) < 0.001 for a in amounts), f"amount mismatch: {amounts!r}")
            notes = [r.get("note") for r in rows]
            _expect(any(n is None or str(n).strip() == "" for n in notes), f"NULL note missing: {notes!r}")
        return f"rows={len(rows)}, chinese/null/decimal asserted"

    def _assert_note_updated(self, case: Mapping[str, Any], ds_id: int,
                             dialect: Mapping[str, Any], table: str) -> str:
        result = self.sql(case, ds_id, dialect["select"].format(t=table))
        rows = [{str(k).lower(): v for k, v in r.items()} for r in self.rows_of(result)]
        row1 = next((r for r in rows if r.get("id") == 1), None)
        _expect(row1 is not None and "已更新" in str(row1.get("note")), f"update not visible: {row1!r}")
        return "updated note visible"

    def _check_transaction(self, case: Mapping[str, Any], ds_id: int,
                           dialect: Mapping[str, Any], table: str) -> str:
        timeout = case.get("sql_timeout", 120)
        count_before = self.count_rows(case, ds_id, table)
        rollback_sql = f"{dialect['txn_insert'].format(t=table)};\n{dialect['txn_bad']}"
        result = self.sql(case, ds_id, rollback_sql, timeout=timeout, transactional=True, expect_fail=True)
        _expect(result.get("success") is not True or result.get("hasErrors"),
                f"transactional batch with bad statement unexpectedly succeeded: {_short(result.get('message'))}")
        count_after_rollback = self.count_rows(case, ds_id, table)
        _expect(count_after_rollback == count_before,
                f"rollback failed: count {count_before} -> {count_after_rollback}")
        commit = self.sql(case, ds_id, dialect["txn_insert"].format(t=table), timeout=timeout, transactional=True)
        _expect(commit.get("success") is True, "single-statement transactional insert failed")
        count_after_commit = self.count_rows(case, ds_id, table)
        _expect(count_after_commit == count_before + 1,
                f"commit failed: count {count_before} -> {count_after_commit}")
        self.sql(case, ds_id, dialect["txn_cleanup"].format(t=table), timeout=timeout)
        _expect(self.count_rows(case, ds_id, table) == count_before, "txn marker cleanup failed")
        return f"rollback kept {count_before}, commit -> {count_before + 1}, cleaned back to {count_before}"

    def _check_result_query_contract(self, case: Mapping[str, Any], ds_id: int,
                                     dialect: Mapping[str, Any], table: str) -> str:
        columns = [str(column).upper() for column in dialect["columns"]] \
            if case["key"] == "oracle" else list(dialect["columns"])
        by_name = {column.lower(): column for column in columns}
        base_sql = dialect["select"].format(t=table).split(" ORDER BY", 1)[0]
        timeout = case.get("sql_timeout", 120)

        def request(filters: list[dict[str, Any]], sorts: list[dict[str, Any]] | None = None,
                    offset: int = 0, limit: int = 25) -> tuple[list[dict[str, Any]], int, str]:
            body = {
                "dataSourceId": ds_id,
                "databaseName": case.get("db"),
                "schemaName": case.get("schema"),
                "baseSql": base_sql,
                "columns": columns,
                "filters": filters,
                "sorts": sorts or [],
                "offset": offset,
                "limit": limit,
            }
            page = self.api.post("/api/sql/result-query/page", body, timeout=timeout)
            _expect(isinstance(page, dict) and page.get("supported") is True,
                    f"result-query/page unsupported: {_short(page)}")
            page_result = page.get("result")
            _expect(isinstance(page_result, dict) and page_result.get("success") is True,
                    f"result-query/page failed: {_short(page_result or page)}")
            preview = str(page.get("previewSql") or "")
            _expect("?" in preview, f"result-query/page preview has no bindings: {_short(preview)}")

            count_body = dict(body)
            count_body.pop("offset", None)
            count_body.pop("limit", None)
            count = self.api.post("/api/sql/result-query/count", count_body, timeout=timeout)
            _expect(isinstance(count, dict) and count.get("supported") is True,
                    f"result-query/count unsupported: {_short(count)}")
            count_result = count.get("result")
            _expect(isinstance(count_result, dict) and count_result.get("success") is True,
                    f"result-query/count failed: {_short(count_result or count)}")
            total = count_result.get("totalRows")
            _expect(isinstance(total, int), f"result-query/count totalRows invalid: {_short(total)}")
            return self.rows_of(page_result), total, preview

        name = by_name["name"]
        note = by_name["note"]
        row_id = by_name["id"]
        contains, contains_total, contains_preview = request([
            {"column": name, "operator": "CONTAINS", "value": "!50%_", "conjunction": "AND"},
        ])
        _expect(contains_total == 1 and len(contains) == 1,
                f"literal wildcard CONTAINS mismatch: total={contains_total}, rows={_short(contains)}")
        _expect("!50%_" not in contains_preview, "result-query preview leaked bound filter value")

        starts, starts_total, _ = request([
            {"column": name, "operator": "STARTS_WITH", "value": "special!50", "conjunction": "AND"},
        ])
        _expect(starts_total == 1 and len(starts) == 1,
                f"STARTS_WITH mismatch: total={starts_total}, rows={_short(starts)}")

        ends, ends_total, _ = request([
            {"column": name, "operator": "ENDS_WITH", "value": "%_value", "conjunction": "AND"},
        ])
        _expect(ends_total == 1 and len(ends) == 1,
                f"ENDS_WITH mismatch: total={ends_total}, rows={_short(ends)}")

        backslash, backslash_total, _ = request([
            {"column": name, "operator": "CONTAINS", "value": "\\", "conjunction": "AND"},
        ])
        _expect(backslash_total == 0 and not backslash,
                f"backslash LIKE must execute as a literal: total={backslash_total}, rows={_short(backslash)}")

        combined, combined_total, _ = request([
            {"column": name, "operator": "CONTAINS", "value": "中文", "conjunction": "AND"},
            {"column": name, "operator": "CONTAINS", "value": "special", "conjunction": "OR"},
        ], [{"column": row_id, "direction": "DESC"}], offset=1, limit=1)
        _expect(combined_total == 2 and len(combined) == 1,
                f"OR/sort/page/count mismatch: total={combined_total}, rows={_short(combined)}")

        null_rows, null_total, _ = request([
            {"column": note, "operator": "IS_NULL", "conjunction": "AND"},
        ])
        _expect(null_total == 1 and len(null_rows) == 1,
                f"IS_NULL mismatch: total={null_total}, rows={_short(null_rows)}")

        in_rows, in_total, _ = request([
            {"column": row_id, "operator": "IN", "values": [1, 2], "conjunction": "AND"},
        ], [{"column": row_id, "direction": "ASC"}])
        _expect(in_total == 2 and len(in_rows) == 2,
                f"IN mismatch: total={in_total}, rows={_short(in_rows)}")
        return "page/count + LIKE/OR/IN/NULL/sort/special-character contract passed"

    def _check_pagination(self, case: Mapping[str, Any], ds_id: int,
                          dialect: Mapping[str, Any], table: str) -> str:
        total = self.count_rows(case, ds_id, table)
        strict_result_query = case["key"] in {"mysql", "postgresql", "sqlserver", "oracle"}
        base_sql = dialect["select"].format(t=table)
        columns = list(dialect.get("columns") or [])
        if strict_result_query:
            base_sql = base_sql.split(" ORDER BY", 1)[0]
            if case["key"] == "oracle":
                columns = [str(column).upper() for column in columns]
        used = ""
        page_rows: list[list[dict[str, Any]]] = []
        try:
            body = {
                "dataSourceId": ds_id,
                "databaseName": case.get("db"),
                "schemaName": case.get("schema"),
                "baseSql": base_sql,
                "columns": columns,
                "filters": [],
                "sorts": [{"column": columns[0], "direction": "ASC"}] if strict_result_query else [],
                "offset": 0,
                "limit": 1,
            }
            resp = self.api.post("/api/sql/result-query/page", body, timeout=case.get("sql_timeout", 120))
            if isinstance(resp, dict) and resp.get("supported") and isinstance(resp.get("result"), dict) \
                    and resp["result"].get("success"):
                used = "result-query/page"
                page_rows.append(self.rows_of(resp["result"]))
                body["offset"] = 1
                resp2 = self.api.post("/api/sql/result-query/page", body, timeout=case.get("sql_timeout", 120))
                page_rows.append(self.rows_of(resp2["result"]))
            else:
                raise LabError(_short((resp or {}).get("reason") if isinstance(resp, dict) else resp, 120))
        except Exception:
            if strict_result_query:
                raise
            used = "dialect LIMIT/OFFSET"
            page_rows = []
            for off in (0, 1):
                result = self.sql(case, ds_id, dialect["page_fallback"].format(t=table, off=off))
                page_rows.append(self.rows_of(result))
        _expect(len(page_rows[0]) == 1, f"page1 expected 1 row, got {len(page_rows[0])}")
        if total >= 2:
            _expect(len(page_rows[1]) == 1, f"page2 expected 1 row, got {len(page_rows[1])}")
            row1 = {str(k).lower(): v for k, v in page_rows[0][0].items()}
            row2 = {str(k).lower(): v for k, v in page_rows[1][0].items()}
            if "id" in row1:
                _expect(row1.get("id") != row2.get("id"),
                        "page1/page2 returned the same row")
        return f"total={total}, via {used}"

    def _check_bad_sql(self, case: Mapping[str, Any], ds_id: int, dialect: Mapping[str, Any]) -> str:
        try:
            result = self.sql(case, ds_id, dialect["bad_sql"], expect_fail=True)
        except LabError as exc:
            # Some types are rejected by the capability guard before execution;
            # that is still a readable failure rather than a 500 stack passthrough.
            message = _readable_failure_message(exc, "POST /api/sql/execute failed:")
            return f"rejected_pre_execute: {_short(message, 160)}"
        result = result or {}
        _expect(result.get("success") is False, f"bad SQL unexpectedly succeeded: {_short(result)}")
        message = str(result.get("message") or "")
        _expect(bool(message.strip()), "bad SQL returned empty message")
        lowered = message.lower()
        for marker in ("nullpointerexception", "\tat com.", "\tat java."):
            _expect(marker not in lowered, f"bad SQL message leaks stack trace: {_short(message)}")
        return _short(message, 200)

    def _probe_payload(self, case: Mapping[str, Any], ds_id: int) -> dict[str, Any]:
        if case.get("payload"):
            base = dict(case["payload"])
        else:
            detail = self.api.get(f"/api/datasource/{ds_id}")
            if not isinstance(detail, dict):
                raise LabError("cannot read saved datasource detail")
            base = {k: detail.get(k) for k in
                    ("dbType", "driverKey", "host", "port", "databaseName", "username", "url", "properties")
                    if detail.get(k) not in (None, "")}
        base["name"] = f"fullmatrix-probe-{case['key']}"
        return base

    def _check_bad_auth(self, case: Mapping[str, Any], ds_id: int) -> str:
        payload = self._probe_payload(case, ds_id)
        payload["password"] = BAD_PASSWORD
        try:
            value = self.api.post("/api/datasource/test", payload, timeout=150)
        except LabError as exc:
            message = _readable_failure_message(exc, "POST /api/datasource/test failed:")
            return _short(message, 200)
        if case.get("auth_relaxed"):
            return f"server accepted wrong password (auth not enforced by this server): {value!r}"
        raise LabError(f"bad password unexpectedly accepted: {_short(value)}")

    def _check_unreachable(self, case: Mapping[str, Any], ds_id: int) -> str:
        payload = self._probe_payload(case, ds_id)
        payload.pop("url", None)
        payload["host"] = BAD_HOST
        payload["port"] = BAD_PORT
        payload["password"] = BAD_PASSWORD
        started = time.monotonic()
        try:
            value = self.api.post("/api/datasource/test", payload, timeout=60)
        except LabError as exc:
            elapsed = time.monotonic() - started
            message = _readable_failure_message(exc, "POST /api/datasource/test failed:")
            _expect(elapsed < 60, f"unreachable host probe too slow: {elapsed:.1f}s")
            return f"{elapsed:.1f}s, {_short(message, 160)}"
        raise LabError(f"unreachable host unexpectedly connected: {_short(value)}")

    def _classify_connect_failure(self, log: StepLog) -> str | None:
        for step in reversed(log.steps):
            if step["name"] in ("connect_unsaved", "connect_saved") and not step["ok"]:
                msg = str(step.get("detail") or "").lower()
                if any(k in msg for k in ("驱动", "driver", "missing", "no suitable driver")):
                    return f"blocked_driver: {_short(step['detail'], 200)}"
                if any(k in msg for k in ("connection refused", "timed out", "timeout", "unknownhost",
                                          "no route", "connectexception", "communication")):
                    return f"blocked_instance: {_short(step['detail'], 200)}"
                return None
        return None


def case_dialect(case: Mapping[str, Any]) -> dict[str, Any]:
    return DIALECTS[case["dialect"]]


def _require_true(value: Any, label: str = "connection test") -> bool:
    if value is not True:
        raise LabError(f"{label} returned {value!r}")
    return True


def _require_non_empty(value: Any, label: str) -> str:
    if value is None or value == "":
        raise LabError(f"{label} is empty")
    return _short(value, 120)


def _require_listy(value: Any, required: bool) -> str:
    if not isinstance(value, list):
        raise LabError(f"metadata is not a list: {_short(value)}")
    if required and not value:
        raise LabError("required metadata is empty")
    return f"count={len(value)}"


def _expect(condition: bool, message: str) -> None:
    if not condition:
        raise LabError(message)


PROFILE_REQUIRED_STAGES: dict[str, frozenset[str]] = {
    "READ_ONLY_SMOKE": frozenset({
        "CONFIG", "DRIVER", "TCP", "IDENTITY", "CONNECT", "METADATA", "QUERY", "CLEANUP",
    }),
    "DEEP_API": frozenset({
        "CONFIG", "DRIVER", "TCP", "IDENTITY", "CONNECT", "METADATA", "QUERY", "WRITE", "CLEANUP",
    }),
    "NATIVE_READ_ONLY": frozenset({
        "CONFIG", "DRIVER", "TCP", "IDENTITY", "CONNECT", "METADATA", "QUERY", "CLEANUP",
    }),
    "STATIC_CONTRACT": frozenset(),
}


def _required_stages(profile: str, case: Mapping[str, Any] | None = None) -> frozenset[str] | None:
    """Return the profile contract, allowing embedded cases to omit remote TCP."""
    required = PROFILE_REQUIRED_STAGES.get(profile)
    if required is None:
        return None
    if case and case.get("group") == "C":
        required = required - {"TCP"}
    return required


def compute_status(
    log: StepLog,
    blocked_reason: str | None,
    profile: str = "DEEP_API",
    case: Mapping[str, Any] | None = None,
) -> str:
    if blocked_reason:
        return "blocked"
    if profile == "STATIC_CONTRACT":
        return "blocked"
    required = _required_stages(profile, case)
    if required is None:
        return "fail"
    by_stage: dict[str, list[dict[str, Any]]] = {}
    for step in log.steps:
        by_stage.setdefault(step.get("stage", _stage_for_step(step["name"])), []).append(step)
    for stage in required:
        stage_steps = by_stage.get(stage, [])
        if stage == "DRIVER":
            if not stage_steps or not any(step.get("status") in {"PASS", "NA"} for step in stage_steps):
                return "fail"
        elif not any(step.get("status") == "PASS" for step in stage_steps):
            return "fail"
        if any(step.get("status") in {"FAIL", "BLOCKED"} for step in stage_steps):
            return "fail"
    if any(step.get("status") == "FAIL" and step.get("stage") == "CLEANUP" for step in log.steps):
        return "fail"
    if any(step.get("status") == "FAIL" or (not step.get("ok") and not step.get("skipped")) for step in log.steps):
        return "partial"
    return "pass"


def _redact_report(value: Any) -> Any:
    secret_keys = {
        "password", "sshpassword", "sshprivatekey", "sshpassphrase", "httpproxypassword",
    }
    if isinstance(value, Mapping):
        return {
            key: "***REDACTED***" if str(key).lower() in secret_keys and item not in (None, "") else _redact_report(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [_redact_report(item) for item in value]
    if isinstance(value, tuple):
        return [_redact_report(item) for item in value]
    if isinstance(value, str):
        return value.replace("Bearer ", "Bearer ***") if value.lower().startswith("bearer ") else value
    return value


def _write_summary(path: str | Path, summary: Mapping[str, Any]) -> None:
    output = Path(path)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(
        json.dumps(_redact_report(summary), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def main(
    argv: Sequence[str] | None = None,
    *,
    api_factory: Callable[[str], MagicDbApi] = lambda base_url: MagicDbApi(base_url, timeout=150),
) -> int:
    parser = argparse.ArgumentParser(description="MagicDB per-type deep verification matrix")
    parser.add_argument("--only", default=None, help="comma separated case keys")
    parser.add_argument("--base-url", default="http://127.0.0.1:18080")
    parser.add_argument("--config", default=None, help="strict private JDBC inventory JSON")
    parser.add_argument("--output", default=str(DEFAULT_OUTPUT))
    args = parser.parse_args(argv)

    try:
        if not args.config:
            raise LabError("strict JDBC deep lab requires --config")
        cases = load_inventory_cases(args.config)
        cases = select_matrix_cases(cases, args.only)
    except LabError as exc:
        failure = {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "base_url": args.base_url,
            "results": [{
                "key": "runner",
                "db_type": "JDBC",
                "group": "configuration",
                "status": "fail",
                "blocked_reason": None,
                "seconds": 0.0,
                "steps": [{
                    "name": "configuration",
                    "ok": False,
                    "skipped": False,
                    "seconds": 0.0,
                    "detail": _short(str(exc)),
                }],
            }],
        }
        _write_summary(args.output, failure)
        print(f"[FAIL] runner: {_short(exc)}", file=sys.stderr)
        return 2

    # A + C first, then B
    cases.sort(key=lambda c: 0 if c["group"] in ("A", "C") else 1)

    api = api_factory(args.base_url)
    runner = MatrixRunner(api)

    results: list[dict[str, Any]] = []
    for case in cases:
        print(f"[{datetime.now().strftime('%H:%M:%S')}] running {case['key']} ({case['group']}) ...", flush=True)
        try:
            result = runner.run_case(case)
        except Exception as exc:  # defensive: never let one case kill the matrix
            result = {
                "key": case["key"],
                "db_type": case.get("db_type") or "unknown",
                "group": case["group"],
                "status": "fail",
                "blocked_reason": None,
                "seconds": 0.0,
                "steps": [{"name": "runner_crash", "ok": False, "skipped": False,
                           "seconds": 0.0, "detail": _short(f"{type(exc).__name__}: {exc}")}],
            }
        results.append(result)
        ok = sum(1 for s in result["steps"] if s["ok"])
        total = len(result["steps"])
        print(f"  -> {result['key']}: {result['status']} ({ok}/{total} steps ok, {result['seconds']}s)"
              + (f" [{result['blocked_reason']}]" if result.get("blocked_reason") else ""), flush=True)

    summary = {"generated_at": datetime.now(timezone.utc).isoformat(),
               "base_url": args.base_url, "results": results}
    _write_summary(args.output, summary)
    output = Path(args.output)

    print("\n==== SUMMARY ====")
    for result in results:
        ok = sum(1 for s in result["steps"] if s["ok"] and not s["skipped"])
        total = len(result["steps"])
        line = f"{result['key']:<12} {result['db_type']:<12} {result['status']:<8} steps_ok={ok}/{total} {result['seconds']}s"
        if result.get("blocked_reason"):
            line += f"  {result['blocked_reason']}"
        print(line)
    counts: dict[str, int] = {}
    for result in results:
        counts[result["status"]] = counts.get(result["status"], 0) + 1
    print(f"totals: {counts}")
    print(f"results written to {output}")
    return 0 if results and all(result["status"] == "pass" for result in results) else 1


if __name__ == "__main__":
    sys.exit(main())
