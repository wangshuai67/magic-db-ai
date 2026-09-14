"""Reusable application-level database compatibility lab.

The lab intentionally exercises MagicDB's public REST API rather than opening
JDBC connections directly. Credentials are discovered from local Docker
containers or private dotenv files and are never included in reports.
"""
from __future__ import annotations

import json
import os
import subprocess
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable, Mapping, Sequence

import requests


SECRET_FIELDS = {
    "password",
    "sshPassword",
    "sshPrivateKey",
    "sshPassphrase",
    "httpProxyPassword",
}


class LabError(AssertionError):
    """Raised when the public API violates a compatibility contract."""


@dataclass(frozen=True)
class DatabaseFeatureProfile:
    """Dialect-specific expectations for destructive, self-cleaning feature tests."""

    family: str
    supports_table_data_edit: bool
    supports_transactions: bool
    seeded_rows: int = 0
    supports_ddl_export: bool = True
    create_table_permission_expected: bool = True


@dataclass(frozen=True)
class DatabaseCase:
    key: str
    payload: Mapping[str, Any]
    probe_sql: str = "SELECT 42 AS connection_probe"
    probe_value: int = 42
    metadata_database: str | None = None
    metadata_schema: str | None = None
    required_metadata: frozenset[str] = field(
        default_factory=lambda: frozenset({"version", "databases", "schemas", "tables"})
    )
    feature_profile: DatabaseFeatureProfile | None = None
    inventory_key: str | None = None
    expected_product: str | None = None
    runtime_kind: str = "JDBC"
    ownership: str | None = None
    service_source: str | None = None
    write_fixture: bool = True

    def request_payload(self, name_prefix: str) -> dict[str, Any]:
        return {
            "name": f"{name_prefix}-{self.key}",
            "environment": "TEST",
            **dict(self.payload),
        }


@dataclass(frozen=True)
class StepResult:
    name: str
    ok: bool
    seconds: float
    detail: str = ""


@dataclass(frozen=True)
class CaseResult:
    key: str
    steps: tuple[StepResult, ...]

    @property
    def ok(self) -> bool:
        return all(step.ok for step in self.steps)


class MagicDbApi:
    def __init__(self, base_url: str, timeout: float = 60.0, session: requests.Session | None = None):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.session = session or requests.Session()
        # Local database tests must not be routed through workstation proxies.
        self.session.trust_env = False

    def request(
        self,
        method: str,
        path: str,
        *,
        json_body: Mapping[str, Any] | None = None,
        params: Mapping[str, Any] | None = None,
        timeout: float | None = None,
    ) -> Any:
        response = self.session.request(
            method,
            f"{self.base_url}{path}",
            json=json_body,
            params=params,
            timeout=timeout or self.timeout,
        )
        try:
            body = response.json()
        except ValueError as exc:
            raise LabError(f"{method} {path} returned non-JSON HTTP {response.status_code}") from exc
        if response.status_code != 200:
            raise LabError(f"{method} {path} returned HTTP {response.status_code}")
        if not isinstance(body, dict) or body.get("code") != 200:
            message = body.get("message", "invalid response") if isinstance(body, dict) else "invalid response"
            raise LabError(f"{method} {path} failed: {message}")
        return body.get("data")

    def get(self, path: str, params: Mapping[str, Any] | None = None) -> Any:
        return self.request("GET", path, params=params)

    def post(self, path: str, body: Mapping[str, Any] | None = None, timeout: float | None = None) -> Any:
        return self.request("POST", path, json_body=body or {}, timeout=timeout)

    def delete(self, path: str) -> Any:
        return self.request("DELETE", path)


