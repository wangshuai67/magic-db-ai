"""Config-driven smoke runner for the six test-server native services.

Only the local MagicDB REST API is called directly. Remote service operations are
limited to connection probes and read-only metadata endpoints.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import socket
import sys
import time
import uuid
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Mapping, MutableMapping, Sequence
from urllib.parse import quote

import requests

from tests.database_compat.native_lab import NativeApi, NativeLabError


REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CONFIG = REPO_ROOT / "config" / "datasources.test-server.json"
DEFAULT_ENV_FILE = REPO_ROOT / "config" / "python-office.env.example"
DEFAULT_OUTPUT = REPO_ROOT / ".tmp" / "native-test-server-results.json"
TCP_PREFLIGHT_TIMEOUT_SECONDS = 1.0

SERVICE_SPECS = {
    "qdrant": ("Qdrant", "QDRANT", "vector"),
    "milvus": ("Milvus", "MILVUS", "vector"),
    "weaviate": ("Weaviate", "WEAVIATE", "vector"),
    "chromadb": ("ChromaDB", "CHROMA", "vector"),
    "pulsar": ("Apache Pulsar", "PULSAR", "pulsar"),
    "rocketmq": ("Apache RocketMQ", "ROCKETMQ", "rocketmq"),
}
SERVICE_ORDER = tuple(SERVICE_SPECS)
DISPLAY_TO_KEY = {spec[0].lower(): key for key, spec in SERVICE_SPECS.items()}
PLACEHOLDER_RE = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}")
ENV_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
SECRET_KEY_RE = re.compile(
    r"(?:password|passwd|pwd|token|api.?key|authorization|secret|credential|access.?key)",
    re.IGNORECASE,
)
TEXT_SECRET_RE = re.compile(
    r"(?i)(\b(?:password|passwd|pwd|token|api[-_ ]?key|authorization|secret|credential|access[-_ ]?key)"
    r"\b[\"']?\s*[:=]\s*)(?:Bearer\s+)?(?:[\"'][^\"']*[\"']|[^\s,;&}]+)"
)
BEARER_RE = re.compile(r"(?i)\bBearer\s+[^\s,;&}]+")
URI_PASSWORD_RE = re.compile(r"(://[^:/@\s]+:)([^@/\s]+)(@)")


class RunnerError(RuntimeError):
    """Base error for inventory and runner contract failures."""


class UnresolvedPlaceholder(RunnerError):
    """Raised when a required environment placeholder has no value."""


@dataclass(frozen=True)
class NativeService:
    key: str
    display_name: str
    db_type: str
    family: str
    config: Mapping[str, Any]


@dataclass(frozen=True)
class Evidence:
    step: str
    status: str
    api: str
    seconds: float
    detail: str = ""


@dataclass(frozen=True)
class ServiceResult:
    service: str
    dbType: str
    status: str
    evidence: tuple[Evidence, ...]


STAGE_NAMES = (
    "CONFIG", "DRIVER", "TCP", "IDENTITY", "CONNECT",
    "METADATA", "QUERY", "WRITE", "UI", "CLEANUP",
)


class BlockingApiError(RunnerError):
    """The local MagicDB API could not be reached."""


def parse_env_value(raw_value: str) -> str:
    value = raw_value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
        return value[1:-1]
    for index, char in enumerate(value):
        if char == "#" and index > 0 and value[index - 1].isspace():
            return value[:index].rstrip()
    return value


def load_env_overlay(path: str | Path, environ: MutableMapping[str, str]) -> frozenset[str]:
    """Load a simple KEY=VALUE overlay without replacing process values."""
    source = Path(path).expanduser()
    loaded: set[str] = set()
    with source.open("r", encoding="utf-8-sig") as stream:
        for line_number, raw_line in enumerate(stream, 1):
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("export "):
                line = line[7:].lstrip()
            if "=" not in line:
                raise RunnerError(f"env overlay line {line_number} is missing '='")
            key, raw_value = line.split("=", 1)
            key = key.strip()
            if not ENV_KEY_RE.fullmatch(key):
                raise RunnerError(f"env overlay line {line_number} has an invalid variable name")
            environ.setdefault(key, parse_env_value(raw_value))
            loaded.add(key)
    return frozenset(loaded)


def resolve_placeholders(value: Any, environ: Mapping[str, str]) -> Any:
    """Resolve ${VAR} recursively while never exposing the resolved value in errors."""
    if isinstance(value, dict):
        return {key: resolve_placeholders(item, environ) for key, item in value.items()}
    if isinstance(value, list):
        return [resolve_placeholders(item, environ) for item in value]
    if not isinstance(value, str):
        return value

    missing: set[str] = set()

    def replace(match: re.Match[str]) -> str:
        name = match.group(1)
        if name not in environ:
            missing.add(name)
            return match.group(0)
        return environ[name]

    resolved = PLACEHOLDER_RE.sub(replace, value)
    if missing:
        raise UnresolvedPlaceholder("unresolved environment variables: " + ", ".join(sorted(missing)))
    return resolved


def load_inventory(path: str | Path, environ: Mapping[str, str]) -> list[NativeService]:
    source = Path(path).expanduser()
    try:
        document = json.loads(source.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise RunnerError(f"native inventory does not exist: {source}") from exc
    except json.JSONDecodeError as exc:
        raise RunnerError(f"native inventory is not valid JSON: {source}") from exc

    entries = document.get("nativeServices") if isinstance(document, dict) else None
    if not isinstance(entries, list):
        raise RunnerError("native inventory must contain a nativeServices array")

    found: dict[str, NativeService] = {}
    for index, raw_entry in enumerate(entries):
        if not isinstance(raw_entry, dict):
            raise RunnerError(f"nativeServices entry {index} is not an object")
        display_name = str(raw_entry.get("dbType") or "").strip()
        key = DISPLAY_TO_KEY.get(display_name.lower())
        if key is None:
            raise RunnerError(f"unsupported native service dbType: {display_name or '<empty>'}")
        if key in found:
            raise RunnerError(f"duplicate native service dbType: {display_name}")
        entry = resolve_placeholders(raw_entry, environ)
        host = str(entry.get("host") or "").strip()
        try:
            port = int(entry.get("port"))
        except (TypeError, ValueError) as exc:
            raise RunnerError(f"native service {display_name} has an invalid port") from exc
        if not host or port <= 0:
            raise RunnerError(f"native service {display_name} has an invalid endpoint")
        _, db_type, family = SERVICE_SPECS[key]
        found[key] = NativeService(key, display_name, db_type, family, entry)

    missing = [key for key in SERVICE_ORDER if key not in found]
    if missing:
        raise RunnerError("native inventory is missing services: " + ", ".join(missing))
    return [found[key] for key in SERVICE_ORDER]


def redact(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {
            key: "***" if SECRET_KEY_RE.search(str(key)) else redact(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [redact(item) for item in value]
    if isinstance(value, tuple):
        return tuple(redact(item) for item in value)
    if isinstance(value, str):
        text = URI_PASSWORD_RE.sub(r"\1***\3", value)
        text = TEXT_SECRET_RE.sub(r"\1***", text)
        return BEARER_RE.sub("Bearer ***", text)
    return value


def select_services(services: Sequence[NativeService], only: Sequence[str] | None) -> list[NativeService]:
    if not only:
        return list(services)
    selected: list[str] = []
    for raw in only:
        for item in raw.split(","):
            key = item.strip().lower().replace("-", "")
            aliases = {"chroma": "chromadb", "apachepulsar": "pulsar", "apacherocketmq": "rocketmq"}
            key = aliases.get(key, key)
            if key and key not in selected:
                selected.append(key)
    unknown = [key for key in selected if key not in SERVICE_SPECS]
    if unknown:
        raise RunnerError("unknown --only services: " + ", ".join(unknown))
    by_key = {service.key: service for service in services}
    return [by_key[key] for key in selected]


def service_payload(service: NativeService) -> dict[str, Any]:
    config = service.config
    host = str(config["host"])
    port = int(config["port"])
    properties: dict[str, Any] = {"allowWrite": False}
    payload: dict[str, Any] = {
        "name": f"native-test-server-{service.key}-{uuid.uuid4().hex[:8]}",
        "dbType": service.db_type,
        "host": host,
        "port": port,
        "databaseName": "",
        "environment": "TEST",
        "username": str(config.get("username") or ""),
        "password": str(config.get("password") or ""),
    }
    if service.family == "pulsar":
        try:
            admin_port = int(config.get("adminPort") or port)
        except (TypeError, ValueError) as exc:
            raise RunnerError("Apache Pulsar has an invalid adminPort") from exc
        admin_url = str(config.get("adminUrl") or f"http://{host}:{admin_port}")
        payload["port"] = admin_port
        payload["url"] = admin_url
        properties["adminUrl"] = admin_url
    elif service.family == "rocketmq":
        properties["nameServers"] = str(config.get("nameServers") or f"{host}:{port}")
    payload["properties"] = json.dumps(properties, ensure_ascii=False, separators=(",", ":"))
    return payload


def test_connection_path(service: NativeService) -> str:
    return f"/api/{service.family}/test-connection"


def _api_call(operation: Callable[[], Any]) -> Any:
    try:
        return operation()
    except (requests.ConnectionError, requests.Timeout, ConnectionError, TimeoutError, OSError) as exc:
        raise BlockingApiError(f"local MagicDB API unavailable: {type(exc).__name__}") from exc


def _step(api_path: str, operation: Callable[[], Any]) -> tuple[Any, Evidence]:
    started = time.monotonic()
    try:
        value = _api_call(operation)
    except BlockingApiError as exc:
        return None, Evidence(api_path.rsplit("/", 1)[-1], "BLOCKED", api_path,
                              round(time.monotonic() - started, 3), str(redact(exc)))
    except Exception as exc:
        detail = f"{type(exc).__name__}: {redact(str(exc))}"[:500]
        return None, Evidence(api_path.rsplit("/", 1)[-1], "FAIL", api_path,
                              round(time.monotonic() - started, 3), detail)
    return value, Evidence(api_path.rsplit("/", 1)[-1], "PASS", api_path,
                           round(time.monotonic() - started, 3))


def _metadata_calls(service: NativeService, data_source_id: int) -> list[tuple[str, Mapping[str, Any]]]:
    body = {"dataSourceId": data_source_id}
    if service.family == "vector":
        return [("/api/vector/collections", body)]
    if service.family == "rocketmq":
        return [
            ("/api/rocketmq/topics", {**body, "limit": 200}),
            ("/api/rocketmq/consumer-groups", body),
        ]
    return [
        ("/api/pulsar/clusters", body),
        ("/api/pulsar/tenants", body),
    ]


def _list_field(value: Any, *names: str) -> list[Any]:
    if isinstance(value, list):
        return value
    if isinstance(value, dict):
        for name in names:
            candidate = value.get(name)
            if isinstance(candidate, list):
                return candidate
    return []


def tcp_port_reachable(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=TCP_PREFLIGHT_TIMEOUT_SECONDS):
            return True
    except (OSError, TimeoutError):
        return False


def _preflight_endpoints(service: NativeService) -> tuple[tuple[str, int], ...]:
    host = str(service.config["host"])
    ports = [int(service.config["port"])]
    if service.family == "pulsar":
        ports.append(int(service.config.get("adminPort") or ports[0]))
    return tuple((host, port) for port in dict.fromkeys(ports))


def _probe_endpoint(tcp_probe: Callable[[str, int], bool], host: str, port: int) -> bool:
    try:
        return tcp_probe(host, port)
    except (OSError, TimeoutError):
        return False


def _residual_datasource_ids(api: NativeApi, data_source_id: int) -> tuple[bool, str]:
    """Verify local datasource cleanup without inspecting remote service state."""
    try:
        remaining = api.get("/api/datasource/list")
    except Exception as exc:
        return False, f"local datasource residual check failed: {redact(str(exc))}"
    if not isinstance(remaining, list):
        return False, "local datasource residual check returned non-list"
    ids = {
        int(item["id"])
        for item in remaining
        if isinstance(item, Mapping) and item.get("id") is not None
    }
    return data_source_id not in ids, (
        "no local datasource residue"
        if data_source_id not in ids
        else f"local datasource {data_source_id} still present"
    )


def run_service(
    api: NativeApi,
    service: NativeService,
    *,
    tcp_probe: Callable[[str, int], bool] = tcp_port_reachable,
) -> ServiceResult:
    evidence: list[Evidence] = []
    payload = service_payload(service)
    connection_path = test_connection_path(service)
    connected, connection = _step(connection_path, lambda: api.post(connection_path, payload))
    evidence.append(connection)
    if connection.status == "BLOCKED":
        return ServiceResult(service.key, service.db_type, "BLOCKED", tuple(evidence))
    if connection.status != "PASS" or connected is not True:
        status = "FAIL"
        if connection.status == "PASS":
            detail = "connection probe returned false"
            if connected is False:
                unreachable = [
                    (host, port)
                    for host, port in _preflight_endpoints(service)
                    if not _probe_endpoint(tcp_probe, host, port)
                ]
                if unreachable:
                    status = "BLOCKED"
                    endpoints = ", ".join(f"{host}:{port}" for host, port in unreachable)
                    detail += f"; TCP preflight unreachable: {endpoints}"
            evidence[-1] = Evidence(connection.step, status, connection.api, connection.seconds, detail)
        return ServiceResult(service.key, service.db_type, status, tuple(evidence))

    created, create_step = _step("/api/datasource", lambda: api.post("/api/datasource", payload))
    evidence.append(Evidence("local-datasource-create", create_step.status, create_step.api,
                             create_step.seconds, create_step.detail))
    if create_step.status != "PASS" or not isinstance(created, dict) or created.get("id") is None:
        if create_step.status == "PASS":
            evidence[-1] = Evidence("local-datasource-create", "FAIL", "/api/datasource",
                                    create_step.seconds, "response has no datasource id")
        return ServiceResult(service.key, service.db_type, "PARTIAL", tuple(evidence))

    data_source_id = int(created["id"])
    try:
        metadata_values: dict[str, Any] = {}
        for path, body in _metadata_calls(service, data_source_id):
            value, item = _step(path, lambda path=path, body=body: api.post(path, body))
            evidence.append(item)
            metadata_values[path] = value

        if service.family == "pulsar":
            tenants = _list_field(metadata_values.get("/api/pulsar/tenants"), "tenants")
            if tenants:
                tenant = str(tenants[0])
                path = f"/api/pulsar/namespaces?tenant={quote(tenant, safe='')}"
                namespaces_value, item = _step(path, lambda: api.post(path, {"dataSourceId": data_source_id}))
                evidence.append(item)
                namespaces = _list_field(namespaces_value, "namespaces")
                if item.status == "PASS" and namespaces:
                    namespace = str(namespaces[0]).rsplit("/", 1)[-1]
                    topics_body = {
                        "dataSourceId": data_source_id,
                        "tenant": tenant,
                        "namespace": namespace,
                        "limit": 100,
                    }
                    topics_path = "/api/pulsar/topics"
                    _, item = _step(topics_path, lambda: api.post(topics_path, topics_body))
                    evidence.append(item)
    finally:
        _, cleanup = _step(f"/api/datasource/{data_source_id}",
                           lambda: api.delete(f"/api/datasource/{data_source_id}"))
        evidence.append(Evidence("local-datasource-delete", cleanup.status, cleanup.api,
                                 cleanup.seconds, cleanup.detail))
        if cleanup.status == "PASS":
            residual_free, detail = _residual_datasource_ids(api, data_source_id)
            evidence.append(Evidence(
                "local-datasource-residual-check",
                "PASS" if residual_free else "FAIL",
                "/api/datasource/list",
                0.0,
                detail,
            ))

    status = "PASS" if all(item.status == "PASS" for item in evidence) else "PARTIAL"
    return ServiceResult(service.key, service.db_type, status, tuple(evidence))


def run_services(
    api: NativeApi,
    services: Sequence[NativeService],
    *,
    tcp_probe: Callable[[str, int], bool] = tcp_port_reachable,
) -> list[ServiceResult]:
    return [run_service(api, service, tcp_probe=tcp_probe) for service in services]


def normalize_stages(result: ServiceResult) -> dict[str, str]:
    """Map the read-only Native producer onto the canonical ten stages."""
    stages = dict.fromkeys(STAGE_NAMES, "NA")
    stages.update(CONFIG="PASS", DRIVER="NA", WRITE="NA", UI="NA")
    connection = result.evidence[0] if result.evidence else None
    if connection is None:
        stages.update(TCP="NOT_RUN", IDENTITY="NOT_RUN", CONNECT="NOT_RUN",
                      METADATA="NOT_RUN", QUERY="NOT_RUN", CLEANUP="NOT_RUN")
        return stages

    stages["TCP"] = "BLOCKED" if connection.status == "BLOCKED" else "PASS"
    stages["IDENTITY"] = connection.status
    stages["CONNECT"] = connection.status
    if connection.status != "PASS":
        blocked = "BLOCKED" if connection.status == "BLOCKED" else "NOT_RUN"
        stages.update(METADATA=blocked, QUERY=blocked, CLEANUP="NA")
        return stages

    metadata = [
        item for item in result.evidence
        if item.step not in {"test-connection", "local-datasource-create", "local-datasource-delete"}
    ]
    stages["METADATA"] = (
        "FAIL" if any(item.status == "FAIL" for item in metadata)
        else "BLOCKED" if any(item.status == "BLOCKED" for item in metadata)
        else "PASS" if metadata
        else "NOT_RUN"
    )
    stages["QUERY"] = stages["METADATA"]
    cleanup = next((item for item in result.evidence if item.step == "local-datasource-residual-check"), None)
    if cleanup is None:
        cleanup = next((item for item in result.evidence if item.step == "local-datasource-delete"), None)
    stages["CLEANUP"] = cleanup.status if cleanup else "NOT_RUN"
    return stages


def report_payload(results: Sequence[ServiceResult]) -> dict[str, Any]:
    counts = {status: 0 for status in ("PASS", "PARTIAL", "FAIL", "BLOCKED")}
    for result in results:
        counts[result.status] += 1
    return {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "mode": "local-magicdb-read-only-native-smoke",
        "summary": {"total": len(results), **counts},
        "services": [
            {**asdict(result), "verificationProfile": "NATIVE_READ_ONLY",
             "stageResults": normalize_stages(result)}
            for result in results
        ],
    }


def write_report(path: str | Path, results: Sequence[ServiceResult]) -> None:
    target = Path(path).expanduser()
    target.parent.mkdir(parents=True, exist_ok=True)
    safe = redact(report_payload(results))
    target.write_text(json.dumps(safe, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def exit_code(results: Sequence[ServiceResult]) -> int:
    return 0 if results and all(result.status == "PASS" for result in results) else 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Validate six config-driven native services through local MagicDB")
    parser.add_argument("--auto", action="store_true",
                        help="load the configured/default office env overlay without prompts")
    parser.add_argument("--only", action="append",
                        help="comma-separated service keys (qdrant,milvus,weaviate,chromadb,pulsar,rocketmq)")
    parser.add_argument("--output", default=str(DEFAULT_OUTPUT), help="structured JSON report path")
    parser.add_argument("--config", default=None, help="native inventory JSON path")
    parser.add_argument("--base-url", default=None, help="local MagicDB API base URL")
    return parser


def main(
    argv: Sequence[str] | None = None,
    *,
    api_factory: Callable[[str], NativeApi] = NativeApi,
    environ: MutableMapping[str, str] | None = None,
    tcp_probe: Callable[[str, int], bool] = tcp_port_reachable,
) -> int:
    args = build_parser().parse_args(argv)
    env = os.environ if environ is None else environ
    output = Path(args.output)
    try:
        if args.auto:
            env_file = Path(env.get("MAGIC_TEST_CONFIG_FILE") or DEFAULT_ENV_FILE)
            load_env_overlay(env_file, env)
        config_path = args.config or env.get("MAGIC_TEST_SERVER_DATABASES_FILE") or DEFAULT_CONFIG
        services = select_services(load_inventory(config_path, env), args.only)
        base_url = args.base_url or env.get("MAGIC_TEST_BASE_URL") or "http://127.0.0.1:18080"
        results = run_services(api_factory(str(base_url)), services, tcp_probe=tcp_probe)
        write_report(output, results)
    except (RunnerError, NativeLabError, ValueError) as exc:
        safe_message = str(redact(exc))[:500]
        failure = ServiceResult("runner", "NATIVE", "FAIL", (
            Evidence("configuration", "FAIL", "local", 0.0, safe_message),
        ))
        write_report(output, [failure])
        print(f"[FAIL] runner: {safe_message}", file=sys.stderr)
        return 2

    for result in results:
        print(f"[{result.status}] {result.service}")
        for item in result.evidence:
            detail = f" - {redact(item.detail)}" if item.detail else ""
            print(f"  {item.status} {item.api} ({item.seconds:.3f}s){detail}")
    print(f"JSON: {output}")
    return exit_code(results)


if __name__ == "__main__":
    raise SystemExit(main())
