"""Real application-level compatibility lab for native databases and middleware.

The runner calls MagicDB's public REST APIs, not vendor clients, so a PASS proves
that the product connection model and feature endpoint work together. Vendor
management tools are used only to create fixtures that MagicDB cannot create
itself (RabbitMQ queue binding and ZooKeeper node).
"""
from __future__ import annotations

import json
import re
import time
import uuid
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence
from urllib.parse import quote

import requests


SECRET_KEYS = {"password", "token", "secret", "authorization", "apiKey"}


class NativeLabError(AssertionError):
    """Raised when a native product endpoint violates the lab contract."""


@dataclass(frozen=True)
class NativeStepResult:
    case: str
    step: str
    status: str
    seconds: float
    detail: str = ""


@dataclass(frozen=True)
class NativeCaseResult:
    case: str
    steps: tuple[NativeStepResult, ...]
    inventory_key: str | None = None
    expected_product: str | None = None
    expected_version: str | None = None

    @property
    def status(self) -> str:
        if not self.steps or any(step.status == "FAIL" for step in self.steps):
            return "FAIL"
        if any(step.status == "BLOCKED" for step in self.steps):
            return "PASS_WITH_BLOCKED"
        return "PASS"

    @property
    def ok(self) -> bool:
        return self.status == "PASS"


@dataclass(frozen=True)
class NativeInventoryCase:
    case: str
    inventory_key: str
    db_type: str
    expected_product: str
    expected_version: str | None
    ownership: str | None
    write_fixture: bool
    service_source: str
    config: Mapping[str, Any]

    @property
    def can_write_fixture(self) -> bool:
        return self.ownership == "TEST_OWNED" and self.write_fixture


DEEP_NATIVE_SPECS = {
    "REDIS": "redis",
    "MONGODB_NATIVE": "mongodb-native",
    "KAFKA": "kafka",
    "RABBITMQ": "rabbitmq",
    "ZOOKEEPER": "zookeeper",
}
OTHER_NATIVE_TYPES = {
    "QDRANT", "MILVUS", "WEAVIATE", "CHROMA", "CHROMADB",
    "PULSAR", "APACHE_PULSAR", "ROCKETMQ", "APACHE_ROCKETMQ",
}
VALID_OWNERSHIP = {"TEST_OWNED", "FIXED_READ_ONLY", "PRIVATE_EXCLUDED"}


