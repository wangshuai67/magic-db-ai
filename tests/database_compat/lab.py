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
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence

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
    return {
        key: "***REDACTED***" if key in SECRET_FIELDS and value not in (None, "") else value
        for key, value in payload.items()
    }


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
        return list(cases)
    keys = {part.strip().lower() for part in selected.split(",")} if isinstance(selected, str) else {str(part).strip().lower() for part in selected}
    return [case for case in cases if case.key.lower() in keys]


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