def load_dotenv(path: str | os.PathLike[str]) -> dict[str, str]:
    values: dict[str, str] = {}
    try:
        lines = Path(path).expanduser().read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        return values
    for raw_line in lines:
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def container_env(container: str, key: str, default: str = "") -> str:
    try:
        output = subprocess.check_output(
            [
                "docker",
                "inspect",
                container,
                "--format",
                "{{range .Config.Env}}{{println .}}{{end}}",
            ],
            text=True,
            stderr=subprocess.DEVNULL,
            timeout=10,
        )
    except (FileNotFoundError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
        return default
    prefix = f"{key}="
    for line in output.splitlines():
        if line.startswith(prefix):
            return line[len(prefix) :]
    return default


def redact_payload(payload: Mapping[str, Any]) -> dict[str, Any]:
    def redact(value: Any) -> Any:
        if isinstance(value, Mapping):
            return {
                key: "***REDACTED***" if key in SECRET_FIELDS and item not in (None, "") else redact(item)
                for key, item in value.items()
            }
        if isinstance(value, list):
            return [redact(item) for item in value]
        if isinstance(value, tuple):
            return [redact(item) for item in value]
        return value

    return redact(payload)


TEST_SERVER_PROFILES: Mapping[str, DatabaseFeatureProfile] = {
    "mysql": DatabaseFeatureProfile("mysql", True, True),
    "mariadb": DatabaseFeatureProfile("mysql", True, True),
    "postgresql": DatabaseFeatureProfile("postgresql", True, True),
    "clickhouse": DatabaseFeatureProfile("clickhouse", True, False),
    "sqlserver": DatabaseFeatureProfile("sqlserver", True, True),
    "oracle": DatabaseFeatureProfile("oracle", True, True),
    "greatsql": DatabaseFeatureProfile("mysql", True, True),
    "questdb": DatabaseFeatureProfile("questdb", False, False),
    "manticore": DatabaseFeatureProfile("manticore", False, False),
    "neo4j": DatabaseFeatureProfile("neo4j", True, False),
    "trino": DatabaseFeatureProfile("trino", False, False),
    "firebird": DatabaseFeatureProfile("firebird", True, True),
    "cassandra": DatabaseFeatureProfile("cassandra", True, False),
    "databend": DatabaseFeatureProfile("databend", True, False),
    "iotdb": DatabaseFeatureProfile("iotdb", False, False),
    "kwdb": DatabaseFeatureProfile("postgresql", True, True),
    "gbase8s": DatabaseFeatureProfile("gbase8s", True, False),
    "duckdb": DatabaseFeatureProfile("duckdb", True, True),
    "cockroachdb": DatabaseFeatureProfile("postgresql", True, True),
    "hive": DatabaseFeatureProfile("hive", False, False, seeded_rows=3),
    "kingbasees": DatabaseFeatureProfile("postgresql", True, True),
    "opengauss": DatabaseFeatureProfile("postgresql", True, True),
    "tidb": DatabaseFeatureProfile("mysql", True, True),
    "dm8": DatabaseFeatureProfile("dm", True, True),
    "oceanbase": DatabaseFeatureProfile("mysql", True, True),
    # The shared test account is intentionally read-only for DDL. The lab records
    # CREATE TABLE as an environment BLOCKED result and then validates existing data.
    "starrocks": DatabaseFeatureProfile(
        "starrocks", True, True, create_table_permission_expected=False
    ),
    "tdengine": DatabaseFeatureProfile("tdengine", False, False),
    "sqlite": DatabaseFeatureProfile("sqlite", True, True),
    "h2": DatabaseFeatureProfile("h2", True, True),
}


_CASE_KEY_BY_DB_TYPE = {
    "mysql": "mysql",
    "mariadb": "mariadb",
    "postgresql": "postgresql",
    "postgres": "postgresql",
    "clickhouse": "clickhouse",
    "sqlserver": "sqlserver",
    "microsoftsqlserver": "sqlserver",
    "oracle": "oracle",
    "cockroachdb": "cockroachdb",
    "hive": "hive",
    "kingbase": "kingbasees",
    "kingbasees": "kingbasees",
    "opengauss": "opengauss",
    "tidb": "tidb",
    "dm": "dm8",
    "dm8": "dm8",
    "oceanbase": "oceanbase",
    "starrocks": "starrocks",
    "tdengine": "tdengine",
    "greatsql": "greatsql",
    "questdb": "questdb",
    "manticore": "manticore",
    "neo4j": "neo4j",
    "trino": "trino",
    "firebird": "firebird",
    "cassandra": "cassandra",
    "databend": "databend",
    "iotdb": "iotdb",
    "kwdb": "kwdb",
    "gbase8s": "gbase8s",
    "duckdb": "duckdb",
    "sqlite": "sqlite",
    "h2": "h2",
}


def load_cases_from_config(
    path: str | os.PathLike[str],
    *,
    require_strict: bool = False,
) -> list[DatabaseCase]:
    """Load the test-server matrix without ever logging credentials."""

    source = Path(path).expanduser()
    try:
        document = json.loads(source.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise LabError(f"database config does not exist: {source}") from exc
    except json.JSONDecodeError as exc:
        raise LabError(f"database config is not valid JSON: {source}") from exc
    entries = document.get("databases") if isinstance(document, dict) else None
    if not isinstance(entries, list) or not entries:
        raise LabError("database config must contain a non-empty databases array")
    strict = isinstance(document, dict) and document.get("inventoryMode") == "strict"
    if require_strict and not strict:
        raise LabError("strict inventory requires inventoryMode=strict")

    cases: list[DatabaseCase] = []
    seen: set[str] = set()
    seen_inventory_keys: set[str] = set()
    for index, entry in enumerate(entries):
        if not isinstance(entry, dict):
            raise LabError(f"database config entry {index} is not an object")
        db_type = str(entry.get("dbType") or "").strip()
        normalized = db_type.replace(" ", "").replace("_", "").replace("-", "").lower()
        key = _CASE_KEY_BY_DB_TYPE.get(normalized)
        if key is None:
            raise LabError(f"database config entry {index} has unsupported dbType {db_type!r}")
        if key not in TEST_SERVER_PROFILES:
            raise LabError(f"database config entry {index} has no executable profile for dbType {db_type!r}")
        if key in seen:
            raise LabError(f"database config contains duplicate dbType {db_type!r}")
        seen.add(key)

        inventory_key = str(entry.get("key") or "").strip() or None
        expected_product = str(entry.get("expectedProduct") or "").strip() or None
        runtime_kind = str(entry.get("runtimeKind") or "").strip().upper()
        ownership = str(entry.get("ownership") or "").strip().upper() or None
        service_source = str(entry.get("serviceSource") or "").strip().lower() or None
        write_fixture = bool(entry.get("writeFixture", True))
        credential_source = str(entry.get("credentialSource") or "").strip()
        if strict:
            if not inventory_key or inventory_key in seen_inventory_keys:
                raise LabError(f"strict inventory entry {index} has missing or duplicate key")
            seen_inventory_keys.add(inventory_key)
            if runtime_kind != "JDBC":
                raise LabError(f"strict inventory entry {index} has unsupported runtimeKind {runtime_kind!r}")
            if not expected_product or not ownership or not credential_source:
                raise LabError(f"strict inventory entry {index} is missing provenance")
            if ownership not in {"TEST_OWNED", "FIXED_READ_ONLY", "PRIVATE_EXCLUDED"}:
                raise LabError(f"strict inventory entry {index} has invalid ownership {ownership!r}")
            if ownership == "PRIVATE_EXCLUDED":
                raise LabError(f"strict inventory entry {index} is private-excluded")
            try:
                has_endpoint = bool(str(entry.get("host") or "").strip()) and int(entry.get("port") or 0) > 0
            except (TypeError, ValueError) as exc:
                raise LabError(f"strict inventory entry {index} has invalid endpoint") from exc
            if not has_endpoint and not str(entry.get("url") or "").strip():
                raise LabError(f"strict inventory entry {index} has no endpoint")
            if write_fixture and credential_source == "none" and service_source != "embedded":
                raise LabError(f"strict inventory entry {index} has no credential source for writable fixture")

        payload = {
            k: v for k, v in entry.items()
            if k not in {
                "name", "environment", "key", "runtimeKind", "expectedProduct", "ownership",
                "serviceSource", "writeFixture", "credentialSource", "container", "authNote", "testNote",
            }
        }
        if not str(payload.get("host") or "").strip() and not payload.get("url"):
            raise LabError(f"database config entry {index} has no host")
        if payload.get("host"):
            try:
                if int(payload.get("port") or 0) <= 0:
                    raise ValueError
            except (TypeError, ValueError) as exc:
                raise LabError(f"database config entry {index} has invalid port") from exc

        metadata_database = str(payload.get("databaseName") or "") or None
        metadata_schema = str(payload.get("schemaName") or "") or None
        # H2 file URLs expose the active catalog through the connection; the
        # configured file path is not a JDBC catalog name for metadata calls.
        if key == "h2" and str(payload.get("url") or "").lower().startswith("jdbc:h2:file:"):
            metadata_database = None
        probe_sql = "SELECT 42 AS connection_probe"
        if metadata_schema is None:
            if key in {"h2"}:
                metadata_schema = "PUBLIC"
            elif key in {"cockroachdb", "kingbasees", "opengauss"}:
                metadata_schema = "public"
            elif key == "hive":
                metadata_schema = "default"
            elif key == "dm8":
                metadata_schema = metadata_database
        if key == "dm8":
            probe_sql = "SELECT 42 AS connection_probe FROM DUAL"
        cases.append(
            DatabaseCase(
                key,
                payload,
                probe_sql=probe_sql,
                metadata_database=metadata_database,
                metadata_schema=metadata_schema,
                feature_profile=TEST_SERVER_PROFILES[key],
                inventory_key=inventory_key,
                expected_product=expected_product,
                runtime_kind=runtime_kind,
                ownership=ownership,
                service_source=service_source,
                write_fixture=write_fixture,
            )
        )
    return cases


def build_local_cases(work_dir: str | os.PathLike[str] = "/tmp/magicdb-compat-20260805") -> list[DatabaseCase]:
    work = Path(work_dir)
    work.mkdir(parents=True, exist_ok=True)
    common = load_dotenv("~/.config/magic-db-ai/database-lab.env").get("DB_LAB_PASSWORD", "")
    opengauss_password = load_dotenv("~/.config/magic-db-ai/opengauss-lab.env").get("GS_USER_PASSWORD", "")
    kingbase_password = load_dotenv("~/.config/magic-db-ai/kingbase-lab.env").get("DB_PASSWORD", "")
    pg_user = container_env("postgresql-17.5", "POSTGRES_USER", "postgres")

    return [
        DatabaseCase("mysql", {"dbType": "MySQL", "host": "127.0.0.1", "port": 3306, "databaseName": "mysql", "username": "root", "password": container_env("mysql8", "MYSQL_ROOT_PASSWORD")}, metadata_database="mysql"),
        DatabaseCase("mariadb", {"dbType": "MariaDB", "host": "127.0.0.1", "port": 33306, "databaseName": "mysql", "username": "root", "password": container_env("mariadb", "MYSQL_ROOT_PASSWORD")}, metadata_database="mysql"),
        DatabaseCase("postgresql", {"dbType": "PostgreSQL", "host": "127.0.0.1", "port": 5432, "databaseName": pg_user, "username": pg_user, "password": container_env("postgresql-17.5", "POSTGRES_PASSWORD")}, metadata_database=pg_user, metadata_schema="public"),
        DatabaseCase("cockroachdb", {"dbType": "CockroachDB", "host": "127.0.0.1", "port": 26257, "databaseName": "magic_test", "username": "magic_test", "password": ""}, metadata_database="magic_test", metadata_schema="public"),
        DatabaseCase("opengauss", {"dbType": "openGauss", "host": "127.0.0.1", "port": 15432, "databaseName": "magic_test", "username": "magic_test", "password": opengauss_password}, metadata_database="magic_test", metadata_schema="public"),
        DatabaseCase("kingbasees", {"dbType": "KingbaseES", "driverKey": "kingbase-es", "host": "127.0.0.1", "port": 25433, "databaseName": "magic_test", "username": "magic_test", "password": kingbase_password}, metadata_database="magic_test", metadata_schema="public"),
        DatabaseCase("dm8", {"dbType": "DM", "driverKey": "dm", "host": "127.0.0.1", "port": 5237, "databaseName": "MAGIC_TEST", "username": "MAGIC_TEST", "password": common}, probe_sql="SELECT 42 AS connection_probe FROM DUAL", metadata_database="MAGIC_TEST", metadata_schema="MAGIC_TEST"),
        DatabaseCase("gbase8s", {"dbType": "GBase8s", "driverKey": "gbase8s", "host": "127.0.0.1", "port": 9088, "databaseName": "magic_test", "username": "gbasedbt", "password": common, "url": "jdbc:gbasedbt-sqli://127.0.0.1:9088/magic_test:INFORMIXSERVER=gbase01;CLIENT_LOCALE=zh_CN.utf8;DB_LOCALE=zh_CN.utf8;"}, probe_sql="SELECT FIRST 1 42 AS connection_probe FROM systables", metadata_database="magic_test"),
        DatabaseCase("tidb", {"dbType": "TiDB", "host": "127.0.0.1", "port": 4000, "databaseName": "magic_test", "username": "magic_test", "password": common}, metadata_database="magic_test"),
        DatabaseCase("oceanbase", {"dbType": "OceanBase", "host": "127.0.0.1", "port": 2882, "databaseName": "magic_test", "username": "magic_test@magic_test", "password": common}, metadata_database="magic_test"),
        DatabaseCase("starrocks", {"dbType": "StarRocks", "host": "127.0.0.1", "port": 9030, "databaseName": "magic_test", "username": "magic_test", "password": common}, metadata_database="magic_test"),
        DatabaseCase("clickhouse", {"dbType": "ClickHouse", "host": "127.0.0.1", "port": 18123, "databaseName": "default", "username": container_env("clickhouse", "CLICKHOUSE_USER", "default"), "password": container_env("clickhouse", "CLICKHOUSE_PASSWORD")}, metadata_database="default"),
        DatabaseCase("oracle", {"dbType": "Oracle", "host": "127.0.0.1", "port": 1521, "databaseName": "XE", "username": "SYSTEM", "password": container_env("oracle11g", "ORACLE_PASSWORD")}, probe_sql="SELECT 42 AS connection_probe FROM DUAL", metadata_schema="SYSTEM"),
        DatabaseCase("sqlserver", {"dbType": "SQL Server", "host": "127.0.0.1", "port": 1433, "databaseName": "master", "username": "SA", "password": container_env("mssql", "MSSQL_SA_PASSWORD"), "properties": json.dumps({"ssl": "false"})}, metadata_database="master", metadata_schema="dbo"),
        DatabaseCase("hive", {"dbType": "Hive", "driverKey": "hive", "host": "127.0.0.1", "port": 10000, "databaseName": "magic_test", "username": "hive", "password": ""}, metadata_database="magic_test", metadata_schema="default"),
        DatabaseCase("tdengine", {"dbType": "TDengine", "host": "127.0.0.1", "port": 6041, "databaseName": "magic_test", "username": "root", "password": "taosdata"}, metadata_database="magic_test"),
        DatabaseCase("sqlite", {"dbType": "SQLite", "host": "", "port": 0, "databaseName": str(work / "sqlite.db"), "username": "", "password": "", "url": f"jdbc:sqlite:{work / 'sqlite.db'}"}, required_metadata=frozenset({"version", "tables"})),
        DatabaseCase("h2", {"dbType": "H2", "host": "", "port": 0, "databaseName": str(work / "h2-probe"), "username": "sa", "password": "", "url": f"jdbc:h2:file:{work / 'h2-probe'};MODE=MYSQL"}, metadata_schema="PUBLIC", required_metadata=frozenset({"version", "schemas", "tables"})),
        DatabaseCase("duckdb", {"dbType": "DuckDB", "host": "", "port": 0, "databaseName": str(work / "duckdb-probe.db"), "username": "", "password": "", "url": f"jdbc:duckdb:{work / 'duckdb-probe.db'}"}, metadata_schema="main", required_metadata=frozenset({"version", "schemas", "tables"})),
    ]


def select_cases(cases: Sequence[DatabaseCase], selected: str | Iterable[str] | None) -> list[DatabaseCase]:
    if selected is None:
        result = list(cases)
        if not result:
            raise LabError("database selection produced an empty list")
        return result
    keys = {part.strip().lower() for part in selected.split(",")} if isinstance(selected, str) else {str(part).strip().lower() for part in selected}
    keys.discard("")
    if not keys:
        raise LabError("database selection produced an empty list")
    known = {case.key.lower() for case in cases}
    unknown = keys - known
    if unknown:
        raise LabError(f"database selection contains unknown case keys: {', '.join(sorted(unknown))}")
    result = [case for case in cases if case.key.lower() in keys]
    if not result:
        raise LabError("database selection produced an empty list")
    return result


def _probe_value(data: Any) -> Any:
    if not isinstance(data, list) or not data or not isinstance(data[0], dict):
        raise LabError("SQL probe returned no row")
    row = data[0]
    for key, value in row.items():
        if str(key).lower() == "connection_probe":
            return value
    if len(row) == 1:
        return next(iter(row.values()))
    raise LabError("SQL probe did not return connection_probe column")


def run_case(api: MagicDbApi, case: DatabaseCase, name_prefix: str = "compat-app") -> CaseResult:
    steps: list[StepResult] = []
    data_source_id: int | None = None
    payload = case.request_payload(name_prefix)

    def step(name: str, action) -> Any:
        started = time.monotonic()
        try:
            value = action()
            steps.append(StepResult(name, True, round(time.monotonic() - started, 3)))
            return value
        except Exception as exc:  # report all steps while keeping credentials out of output
            steps.append(StepResult(name, False, round(time.monotonic() - started, 3), f"{type(exc).__name__}: {exc}"))
            raise

    try:
        step("unsaved_connection", lambda: _require_true(api.post("/api/datasource/test", payload, timeout=150), "unsaved connection"))
        created = step("create", lambda: api.post("/api/datasource", payload, timeout=150))
        if not isinstance(created, dict) or not isinstance(created.get("id"), int):
            raise LabError("create did not return numeric data source id")
        data_source_id = created["id"]
        step("saved_connection", lambda: _require_true(api.post(f"/api/datasource/{data_source_id}/test", timeout=150), "saved connection"))
        step("detail", lambda: _require_detail(api.get(f"/api/datasource/{data_source_id}"), case))

        metadata_params: dict[str, Any] = {"dataSourceId": data_source_id}
        if case.metadata_database:
            metadata_params["databaseName"] = case.metadata_database
        if case.metadata_schema:
            metadata_params["schemaName"] = case.metadata_schema

        metadata_actions = {
            "version": lambda: _require_non_empty(api.get("/api/metadata/version", {"dataSourceId": data_source_id}), "version"),
            "databases": lambda: _require_list(api.get("/api/metadata/databases", {"dataSourceId": data_source_id}), "databases"),
            "schemas": lambda: _require_list(api.get("/api/metadata/schemas", {k: v for k, v in metadata_params.items() if k != "schemaName"}), "schemas"),
            "tables": lambda: _require_list(api.get("/api/metadata/tables", metadata_params), "tables"),
        }
        for name in ("version", "databases", "schemas", "tables"):
            if name in case.required_metadata:
                step(f"metadata_{name}", metadata_actions[name])

        sql_result = step(
            "sql_execute",
            lambda: api.post(
                "/api/sql/execute",
                {
                    "dataSourceId": data_source_id,
                    "databaseName": case.metadata_database or case.payload.get("databaseName"),
                    "schemaName": case.metadata_schema,
                    "sql": case.probe_sql,
                    "maxRows": 10,
                },
                timeout=150,
            ),
        )
        step("sql_assert", lambda: _require_probe(sql_result, case.probe_value))
        if case.feature_profile is not None:
            _run_database_features(api, case, data_source_id, steps)
    except Exception:
        pass
    finally:
        if data_source_id is not None:
            try:
                step("delete", lambda: api.delete(f"/api/datasource/{data_source_id}"))
            except Exception:
                pass
    return CaseResult(case.key, tuple(steps))


def run_matrix(api: MagicDbApi, cases: Sequence[DatabaseCase], name_prefix: str = "compat-app") -> list[CaseResult]:
    return [run_case(api, case, name_prefix=name_prefix) for case in cases]


def _run_database_features(
    api: MagicDbApi,
    case: DatabaseCase,
    data_source_id: int,
    steps: list[StepResult],
) -> None:
    """Run independent feature checks and always remove the generated table."""

    profile = case.feature_profile
    if profile is None:
        return
    table = f"mdb_{case.key[:8]}_{uuid.uuid4().hex[:8]}"
    sql_body = {
        "dataSourceId": data_source_id,
        "databaseName": case.metadata_database or case.payload.get("databaseName"),
        "schemaName": case.metadata_schema,
        "maxRows": 100,
    }

    def record(name: str, action: Callable[[], Any]) -> Any:
        started = time.monotonic()
        try:
            value = action()
            steps.append(StepResult(name, True, round(time.monotonic() - started, 3)))
            return value
        except Exception as exc:
            steps.append(
                StepResult(
                    name,
                    False,
                    round(time.monotonic() - started, 3),
                    f"{type(exc).__name__}: {exc}",
                )
            )
            return None

    def skip(name: str, reason: str) -> None:
        steps.append(StepResult(name, True, 0.0, f"SKIP: {reason}"))

    def execute(sql: str, **options: Any) -> Any:
        result = api.post(
            "/api/sql/execute",
            {**sql_body, "sql": sql, **options},
            timeout=180,
        )
        return _require_sql_success(result)

    record("capability_manifest", lambda: _require_capability_manifest(api, case, profile))
    created = record("feature_create_table", lambda: execute(_create_table_sql(profile, table)))
    if created is None:
        create_result = steps[-1]
        if (
            not profile.create_table_permission_expected
            and _is_create_table_permission_denied(create_result.detail)
        ):
            steps[-1] = StepResult(
                create_result.name,
                True,
                create_result.seconds,
                "BLOCKED: test account lacks CREATE TABLE permission; read-only fallback executed",
            )
            existing_table = record(
                "feature_readonly_table_discovery",
                lambda: _first_metadata_table(api, case, data_source_id),
            )
            record("feature_readonly_grants", lambda: execute("SHOW GRANTS"))
            if existing_table:
                quoted_table = _quote_readonly_table(profile, existing_table)
                record(
                    "feature_readonly_select",
                    lambda: _result_rows(execute(f"SELECT * FROM {quoted_table} LIMIT 10")),
                )
                record(
                    "feature_readonly_table_detail",
                    lambda: _require_existing_table_detail(
                        api, case, data_source_id, existing_table
                    ),
                )
                record(
                    "feature_readonly_ddl_export",
                    lambda: _require_table_ddl(
                        api, case, data_source_id, existing_table
                    ),
                )
            else:
                skip("feature_readonly_dependent_checks", "no readable existing table")
            record(
                "feature_invalid_sql",
                lambda: _require_sql_failure(
                    execute_raw(api, sql_body, f"SELECT * FROM {table}_missing")
                ),
            )
            return
        skip("feature_dependent_checks", "table creation failed")
        record("feature_invalid_sql", lambda: _require_sql_failure(execute_raw(api, sql_body, f"SELECT * FROM {table}_missing")))
        return

    try:
        record("feature_metadata_refresh", lambda: _evict_metadata_cache(api, data_source_id))
        record("feature_metadata_table_visible", lambda: _require_table_visible(api, case, data_source_id, table, True))
        record("feature_metadata_table_detail", lambda: _require_table_detail(api, case, data_source_id, table))
        if profile.supports_ddl_export:
            record("feature_ddl_export", lambda: _require_table_ddl(api, case, data_source_id, table))
        else:
            skip("feature_ddl_export", "profile declares DDL export unsupported")

        if profile.supports_table_data_edit:
            record("feature_insert", lambda: execute(_insert_sql(profile, table)))
            record("feature_select_types", lambda: _require_seed_rows(execute(_select_sql(table)), 3))
            record("feature_filter_order", lambda: _require_filter_order(execute(_filter_sql(table))))
            record("feature_pagination", lambda: _require_pagination(api, sql_body, _select_sql(table), 3))
            record("feature_update", lambda: _require_update(execute(f"UPDATE {table} SET name = 'updated' WHERE id = 2")))
            record("feature_update_assert", lambda: _require_single_value(execute(f"SELECT name FROM {table} WHERE id = 2"), "updated"))
            record("feature_delete", lambda: _require_update(execute(f"DELETE FROM {table} WHERE id = 3")))
            record("feature_delete_assert", lambda: _require_count(execute(f"SELECT COUNT(*) AS row_count FROM {table}"), 2))
            if profile.supports_transactions:
                record(
                    "feature_transaction_rollback",
                    lambda: _require_transaction_rollback(api, sql_body, profile, table),
                )
            else:
                skip("feature_transaction_rollback", "profile declares transactions unsupported")
        else:
            if profile.seeded_rows:
                record("feature_select_types", lambda: _require_seed_rows(execute(_select_sql(table)), profile.seeded_rows))
                record("feature_filter_order", lambda: _require_filter_order(execute(_filter_sql(table))))
                record(
                    "feature_pagination",
                    lambda: _require_pagination(api, sql_body, _select_sql(table), profile.seeded_rows),
                )
            else:
                record("feature_empty_select", lambda: _require_empty_rows(execute(f"SELECT * FROM {table}")))
                skip("feature_pagination", "profile has no rows and table data editing is unsupported")
            record(
                "feature_dml_rejected",
                lambda: _require_api_rejection(
                    api,
                    "/api/sql/execute",
                    {**sql_body, "sql": _single_insert_sql(profile, table, 99, "blocked")},
                ),
            )
            skip("feature_update", "profile declares table data editing unsupported")
            skip("feature_delete", "profile declares table data editing unsupported")
            skip("feature_transaction_rollback", "profile declares transactions unsupported")

        record(
            "feature_invalid_sql",
            lambda: _require_sql_failure(execute_raw(api, sql_body, f"SELECT * FROM {table}_missing")),
        )
    finally:
        record("feature_drop_table", lambda: execute(f"DROP TABLE {table}"))
        record("feature_cleanup_refresh", lambda: _evict_metadata_cache(api, data_source_id))
        record("feature_cleanup_verified", lambda: _require_table_visible(api, case, data_source_id, table, False))



def _is_create_table_permission_denied(detail: str) -> bool:
    text = detail.lower()
    return "create table privilege" in text or (
        "access denied" in text and "create table" in text
    )


def _first_metadata_table(
    api: MagicDbApi,
    case: DatabaseCase,
    data_source_id: int,
) -> str:
    tables = api.get("/api/metadata/tables", _metadata_params(case, data_source_id))
    if not isinstance(tables, list) or not tables:
        raise LabError("read-only fallback found no existing table")
    first = tables[0]
    if isinstance(first, str) and first.strip():
        return first.strip()
    if isinstance(first, dict):
        for key in ("name", "tableName"):
            value = first.get(key)
            if value not in (None, ""):
                return str(value)
    raise LabError("read-only fallback table metadata has no name")


def _quote_readonly_table(profile: DatabaseFeatureProfile, table: str) -> str:
    if profile.family in {"mysql", "starrocks"}:
        return "`" + table.replace("`", "``") + "`"
    return '"' + table.replace('"', '""') + '"'


def _require_existing_table_detail(
    api: MagicDbApi,
    case: DatabaseCase,
    data_source_id: int,
    table: str,
) -> dict[str, Any]:
    detail = api.get(
        "/api/metadata/table-detail",
        _metadata_params(case, data_source_id, table),
    )
    if not isinstance(detail, dict):
        raise LabError("existing table detail is not an object")
    columns = detail.get("columns")
    if not isinstance(columns, list) or not columns:
        raise LabError("existing table detail has no columns")
    return detail

def execute_raw(api: MagicDbApi, sql_body: Mapping[str, Any], sql: str, **options: Any) -> Any:
    return api.post("/api/sql/execute", {**sql_body, "sql": sql, **options}, timeout=180)


def _evict_metadata_cache(api: MagicDbApi, data_source_id: int) -> None:
    api.request("POST", "/api/metadata/cache/evict", params={"dataSourceId": data_source_id})


def _create_table_sql(profile: DatabaseFeatureProfile, table: str) -> str:
    common_columns = (
        "id INTEGER PRIMARY KEY, name VARCHAR(80) NOT NULL, note VARCHAR(80), "
        "amount DECIMAL(12,2), created_at TIMESTAMP"
    )
    if profile.family == "hive":
        return (
            f"CREATE TABLE {table} AS "
            "SELECT 1 AS id, 'alpha' AS name, CAST(NULL AS STRING) AS note, "
            "CAST(12.34 AS DECIMAL(12,2)) AS amount, CURRENT_TIMESTAMP AS created_at "
            "UNION ALL SELECT 2, '中文', 'second', CAST(0 AS DECIMAL(12,2)), CURRENT_TIMESTAMP "
            "UNION ALL SELECT 3, 'quote value', 'third', CAST(-7.5 AS DECIMAL(12,2)), CURRENT_TIMESTAMP"
        )
    if profile.family == "starrocks":
        return (
            f"CREATE TABLE {table} (id BIGINT NOT NULL, name VARCHAR(80) NOT NULL, "
            "note VARCHAR(80), amount DECIMAL(12,2), created_at DATETIME) "
            "PRIMARY KEY(id) DISTRIBUTED BY HASH(id) BUCKETS 1 "
            'PROPERTIES ("replication_num" = "1")'
        )
    if profile.family == "tdengine":
        return f"CREATE TABLE {table} (ts TIMESTAMP, id INT, name NCHAR(80), amount DOUBLE)"
    return f"CREATE TABLE {table} ({common_columns})"


def _insert_sql(profile: DatabaseFeatureProfile, table: str) -> str:
    return "; ".join(
        [
            _single_insert_sql(profile, table, 1, "alpha", note=None, amount="12.34"),
            _single_insert_sql(profile, table, 2, "中文", note="second", amount="0.00"),
            _single_insert_sql(profile, table, 3, "quote value", note="third", amount="-7.50"),
        ]
    )


def _single_insert_sql(
    profile: DatabaseFeatureProfile,
    table: str,
    row_id: int,
    name: str,
    *,
    note: str | None = "transaction",
    amount: str = "1.00",
) -> str:
    escaped_name = name.replace("'", "''")
    note_sql = "NULL" if note is None else "'" + note.replace("'", "''") + "'"
    if profile.family == "tdengine":
        return (
            f"INSERT INTO {table} (ts, id, name, amount) VALUES "
            f"(NOW, {row_id}, '{escaped_name}', {amount})"
        )
    return (
        f"INSERT INTO {table} (id, name, note, amount, created_at) VALUES "
        f"({row_id}, '{escaped_name}', {note_sql}, {amount}, '2026-08-21 10:00:00')"
    )


def _select_sql(table: str) -> str:
    return f"SELECT id, name, note, amount, created_at FROM {table} ORDER BY id"


def _filter_sql(table: str) -> str:
    return f"SELECT id, name FROM {table} WHERE id >= 2 ORDER BY id DESC"


def _require_true(value: Any, label: str) -> bool:
    if value is not True:
        raise LabError(f"{label} returned {value!r}")
    return True


def _require_non_empty(value: Any, label: str) -> Any:
    if value is None or value == "":
        raise LabError(f"{label} is empty")
    return value


def _require_list(value: Any, label: str) -> list[Any]:
    if not isinstance(value, list):
        raise LabError(f"{label} is not a list")
    return value


def _require_detail(detail: Any, case: DatabaseCase) -> dict[str, Any]:
    if not isinstance(detail, dict):
        raise LabError("data source detail is not an object")
    if detail.get("dbType") != case.payload.get("dbType"):
        raise LabError(f"detail dbType mismatch: {detail.get('dbType')!r}")
    if detail.get("password") not in (None, "", "******", "***REDACTED***"):
        raise LabError("data source detail exposed a password")
    return detail


def _require_probe(sql_result: Any, expected: int) -> None:
    if not isinstance(sql_result, dict) or sql_result.get("success") is not True:
        raise LabError("SQL execution was not successful")
    actual = _probe_value(sql_result.get("data"))
    try:
        numeric = int(actual)
    except (TypeError, ValueError) as exc:
        raise LabError(f"connection_probe is not numeric: {actual!r}") from exc
    if numeric != expected:
        raise LabError(f"connection_probe expected {expected}, got {numeric}")


def _require_sql_success(sql_result: Any) -> dict[str, Any]:
    if not isinstance(sql_result, dict):
        raise LabError("SQL execution result is not an object")
    if sql_result.get("success") is not True:
        message = str(sql_result.get("message") or "SQL execution failed")
        raise LabError(message[:300])
    return sql_result


def _require_sql_failure(sql_result: Any) -> dict[str, Any]:
    if not isinstance(sql_result, dict):
        raise LabError("failed SQL result is not an object")
    if sql_result.get("success") is not False or sql_result.get("hasErrors") is not True:
        raise LabError("invalid SQL was not reported as a failed execution")
    return sql_result


def _require_capability_manifest(
    api: MagicDbApi,
    case: DatabaseCase,
    profile: DatabaseFeatureProfile,
) -> dict[str, Any]:
    capability = api.get(f"/api/db-types/capabilities/{case.payload.get('dbType')}")
    if not isinstance(capability, dict) or capability.get("knownType") is not True:
        raise LabError("database capability manifest did not resolve the type")
    features = capability.get("features")
    if not isinstance(features, dict):
        raise LabError("database capability manifest has no features")
    expected = {
        "tableDataEdit": profile.supports_table_data_edit,
        "transactions": profile.supports_transactions,
        "ddl": True,
    }
    for name, supported in expected.items():
        item = features.get(name)
        if not isinstance(item, dict) or item.get("supported") is not supported:
            raise LabError(f"capability {name} expected {supported}")
    return capability


def _metadata_params(case: DatabaseCase, data_source_id: int, table: str | None = None) -> dict[str, Any]:
    params: dict[str, Any] = {"dataSourceId": data_source_id}
    if case.metadata_database:
        params["databaseName"] = case.metadata_database
    if case.metadata_schema:
        params["schemaName"] = case.metadata_schema
    if table:
        params["tableName"] = table
    return params


def _metadata_names(value: Any) -> set[str]:
    if not isinstance(value, list):
        raise LabError("metadata result is not a list")
    names: set[str] = set()
    for item in value:
        if isinstance(item, str):
            names.add(item.lower())
        elif isinstance(item, dict):
            for key in ("name", "tableName", "columnName"):
                if item.get(key) not in (None, ""):
                    names.add(str(item[key]).lower())
                    break
    return names


def _require_table_visible(
    api: MagicDbApi,
    case: DatabaseCase,
    data_source_id: int,
    table: str,
    visible: bool,
) -> None:
    tables = api.get("/api/metadata/tables", _metadata_params(case, data_source_id))
    found = table.lower() in _metadata_names(tables)
    if found is not visible:
        raise LabError(f"table visibility expected {visible}, got {found}")


def _require_table_detail(api: MagicDbApi, case: DatabaseCase, data_source_id: int, table: str) -> dict[str, Any]:
    detail = api.get("/api/metadata/table-detail", _metadata_params(case, data_source_id, table))
    if not isinstance(detail, dict):
        raise LabError("table detail is not an object")
    columns = detail.get("columns")
    names = _metadata_names(columns)
    expected = {"id", "name"}
    if case.feature_profile and case.feature_profile.family == "tdengine":
        expected.add("ts")
    if not expected.issubset(names):
        raise LabError(f"table detail missing columns: {sorted(expected - names)}")
    return detail


def _require_table_ddl(api: MagicDbApi, case: DatabaseCase, data_source_id: int, table: str) -> str:
    ddl = api.get("/api/metadata/ddl/table", _metadata_params(case, data_source_id, table))
    text = str(ddl or "").strip()
    if not text or "create" not in text.lower() or table.lower() not in text.lower():
        raise LabError("table DDL export is empty or does not identify the generated table")
    return text


def _result_rows(sql_result: Any) -> list[dict[str, Any]]:
    result = _require_sql_success(sql_result)
    rows = result.get("data")
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise LabError("SQL result rows are not a list of objects")
    return rows


def _row_value(row: Mapping[str, Any], name: str) -> Any:
    for key, value in row.items():
        if str(key).lower() == name.lower():
            return value
    raise LabError(f"SQL result does not contain column {name}")


def _require_seed_rows(sql_result: Any, expected: int) -> None:
    rows = _result_rows(sql_result)
    if len(rows) != expected:
        raise LabError(f"expected {expected} seeded rows, got {len(rows)}")
    ids = [int(_row_value(row, "id")) for row in rows]
    if ids != list(range(1, expected + 1)):
        raise LabError(f"seeded row ids are not ordered: {ids}")
    if expected >= 2 and str(_row_value(rows[1], "name")) != "中文":
        raise LabError("Unicode text did not round-trip")
    if expected >= 1 and _row_value(rows[0], "note") is not None:
        raise LabError("NULL value did not round-trip")


def _require_filter_order(sql_result: Any) -> None:
    rows = _result_rows(sql_result)
    ids = [int(_row_value(row, "id")) for row in rows]
    if ids != [3, 2]:
        raise LabError(f"filter/order expected [3, 2], got {ids}")


def _require_pagination(
    api: MagicDbApi,
    sql_body: Mapping[str, Any],
    sql: str,
    expected_total: int,
) -> None:
    page = _require_sql_success(
        api.post(
            "/api/sql/execute/select",
            {**sql_body, "sql": sql, "offset": 0, "limit": 2, "includeTotal": True},
            timeout=180,
        )
    )
    if len(_result_rows(page)) != min(2, expected_total):
        raise LabError("pagination did not return the requested page size")
    if int(page.get("totalRows") or -1) != expected_total or page.get("totalState") != "exact":
        raise LabError(
            f"pagination total expected ({expected_total}, exact), got "
            f"({page.get('totalRows')}, {page.get('totalState')})"
        )
    count = api.post("/api/sql/count", {**sql_body, "sql": sql}, timeout=180)
    if not isinstance(count, dict) or int(count.get("totalRows") or -1) != expected_total:
        raise LabError("independent SQL count did not return the exact total")


def _require_update(sql_result: Any) -> None:
    result = _require_sql_success(sql_result)
    if int(result.get("updateCount") or 0) < 1:
        raise LabError("DML did not report an affected row")


def _require_single_value(sql_result: Any, expected: Any) -> None:
    rows = _result_rows(sql_result)
    if len(rows) != 1 or len(rows[0]) != 1:
        raise LabError("single-value query did not return one cell")
    actual = next(iter(rows[0].values()))
    if actual != expected:
        raise LabError(f"single-value query expected {expected!r}, got {actual!r}")


def _require_count(sql_result: Any, expected: int) -> None:
    rows = _result_rows(sql_result)
    if len(rows) != 1 or int(_row_value(rows[0], "row_count")) != expected:
        raise LabError(f"row count expected {expected}")


def _require_empty_rows(sql_result: Any) -> None:
    rows = _result_rows(sql_result)
    if rows:
        raise LabError(f"expected an empty table, got {len(rows)} rows")


def _require_transaction_rollback(
    api: MagicDbApi,
    sql_body: Mapping[str, Any],
    profile: DatabaseFeatureProfile,
    table: str,
) -> None:
    missing = f"{table}_missing"
    batch = "; ".join(
        [
            _single_insert_sql(profile, table, 99, "rollback"),
            f"INSERT INTO {missing} (id) VALUES (1)",
        ]
    )
    failed = execute_raw(api, sql_body, batch, transactional=True, stopOnError=True)
    _require_sql_failure(failed)
    first = (failed.get("batchItems") or [{}])[0]
    if not isinstance(first, dict) or "回滚" not in str(first.get("message") or ""):
        raise LabError("transaction failure did not mark the successful statement as rolled back")
    verify = execute_raw(api, sql_body, f"SELECT COUNT(*) AS row_count FROM {table} WHERE id = 99")
    _require_count(verify, 0)


def _require_api_rejection(
    api: MagicDbApi,
    path: str,
    body: Mapping[str, Any],
) -> None:
    try:
        api.post(path, body, timeout=180)
    except LabError:
        return
    raise LabError("unsupported operation was accepted by the public API")