def redact(value: Any) -> Any:
    """Return a report-safe copy without connection secrets."""
    if isinstance(value, Mapping):
        return {
            key: ("***" if key.lower() in {item.lower() for item in SECRET_KEYS} else redact(item))
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [redact(item) for item in value]
    if isinstance(value, tuple):
        return tuple(redact(item) for item in value)
    if isinstance(value, str):
        value = re.sub(r"(?i)(password|token|secret|api[_-]?key)=([^&\s]+)", r"\1=***", value)
        value = re.sub(r"(?i)bearer\s+[A-Za-z0-9._~+/-]+=*", "Bearer ***", value)
    return value


def load_native_inventory(
    path: str | Path,
    environ: Mapping[str, str],
) -> dict[str, NativeInventoryCase]:
    """Load strict deep-Native entries without inferring write authorization."""
    from tests.native_test_server_runner import RunnerError, resolve_placeholders

    source = Path(path).expanduser()
    try:
        document = json.loads(source.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError) as exc:
        raise NativeLabError(f"native inventory is unavailable or invalid: {source}") from exc
    if not isinstance(document, dict) or document.get("inventoryMode") != "strict":
        raise NativeLabError("native deep lab requires inventoryMode=strict")
    native_entries = document.get("nativeServices")
    if not isinstance(native_entries, list):
        raise NativeLabError("strict native inventory must contain nativeServices")
    database_entries = document.get("databases", [])
    if not isinstance(database_entries, list):
        raise NativeLabError("strict native inventory databases must be an array")

    entries = [("nativeServices", index, entry) for index, entry in enumerate(native_entries)]
    for index, raw_entry in enumerate(database_entries):
        if not isinstance(raw_entry, dict):
            raise NativeLabError(f"databases entry {index} is not an object")
        raw_db_type = str(raw_entry.get("dbType") or "").strip()
        normalized_db_type = raw_db_type.upper().replace("-", "_").replace(" ", "_")
        if normalized_db_type == "MONGODB":
            raise NativeLabError("deprecated MongoDB alias MONGODB is not allowed in strict native inventory")
        if normalized_db_type == "MONGODB_NATIVE":
            entries.append(("databases", index, raw_entry))

    cases: dict[str, NativeInventoryCase] = {}
    inventory_keys: set[str] = set()
    db_types: set[str] = set()
    for section, index, raw_entry in entries:
        if not isinstance(raw_entry, dict):
            raise NativeLabError(f"{section} entry {index} is not an object")
        try:
            entry = resolve_placeholders(raw_entry, environ)
        except RunnerError as exc:
            raise NativeLabError(str(exc)) from exc
        db_type = str(entry.get("dbType") or "").strip().upper().replace("-", "_").replace(" ", "_")
        if db_type == "MONGODB":
            raise NativeLabError("deprecated MongoDB alias MONGODB is not allowed in strict native inventory")
        case = DEEP_NATIVE_SPECS.get(db_type)
        if case is None:
            if db_type in OTHER_NATIVE_TYPES:
                continue
            raise NativeLabError(f"unsupported native service dbType: {entry.get('dbType') or '<empty>'}")
        from_databases = section == "databases"
        canonical_mongodb = from_databases and db_type == "MONGODB_NATIVE"
        inventory_key = str(entry.get("key") or (entry.get("name") if from_databases else "") or "").strip()
        runtime_kind = str(entry.get("runtimeKind") or ("NATIVE" if from_databases else "")).strip().upper()
        expected_product = str(entry.get("expectedProduct") or ("MongoDB" if from_databases else "")).strip()
        expected_version = str(entry.get("expectedVersion") or "").strip() or None
        ownership = str(entry.get("ownership") or "").strip().upper() or None
        credential_source = str(entry.get("credentialSource") or "").strip()
        service_source = str(entry.get("serviceSource") or "").strip()
        write_fixture = entry.get("writeFixture") is True
        if not inventory_key:
            raise NativeLabError(f"strict native entry {index} is missing key")
        if inventory_key in inventory_keys:
            raise NativeLabError(f"duplicate native inventory key: {inventory_key}")
        if db_type in db_types:
            raise NativeLabError(f"duplicate native service dbType: {db_type}")
        if runtime_kind != "NATIVE":
            raise NativeLabError(f"native service {inventory_key} has invalid runtimeKind")
        if not expected_product:
            raise NativeLabError(f"native service {inventory_key} is missing expectedProduct")
        if ownership is not None and ownership not in VALID_OWNERSHIP:
            raise NativeLabError(f"native service {inventory_key} has invalid ownership")
        if ownership is None and not canonical_mongodb:
            raise NativeLabError(f"native service {inventory_key} has invalid ownership")
        if ownership == "PRIVATE_EXCLUDED":
            continue
        if not credential_source and not canonical_mongodb:
            raise NativeLabError(f"native service {inventory_key} is missing credentialSource")
        if not service_source:
            raise NativeLabError(f"native service {inventory_key} is missing serviceSource")
        if not canonical_mongodb and (ownership != "TEST_OWNED" or not write_fixture):
            raise NativeLabError(f"native service {inventory_key} does not authorize write fixtures")
        host = str(entry.get("host") or "").strip()
        try:
            port = int(entry.get("port"))
        except (TypeError, ValueError) as exc:
            raise NativeLabError(f"native service {inventory_key} has an invalid endpoint") from exc
        if not host or port <= 0:
            raise NativeLabError(f"native service {inventory_key} has an invalid endpoint")
        if case == "rabbitmq":
            management_url = str(entry.get("managementUrl") or "").strip()
            if not management_url:
                raise NativeLabError(f"native service {inventory_key} is missing managementUrl")
        inventory_keys.add(inventory_key)
        db_types.add(db_type)
        cases[case] = NativeInventoryCase(
            case=case,
            inventory_key=inventory_key,
            db_type=db_type,
            expected_product=expected_product,
            expected_version=expected_version,
            ownership=ownership,
            write_fixture=write_fixture,
            service_source=service_source,
            config=entry,
        )
    if not cases:
        raise NativeLabError("strict native inventory produced an empty deep matrix")
    return cases


def build_native_payload(inventory: NativeInventoryCase) -> dict[str, Any]:
    if not inventory.can_write_fixture:
        raise NativeLabError(
            f"native service {inventory.inventory_key} does not authorize write fixtures"
        )
    config = inventory.config
    host = str(config["host"])
    port = int(config["port"])
    properties = config.get("properties")
    if isinstance(properties, str) and properties.strip():
        try:
            parsed_properties = json.loads(properties)
        except json.JSONDecodeError as exc:
            raise NativeLabError(f"native service {inventory.inventory_key} has invalid properties JSON") from exc
    elif isinstance(properties, Mapping):
        parsed_properties = dict(properties)
    else:
        parsed_properties = {}
    parsed_properties["allowWrite"] = True
    if inventory.case == "kafka":
        parsed_properties.setdefault("bootstrapServers", str(config.get("bootstrapServers") or f"{host}:{port}"))
    elif inventory.case == "mongodb-native":
        parsed_properties.setdefault("authSource", str(config.get("authSource") or "admin"))
    elif inventory.case == "rabbitmq":
        parsed_properties.setdefault("virtualHost", str(config.get("virtualHost") or config.get("databaseName") or "/"))
    return {
        "dbType": inventory.db_type,
        "host": host,
        "port": port,
        "databaseName": str(config.get("databaseName") or ""),
        "username": str(config.get("username") or ""),
        "password": str(config.get("password") or ""),
        "properties": json.dumps(parsed_properties, ensure_ascii=False, separators=(",", ":")),
    }


class NativeApi:
    def __init__(self, base_url: str, timeout: float = 90.0, session: requests.Session | None = None):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.session = session or requests.Session()
        self.session.trust_env = False

    def request(
        self,
        method: str,
        path: str,
        body: Mapping[str, Any] | None = None,
        *,
        expect_success: bool = True,
        timeout: float | None = None,
    ) -> Any:
        response = self.session.request(
            method,
            f"{self.base_url}{path}",
            json=body,
            timeout=timeout or self.timeout,
        )
        try:
            envelope = response.json()
        except ValueError as exc:
            raise NativeLabError(f"{method} {path}: non-JSON HTTP {response.status_code}") from exc
        success = response.status_code == 200 and isinstance(envelope, dict) and envelope.get("code") == 200
        if expect_success and not success:
            message = envelope.get("message", "invalid response") if isinstance(envelope, dict) else "invalid response"
            raise NativeLabError(f"{method} {path}: HTTP {response.status_code}, message={message}")
        if not expect_success and success:
            raise NativeLabError(f"{method} {path}: expected a rejected operation")
        return envelope.get("data") if success else envelope

    def get(self, path: str) -> Any:
        return self.request("GET", path)

    def post(self, path: str, body: Mapping[str, Any] | None = None, *, expect_success: bool = True) -> Any:
        return self.request("POST", path, body, expect_success=expect_success)

    def delete(self, path: str) -> Any:
        return self.request("DELETE", path)


class NativeCompatibilityLab:
    def __init__(
        self,
        api: NativeApi,
        inventory: Mapping[str, NativeInventoryCase] | None = None,
    ):
        self.api = api
        self.inventory = dict(inventory or {})
        self._created_data_sources: list[int] = []
        self._steps: list[NativeStepResult] = []

    @property
    def steps(self) -> tuple[NativeStepResult, ...]:
        return tuple(self._steps)

    def step(
        self,
        case: str,
        name: str,
        operation: Callable[[], Any],
        *,
        blocked: bool = False,
    ) -> Any:
        started = time.monotonic()
        try:
            value = operation()
        except Exception as exc:
            safe = redact(str(exc))
            self._steps.append(
                NativeStepResult(case, name, "BLOCKED" if blocked else "FAIL", round(time.monotonic() - started, 3), f"{type(exc).__name__}: {safe}"[:500])
            )
            if blocked:
                return None
            raise
        self._steps.append(NativeStepResult(case, name, "PASS", round(time.monotonic() - started, 3)))
        return value

    def create_data_source(self, case: str, payload: Mapping[str, Any], test_path: str) -> int:
        name = f"compat-native-{case}-{uuid.uuid4().hex[:8]}"
        request = {"name": name, "environment": "TEST", **dict(payload)}
        self.step(case, "unsaved_connection", lambda: assert_true(self.api.post(test_path, request)))
        created = self.step(case, "create_datasource", lambda: self.api.post("/api/datasource", request))
        data_source_id = int(created["id"])
        self._created_data_sources.append(data_source_id)
        saved_request = {"id": data_source_id, "name": name, "dbType": payload["dbType"]}
        self.step(case, "saved_connection", lambda: assert_true(self.api.post(test_path, saved_request)))
        return data_source_id

    def run(self, selected: Sequence[str] | None = None) -> list[NativeCaseResult]:
        cases: dict[str, Callable[[], None]] = {
            "redis": self.run_redis,
            "mongodb-native": self.run_mongodb,
            "kafka": self.run_kafka,
            "rabbitmq": self.run_rabbitmq,
            "zookeeper": self.run_zookeeper,
        }
        if not self.inventory:
            raise NativeLabError("native deep lab requires resolved inventory")
        if selected is not None and not selected:
            raise NativeLabError("native case selection is empty")
        names = list(selected) if selected is not None else list(self.inventory)
        unknown = sorted(set(names) - set(cases))
        if unknown:
            raise NativeLabError(f"unknown native cases: {', '.join(unknown)}")
        missing = sorted(set(names) - set(self.inventory))
        if missing:
            raise NativeLabError(f"native inventory is missing selected cases: {', '.join(missing)}")
        try:
            for name in names:
                before = len(self._steps)
                try:
                    cases[name]()
                except Exception as exc:
                    if len(self._steps) == before:
                        self._steps.append(NativeStepResult(name, "setup", "FAIL", 0.0, str(redact(exc))[:500]))
        finally:
            self.cleanup_data_sources()
        return [
            NativeCaseResult(
                name,
                tuple(step for step in self._steps if step.case == name),
                self.inventory[name].inventory_key,
                self.inventory[name].expected_product,
                self.inventory[name].expected_version,
            )
            for name in names
        ]

    def cleanup_data_sources(self) -> None:
        created = list(self._created_data_sources)
        for data_source_id in reversed(created):
            try:
                self.api.delete(f"/api/datasource/{data_source_id}")
            except Exception as exc:
                self._steps.append(
                    NativeStepResult("cleanup", f"datasource_{data_source_id}", "FAIL", 0.0, str(redact(exc))[:500])
                )
        try:
            remaining = self.api.get("/api/datasource/list")
            if not isinstance(remaining, list):
                raise NativeLabError("datasource list is not a list")
            remaining_ids = {
                int(item["id"])
                for item in remaining
                if isinstance(item, dict) and item.get("id") is not None
            }
            residue = sorted(set(created) & remaining_ids)
            if residue:
                raise NativeLabError(f"datasources still present after cleanup: {residue}")
        except Exception as exc:
            self._steps.append(
                NativeStepResult("cleanup", "datasource_list_assert", "FAIL", 0.0, str(redact(exc))[:500])
            )
        self._created_data_sources.clear()

    def run_redis(self) -> None:
        case = "redis"
        inventory = self.inventory[case]
        payload = build_native_payload(inventory)
        database = int(payload.get("databaseName") or 0)
        data_source_id = self.create_data_source(
            case,
            payload,
            "/api/redis/test-connection",
        )
        key = f"magicdb:compat:{uuid.uuid4().hex}"
        try:
            self.step(case, "databases", lambda: assert_nonempty(self.api.post("/api/redis/databases", {"dataSourceId": data_source_id})))
            self.step(case, "identity", lambda: assert_expected_product(self.api.post("/api/redis/execute", {"dataSourceId": data_source_id, "db": database, "command": "INFO SERVER"}), inventory))
            self.step(case, "set", lambda: assert_contains(self.api.post("/api/redis/execute", {"dataSourceId": data_source_id, "db": database, "command": f"SET {key} value-one"}), "success"))
            self.step(case, "get", lambda: assert_contains(self.api.post("/api/redis/execute", {"dataSourceId": data_source_id, "db": database, "command": f"GET {key}"}), "value-one"))
            self.step(case, "scan", lambda: scan_redis_key(self.api, data_source_id, key, db=database))
            self.step(case, "key_detail", lambda: assert_contains(self.api.post("/api/redis/key-detail", {"dataSourceId": data_source_id, "db": database, "key": key}), "value-one"))
            self.step(case, "key_update", lambda: assert_contains(self.api.post("/api/redis/key-update", {"dataSourceId": data_source_id, "db": database, "key": key, "type": "string", "value": "value-two", "ttl": 120}), "value-two"))
            self.step(case, "invalid_command", lambda: assert_operation_error(self.api.post("/api/redis/execute", {"dataSourceId": data_source_id, "db": database, "command": "NOT_A_REAL_COMMAND"})))
        finally:
            self.step(case, "cleanup_key", lambda: self.api.post("/api/redis/execute", {"dataSourceId": data_source_id, "db": database, "command": f"DEL {key}"}))
            self.step(case, "cleanup_key_absent", lambda: assert_redis_key_absent(self.api, data_source_id, key, db=database))

    def run_mongodb(self) -> None:
        case = "mongodb-native"
        inventory = self.inventory[case]
        payload = build_native_payload(inventory)
        database = payload.get("databaseName") or "magicdb_compat"
        collection = f"probe_{uuid.uuid4().hex[:12]}"
        data_source_id = self.create_data_source(
            case,
            payload,
            "/api/mongo/test-connection",
        )
        execute = lambda script: self.api.post("/api/mongo/execute", {"dataSourceId": data_source_id, "database": database, "script": script})
        try:
            self.step(case, "databases", lambda: assert_nonempty(self.api.post("/api/mongo/databases", {"dataSourceId": data_source_id})))
            self.step(case, "identity", lambda: assert_expected_product(execute('db.runCommand({"buildInfo":1})'), inventory))
            self.step(case, "insert", lambda: assert_contains(execute(f'db.{collection}.insertOne({{"name":"alpha","n":1}})'), "success"))
            self.step(case, "find", lambda: assert_contains(execute(f'db.{collection}.find({{"name":"alpha"}})'), "alpha"))
            self.step(case, "collections", lambda: assert_contains(self.api.post("/api/mongo/collections", {"dataSourceId": data_source_id, "database": database}), collection))
            self.step(case, "collection_info", lambda: assert_contains(self.api.post("/api/mongo/collection-info", {"dataSourceId": data_source_id, "database": database, "collection": collection}), collection))
            self.step(case, "update", lambda: assert_contains(execute(f'db.{collection}.updateOne({{"name":"alpha"}},{{$set:{{"n":2}}}})'), "success"))
            self.step(case, "invalid_script", lambda: assert_operation_error(execute("db..find({})")))
        finally:
            self.step(case, "cleanup_collection", lambda: assert_operation_success(execute(f'db.runCommand({{"drop":"{collection}"}})')))
            self.step(case, "cleanup_collection_absent", lambda: assert_not_contains(self.api.post("/api/mongo/collections", {"dataSourceId": data_source_id, "database": database}), collection))

    def run_kafka(self) -> None:
        case = "kafka"
        inventory = self.inventory[case]
        payload = build_native_payload(inventory)
        topic = f"magicdb-compat-{uuid.uuid4().hex[:12]}"
        data_source_id = self.create_data_source(
            case,
            payload,
            "/api/kafka/test-connection",
        )
        created = False
        try:
            self.step(case, "cluster", lambda: assert_nonempty(self.api.post("/api/kafka/cluster", {"dataSourceId": data_source_id})))
            self.step(case, "identity", lambda: assert_inventory_identity_block(inventory), blocked=True)
            self.step(case, "create_topic", lambda: self.api.post("/api/kafka/create-topic", {"dataSourceId": data_source_id, "topicName": topic, "partitions": 1, "replicationFactor": 1}))
            created = True
            time.sleep(1)
            self.step(case, "topics", lambda: assert_contains(self.api.post("/api/kafka/topics", {"dataSourceId": data_source_id, "includeInternal": False}), topic))
            self.step(case, "topic_detail", lambda: assert_contains(self.api.post("/api/kafka/topic-detail", {"dataSourceId": data_source_id, "topicName": topic}), topic))
            self.step(case, "send_message", lambda: assert_contains(self.api.post("/api/kafka/send-message", {"dataSourceId": data_source_id, "topicName": topic, "key": "k1", "value": "magicdb-message"}), topic))
            time.sleep(1)
            self.step(case, "messages", lambda: assert_contains(self.api.post("/api/kafka/messages", {"dataSourceId": data_source_id, "topicName": topic, "partition": 0, "offset": 0, "limit": 20}), "magicdb-message"))
            self.step(case, "consumer_groups", lambda: self.api.post("/api/kafka/consumer-groups", {"dataSourceId": data_source_id}))
        finally:
            if created:
                self.step(case, "cleanup_topic", lambda: self.api.post("/api/kafka/delete-topic", {"dataSourceId": data_source_id, "topicName": topic}))
                self.step(case, "cleanup_topic_absent", lambda: assert_not_contains(self.api.post("/api/kafka/topics", {"dataSourceId": data_source_id, "includeInternal": False}), topic))

    def run_rabbitmq(self) -> None:
        case = "rabbitmq"
        inventory = self.inventory[case]
        payload = build_native_payload(inventory)
        queue = f"magicdb.compat.{uuid.uuid4().hex[:12]}"
        fixture = RabbitFixture(
            str(inventory.config["managementUrl"]),
            str(payload["username"]),
            str(payload["password"]),
            queue,
        )
        data_source_id: int | None = None
        try:
            self.step(case, "create_fixture_queue", fixture.create)
            data_source_id = self.create_data_source(
                case,
                payload,
                "/api/rabbitmq/test-connection",
            )
            self.step(case, "probe", lambda: assert_expected_product(self.api.post("/api/rabbitmq/probe", {"dataSourceId": data_source_id}), inventory))
            self.step(case, "exchange_check", lambda: assert_contains(self.api.post("/api/rabbitmq/exchange/check", {"dataSourceId": data_source_id, "exchange": "amq.direct"}), "true"))
            self.step(case, "queue_check", lambda: assert_contains(self.api.post("/api/rabbitmq/queue/check", {"dataSourceId": data_source_id, "queue": queue}), queue))
            self.step(case, "send_message", lambda: self.api.post("/api/rabbitmq/message/send", {"dataSourceId": data_source_id, "exchange": "amq.direct", "routingKey": queue, "payload": "magicdb-rabbit-message", "encoding": "UTF8", "confirmation": "SEND MESSAGE", "contentType": "text/plain", "persistent": False}))
            self.step(case, "get_message", lambda: assert_contains(self.api.post("/api/rabbitmq/message/get", {"dataSourceId": data_source_id, "queue": queue}), "magicdb-rabbit-message"))
            self.step(case, "purge_queue", lambda: self.api.post("/api/rabbitmq/queue/purge", {"dataSourceId": data_source_id, "queue": queue, "confirmation": f"PURGE {queue}"}))
            self.step(case, "delete_queue", lambda: self.api.post("/api/rabbitmq/queue/delete", {"dataSourceId": data_source_id, "queue": queue, "confirmation": f"DELETE {queue}"}))
            fixture.mark_deleted()
            self.step(case, "cleanup_queue_absent", lambda: assert_false_field(self.api.post("/api/rabbitmq/queue/check", {"dataSourceId": data_source_id, "queue": queue}), "exists"))
        finally:
            if not fixture.deleted:
                self.step(case, "cleanup_queue_fallback", fixture.cleanup)
                if data_source_id is not None:
                    self.step(case, "cleanup_queue_absent", lambda: assert_false_field(self.api.post("/api/rabbitmq/queue/check", {"dataSourceId": data_source_id, "queue": queue}), "exists"))

    def run_zookeeper(self) -> None:
        case = "zookeeper"
        inventory = self.inventory[case]
        payload = build_native_payload(inventory)
        path = f"/magicdb-compat-{uuid.uuid4().hex[:12]}"
        data_source_id = self.create_data_source(
            case,
            payload,
            "/api/zookeeper/test-connection",
        )
        created = False
        version = 0
        updated_version = 0
        try:
            self.step(case, "identity", lambda: assert_inventory_identity_block(inventory), blocked=True)
            self.step(case, "create_node", lambda: self.api.post("/api/zookeeper/node/create", {"dataSourceId": data_source_id, "path": path, "encoding": "UTF8", "payload": "value-one", "createParents": False}))
            created = True
            self.step(case, "children", lambda: assert_contains(self.api.post("/api/zookeeper/children", {"dataSourceId": data_source_id, "path": "/", "limit": 200}), path.lstrip("/")))
            node = self.step(case, "read_node", lambda: assert_contains(self.api.post("/api/zookeeper/node", {"dataSourceId": data_source_id, "path": path}), "value-one"))
            version = int((node.get("stat") or {}).get("version", 0)) if isinstance(node, dict) else 0
            updated = self.step(case, "update_node", lambda: self.api.post("/api/zookeeper/node/update", {"dataSourceId": data_source_id, "path": path, "expectedVersion": version, "encoding": "UTF8", "payload": "value-two"}))
            updated_version = int((updated.get("stat") or {}).get("version", version + 1)) if isinstance(updated, dict) else version + 1
            self.step(case, "read_updated", lambda: assert_contains(self.api.post("/api/zookeeper/node", {"dataSourceId": data_source_id, "path": path}), "value-two"))
            self.step(case, "stale_version_rejected", lambda: self.api.post("/api/zookeeper/node/update", {"dataSourceId": data_source_id, "path": path, "expectedVersion": version, "encoding": "UTF8", "payload": "stale"}, expect_success=False))
        finally:
            if created:
                self.step(case, "cleanup_node", lambda: self.api.post("/api/zookeeper/node/delete", {"dataSourceId": data_source_id, "path": path, "expectedVersion": updated_version, "recursive": False}))
                self.step(case, "cleanup_node_absent", lambda: self.api.post("/api/zookeeper/node", {"dataSourceId": data_source_id, "path": path}, expect_success=False))


class RabbitFixture:
    def __init__(self, base_url: str, username: str, password: str, queue: str):
        self.base_url = base_url.rstrip("/")
        self.queue = queue
        self.deleted = False
        self.session = requests.Session()
        self.session.trust_env = False
        self.session.auth = (username, password)

    @property
    def queue_payload(self) -> dict[str, Any]:
        # RabbitMQ 4.x rejects transient non-exclusive queues.
        return {"durable": True, "auto_delete": False, "arguments": {}}

    def create(self) -> None:
        encoded = quote(self.queue, safe="")
        response = self.session.put(f"{self.base_url}/api/queues/%2F/{encoded}", json=self.queue_payload, timeout=30)
        response.raise_for_status()
        response = self.session.post(
            f"{self.base_url}/api/bindings/%2F/e/amq.direct/q/{encoded}",
            json={"routing_key": self.queue, "arguments": {}}, timeout=30,
        )
        response.raise_for_status()

    def mark_deleted(self) -> None:
        self.deleted = True

    def cleanup(self) -> None:
        if self.deleted:
            return
        encoded = quote(self.queue, safe="")
        response = self.session.delete(f"{self.base_url}/api/queues/%2F/{encoded}", timeout=30)
        response.raise_for_status()
        self.deleted = True


def assert_true(value: Any) -> Any:
    if value is not True:
        raise NativeLabError(f"expected true, got {value!r}")
    return value


def assert_nonempty(value: Any) -> Any:
    if not isinstance(value, list) or not value:
        raise NativeLabError("expected a non-empty list")
    return value


def assert_contains(value: Any, expected: str) -> Any:
    if expected not in json.dumps(value, ensure_ascii=False):
        raise NativeLabError(f"{expected!r} not found in response")
    return value


def assert_not_contains(value: Any, unexpected: str) -> Any:
    if unexpected in json.dumps(value, ensure_ascii=False):
        raise NativeLabError(f"{unexpected!r} is still present")
    return value


def assert_false_field(value: Any, field: str) -> Any:
    if not isinstance(value, dict) or value.get(field) is not False:
        raise NativeLabError(f"expected {field}=false, got {value!r}")
    return value


def assert_operation_success(value: Any) -> Any:
    if not isinstance(value, dict) or value.get("success") is not True:
        raise NativeLabError("expected a structured operation success")
    return value


def assert_operation_error(value: Any) -> Any:
    if not isinstance(value, dict) or value.get("success") is not False:
        raise NativeLabError("expected a structured operation error")
    return value


def assert_expected_product(value: Any, inventory: NativeInventoryCase) -> Any:
    expected = inventory.expected_product.lower()
    if expected == "mongodb":
        rows = value.get("data") if isinstance(value, dict) and value.get("success") is True else None
        build = rows[0] if isinstance(rows, list) and rows and isinstance(rows[0], dict) else None
        if not build or not all(build.get(key) for key in ("version", "versionArray", "gitVersion", "maxBsonObjectSize")):
            raise NativeLabError("expected product identity 'MongoDB' not found in buildInfo response")

    text = json.dumps(value, ensure_ascii=False).lower()
    aliases = {
        "redis": ("redis_version",),
        "mongodb": ("gitversion", "versionarray", "maxbsonobjectsize"),
        "rabbitmq": ("rabbitmq",),
    }
    markers = aliases.get(expected, (expected,))
    if not all(marker in text for marker in markers):
        raise NativeLabError(f"expected product identity {inventory.expected_product!r} not found")
    if inventory.expected_version and inventory.expected_version.lower() not in text:
        raise NativeLabError(f"expected product version {inventory.expected_version!r} not found")
    return value


def assert_inventory_identity_block(inventory: NativeInventoryCase) -> None:
    detail = (
        f"MagicDB API does not expose runtime product/version identity for "
        f"{inventory.expected_product}; inventory provenance is not exact-product proof"
    )
    raise NativeLabError(detail)


def scan_redis_key(
    api: NativeApi,
    data_source_id: int,
    key: str,
    max_pages: int = 100,
    *,
    db: int = 0,
) -> Any:
    """Traverse SCAN until cursor zero; COUNT is only a hint and a page may be empty."""
    cursor = 0
    for _ in range(max_pages):
        page = api.post(
            "/api/redis/keys",
            {"dataSourceId": data_source_id, "db": db, "pattern": key, "cursor": cursor, "count": 20},
        )
        if key in json.dumps(page, ensure_ascii=False):
            return page
        if not isinstance(page, dict):
            raise NativeLabError("Redis keys endpoint returned a non-object page")
        cursor = int(page.get("cursor") or 0)
        if page.get("finished") or cursor == 0:
            break
    raise NativeLabError(f"{key!r} not found after complete SCAN traversal")


def assert_redis_key_absent(
    api: NativeApi,
    data_source_id: int,
    key: str,
    max_pages: int = 100,
    *,
    db: int = 0,
) -> str:
    cursor = 0
    for _ in range(max_pages):
        page = api.post(
            "/api/redis/keys",
            {"dataSourceId": data_source_id, "db": db, "pattern": key, "cursor": cursor, "count": 20},
        )
        if not isinstance(page, dict):
            raise NativeLabError("Redis keys endpoint returned a non-object page")
        if key in json.dumps(page.get("keys") or [], ensure_ascii=False):
            raise NativeLabError(f"Redis key {key!r} is still present")
        cursor = int(page.get("cursor") or 0)
        if page.get("finished") or cursor == 0:
            return "Redis key absent after complete SCAN traversal"
    raise NativeLabError("Redis absence check did not reach a terminal cursor")


def write_results(path: str | Path, results: Sequence[NativeCaseResult], cleanup_steps: Sequence[NativeStepResult] = ()) -> None:
    output = Path(path)
    output.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "cases": [
            asdict(result) | {"status": result.status, "ok": result.ok}
            for result in results
        ],
        "cleanup": [asdict(step) for step in cleanup_steps],
    }
    output.write_text(json.dumps(redact(payload), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
