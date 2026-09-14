from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from tests.database_compat.run_native_lab import main as native_cli_main
from tests.database_compat.native_lab import (
    NativeApi,
    NativeCaseResult,
    NativeCompatibilityLab,
    NativeLabError,
    NativeStepResult,
    RabbitFixture,
    assert_redis_key_absent,
    build_native_payload,
    load_native_inventory,
    redact,
    scan_redis_key,
    write_results,
)


class NativeLabUnitTest(unittest.TestCase):
    def test_redis_scan_continues_after_an_empty_nonterminal_page(self):
        api = Mock()
        api.post.side_effect = [
            {"keys": [], "cursor": "19", "finished": False},
            {"keys": ["magicdb:compat:target"], "cursor": "0", "finished": True},
        ]

        page = scan_redis_key(api, 7, "magicdb:compat:target")

        self.assertEqual(["magicdb:compat:target"], page["keys"])
        self.assertEqual(2, api.post.call_count)
        self.assertEqual(19, api.post.call_args_list[1].args[1]["cursor"])

    def test_redis_scan_fails_only_after_terminal_cursor(self):
        api = Mock()
        api.post.return_value = {"keys": [], "cursor": 0, "finished": True}
        with self.assertRaisesRegex(NativeLabError, "complete SCAN traversal"):
            scan_redis_key(api, 3, "missing")

    def test_rabbit_fixture_is_durable_for_rabbitmq_four(self):
        fixture = RabbitFixture("http://rabbit.invalid", "user", "secret", "queue")
        self.assertEqual(
            {"durable": True, "auto_delete": False, "arguments": {}},
            fixture.queue_payload,
        )

    def test_api_expected_failure_rejects_an_accidental_success(self):
        response = Mock(status_code=200)
        response.json.return_value = {"code": 200, "message": "success", "data": True}
        session = Mock()
        session.request.return_value = response
        api = NativeApi("http://127.0.0.1:18081", session=session)

        with self.assertRaisesRegex(NativeLabError, "expected a rejected operation"):
            api.post("/api/zookeeper/node/update", {"expectedVersion": -1}, expect_success=False)

    def test_api_supports_bodyless_driver_center_get_and_post(self):
        response = Mock(status_code=200)
        response.json.return_value = {"code": 200, "message": "success", "data": {"ok": True}}
        session = Mock()
        session.request.return_value = response
        api = NativeApi("http://127.0.0.1:18081", session=session)

        self.assertEqual({"ok": True}, api.get("/api/drivers/hive"))
        self.assertEqual(
            {"ok": True},
            api.post("/api/drivers/hive/libraries/0/download-tasks"),
        )
        self.assertEqual(
            [
                unittest.mock.call(
                    "GET", "http://127.0.0.1:18081/api/drivers/hive", json=None, timeout=90.0
                ),
                unittest.mock.call(
                    "POST",
                    "http://127.0.0.1:18081/api/drivers/hive/libraries/0/download-tasks",
                    json=None,
                    timeout=90.0,
                ),
            ],
            session.request.call_args_list,
        )

    def test_strict_inventory_resolves_databases_mongodb_and_native_services(self):
        document = {
            "inventoryMode": "strict",
            "databases": [{
                "name": "test-server-mongodb",
                "dbType": "MONGODB_NATIVE",
                "ownership": "TEST_OWNED",
                "writeFixture": True,
                "credentialSource": "MONGO_PASSWORD",
                "serviceSource": "isolated-test",
                "host": "mongo.inventory.test",
                "port": 27017,
                "databaseName": "admin",
                "username": "fixture-user",
                "password": "${MONGO_PASSWORD}",
                "properties": "{\"authDatabase\":\"admin\"}",
            }],
            "nativeServices": [{
                "key": "redis-owned",
                "dbType": "Redis",
                "runtimeKind": "NATIVE",
                "expectedProduct": "Redis",
                "ownership": "TEST_OWNED",
                "writeFixture": True,
                "credentialSource": "REDIS_PASSWORD",
                "serviceSource": "isolated-test",
                "container": "magic-test-redis",
                "host": "redis.inventory.test",
                "port": 6380,
                "databaseName": "3",
                "username": "fixture-user",
                "password": "${REDIS_PASSWORD}",
            }, {
                "dbType": "ChromaDB",
            }, {
                "dbType": "Apache Pulsar",
            }, {
                "dbType": "Apache RocketMQ",
            }],
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "native.json"
            path.write_text(json.dumps(document), encoding="utf-8")
            inventory = load_native_inventory(path, {
                "MONGO_PASSWORD": "mongo-secret",
                "REDIS_PASSWORD": "redis-secret",
            })

        self.assertEqual(["redis", "mongodb-native"], list(inventory))
        self.assertEqual("redis-owned", inventory["redis"].inventory_key)
        redis_payload = build_native_payload(inventory["redis"])
        self.assertEqual("REDIS", redis_payload["dbType"])
        self.assertEqual("redis.inventory.test", redis_payload["host"])
        self.assertEqual(6380, redis_payload["port"])
        self.assertEqual("redis-secret", redis_payload["password"])
        self.assertTrue(json.loads(redis_payload["properties"])["allowWrite"])
        self.assertNotIn("container", redis_payload)
        self.assertNotIn("expectedProduct", redis_payload)

        mongodb = inventory["mongodb-native"]
        self.assertEqual("test-server-mongodb", mongodb.inventory_key)
        self.assertEqual("MONGODB_NATIVE", mongodb.db_type)
        self.assertEqual("MongoDB", mongodb.expected_product)
        self.assertTrue(mongodb.can_write_fixture)
        mongo_payload = build_native_payload(mongodb)
        self.assertEqual("MONGODB_NATIVE", mongo_payload["dbType"])
        self.assertEqual("mongo-secret", mongo_payload["password"])
        self.assertEqual("admin", json.loads(mongo_payload["properties"])["authSource"])

    def test_strict_inventory_rejects_missing_provenance_and_unauthorized_writes(self):
        base = {
            "key": "redis-owned",
            "dbType": "Redis",
            "runtimeKind": "NATIVE",
            "expectedProduct": "Redis",
            "ownership": "TEST_OWNED",
            "writeFixture": True,
            "credentialSource": "REDIS_PASSWORD",
            "serviceSource": "isolated-test",
            "host": "redis.inventory.test",
            "port": 6380,
        }
        invalid_entries = [
            ({key: value for key, value in base.items() if key != "expectedProduct"}, "expectedProduct"),
            ({**base, "runtimeKind": "JDBC"}, "runtimeKind"),
            ({**base, "ownership": "FIXED_READ_ONLY"}, "does not authorize write fixtures"),
            ({**base, "host": ""}, "invalid endpoint"),
        ]
        for entry, expected in invalid_entries:
            with self.subTest(expected=expected), tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "native.json"
                path.write_text(json.dumps({"inventoryMode": "strict", "nativeServices": [entry]}), encoding="utf-8")
                with self.assertRaisesRegex(NativeLabError, expected):
                    load_native_inventory(path, {"REDIS_PASSWORD": "secret-value"})

    def test_databases_mongodb_loads_read_only_without_inferring_write_permission(self):
        base = {
            "name": "test-server-mongodb",
            "dbType": "MONGODB_NATIVE",
            "serviceSource": "isolated-test",
            "host": "mongo.inventory.test",
            "port": 27017,
        }
        variants = [
            ({}, False),
            ({"ownership": "TEST_OWNED"}, False),
            ({"writeFixture": True}, False),
            ({"ownership": "TEST_OWNED", "writeFixture": True}, True),
        ]
        for fields, expected_gate in variants:
            with self.subTest(fields=fields), tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "native.json"
                path.write_text(json.dumps({
                    "inventoryMode": "strict",
                    "databases": [{**base, **fields}],
                    "nativeServices": [],
                }), encoding="utf-8")
                mongodb = load_native_inventory(path, {})["mongodb-native"]

                self.assertEqual(expected_gate, mongodb.can_write_fixture)
                if not expected_gate:
                    with self.assertRaisesRegex(NativeLabError, "does not authorize write fixtures"):
                        build_native_payload(mongodb)

    def test_databases_mongodb_rejects_invalid_explicit_ownership(self):
        entry = {
            "name": "test-server-mongodb",
            "dbType": "MONGODB_NATIVE",
            "ownership": "SHARED_WRITABLE",
            "serviceSource": "isolated-test",
            "host": "mongo.inventory.test",
            "port": 27017,
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "native.json"
            path.write_text(json.dumps({
                "inventoryMode": "strict",
                "databases": [entry],
                "nativeServices": [],
            }), encoding="utf-8")
            with self.assertRaisesRegex(NativeLabError, "invalid ownership"):
                load_native_inventory(path, {})

    def test_native_inventory_rejects_deprecated_mongodb_alias_in_each_section(self):
        base = {
            "key": "mongodb-alias",
            "name": "mongodb-alias",
            "dbType": "MONGODB",
            "runtimeKind": "NATIVE",
            "expectedProduct": "MongoDB",
            "ownership": "TEST_OWNED",
            "writeFixture": True,
            "credentialSource": "MONGO_PASSWORD",
            "serviceSource": "isolated-test",
            "host": "mongo.inventory.test",
            "port": 27017,
        }
        for section in ("databases", "nativeServices"):
            document = {"inventoryMode": "strict", "databases": [], "nativeServices": []}
            document[section] = [base]
            with self.subTest(section=section), tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "native.json"
                path.write_text(json.dumps(document), encoding="utf-8")
                with self.assertRaisesRegex(NativeLabError, "deprecated MongoDB alias MONGODB"):
                    load_native_inventory(path, {})

    def test_mongo_identity_requires_structured_build_info_signature(self):
        from tests.database_compat.native_lab import assert_expected_product

        inventory = Mock(expected_product="MongoDB", expected_version=None)
        build_info = {
            "success": True,
            "data": [{
                "version": "7.0.0",
                "versionArray": [7, 0, 0, 0],
                "gitVersion": "0123456789abcdef",
                "maxBsonObjectSize": 16777216,
            }],
        }
        self.assertIs(build_info, assert_expected_product(build_info, inventory))

        for value in (
            {"version": "7.0.0"},
            {"success": True, "data": [{"version": "7.0.0"}]},
            {"success": False, "data": [build_info["data"][0]]},
        ):
            with self.subTest(value=value), self.assertRaisesRegex(NativeLabError, "expected product identity"):
                assert_expected_product(value, inventory)

    def test_explicit_empty_and_unknown_case_selection_fail_closed(self):
        inventory = {
            "redis": Mock(case="redis"),
            "kafka": Mock(case="kafka"),
        }
        lab = NativeCompatibilityLab(Mock(), inventory)
        with self.assertRaisesRegex(NativeLabError, "empty"):
            lab.run([])
        with self.assertRaisesRegex(NativeLabError, "unknown native cases"):
            lab.run(["not-a-case"])

    def test_datasources_are_cleaned_in_reverse_order_and_proven_absent(self):
        api = Mock()
        api.get.return_value = [{"id": 99}]
        lab = NativeCompatibilityLab(api, {})
        lab._created_data_sources.extend([11, 12, 13])

        lab.cleanup_data_sources()

        self.assertEqual(
            [unittest.mock.call("/api/datasource/13"), unittest.mock.call("/api/datasource/12"), unittest.mock.call("/api/datasource/11")],
            api.delete.call_args_list,
        )
        api.get.assert_called_once_with("/api/datasource/list")
        self.assertEqual([], lab._created_data_sources)
        self.assertEqual([], [step for step in lab.steps if step.status == "FAIL"])

    def test_datasource_cleanup_rejects_unknown_list_shape(self):
        for response in (None, {"data": []}):
            with self.subTest(response=response):
                api = Mock()
                api.get.return_value = response
                lab = NativeCompatibilityLab(api, {})
                lab._created_data_sources.append(11)
                lab.cleanup_data_sources()
                failures = [step for step in lab.steps if step.status == "FAIL"]
                self.assertEqual(1, len(failures))
                self.assertIn("datasource list is not a list", failures[0].detail)

    def test_datasource_cleanup_residue_and_delete_errors_remain_visible(self):
        api = Mock()
        api.delete.side_effect = [RuntimeError("delete failed"), None]
        api.get.return_value = [{"id": 12}]
        lab = NativeCompatibilityLab(api, {})
        lab._created_data_sources.extend([11, 12])

        lab.cleanup_data_sources()

        failures = [step for step in lab.steps if step.status == "FAIL"]
        self.assertEqual(2, len(failures))
        self.assertTrue(any("delete failed" in step.detail for step in failures))
        self.assertTrue(any("still present" in step.detail for step in failures))

    def test_redis_absence_requires_a_complete_terminal_scan(self):
        api = Mock()
        api.post.return_value = {"keys": [], "cursor": 0, "finished": True}
        self.assertIn("absent", assert_redis_key_absent(api, 7, "gone"))

        api.post.return_value = {"keys": ["gone"], "cursor": 0, "finished": True}
        with self.assertRaisesRegex(NativeLabError, "still present"):
            assert_redis_key_absent(api, 7, "gone")

    def test_rabbit_fixture_cleanup_never_swallows_transport_or_http_failures(self):
        fixture = RabbitFixture("http://rabbit.invalid", "user", "secret", "queue")
        fixture.session.delete = Mock(side_effect=RuntimeError("management unavailable"))
        with self.assertRaisesRegex(RuntimeError, "management unavailable"):
            fixture.cleanup()

        response = Mock()
        response.raise_for_status.side_effect = RuntimeError("HTTP 500")
        fixture.session.delete = Mock(return_value=response)
        with self.assertRaisesRegex(RuntimeError, "HTTP 500"):
            fixture.cleanup()

    def test_case_status_distinguishes_pass_blocked_and_fail(self):
        self.assertEqual(
            "PASS",
            NativeCaseResult("redis", (NativeStepResult("redis", "probe", "PASS", 0.1),)).status,
        )
        self.assertEqual(
            "PASS_WITH_BLOCKED",
            NativeCaseResult(
                "kafka",
                (
                    NativeStepResult("kafka", "probe", "PASS", 0.1),
                    NativeStepResult("kafka", "identity", "BLOCKED", 0.1, "version unavailable"),
                ),
            ).status,
        )
        self.assertEqual(
            "FAIL",
            NativeCaseResult("redis", (NativeStepResult("redis", "cleanup", "FAIL", 0.1),)).status,
        )

    def test_cli_loads_private_overlay_and_rejects_explicit_empty_selection(self):
        document = {
            "inventoryMode": "strict",
            "nativeServices": [{
                "key": "redis-owned",
                "dbType": "Redis",
                "runtimeKind": "NATIVE",
                "expectedProduct": "Redis",
                "ownership": "TEST_OWNED",
                "writeFixture": True,
                "credentialSource": "REDIS_PASSWORD",
                "serviceSource": "isolated-test",
                "host": "redis.inventory.test",
                "port": 6380,
                "password": "${REDIS_PASSWORD}",
            }],
        }
        with tempfile.TemporaryDirectory() as directory:
            inventory = Path(directory) / "native.json"
            inventory.write_text(json.dumps(document), encoding="utf-8")
            env_file = Path(directory) / "private.env"
            env_file.write_text("REDIS_PASSWORD=secret-value\n", encoding="utf-8")
            output = Path(directory) / "result.json"
            called = False

            def api_factory(_base_url):
                nonlocal called
                called = True
                return Mock()

            with unittest.mock.patch("builtins.print"):
                code = native_cli_main(
                    [
                        "--config", str(inventory),
                        "--env-file", str(env_file),
                        "--cases", " , ",
                        "--output", str(output),
                    ],
                    api_factory=api_factory,
                    environ={},
                )
            report = json.loads(output.read_text(encoding="utf-8"))

        self.assertEqual(2, code)
        self.assertFalse(called)
        self.assertEqual("FAIL", report["cases"][0]["steps"][0]["status"])
        self.assertNotIn("secret-value", json.dumps(report))

    def test_cli_requires_private_config_instead_of_tracked_fallback(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "result.json"
            with unittest.mock.patch("builtins.print"):
                code = native_cli_main(
                    ["--output", str(output)],
                    api_factory=lambda _url: self.fail("API must not be constructed"),
                    environ={},
                )
            report = json.loads(output.read_text(encoding="utf-8"))

        self.assertEqual(2, code)
        self.assertIn("requires --config", report["cases"][0]["steps"][0]["detail"])

    def test_report_writer_redacts_nested_secrets(self):
        results = [
            NativeCaseResult(
                "redis",
                (NativeStepResult("redis", "connection", "FAIL", 0.1, "password=plain Bearer token-value"),),
            )
        ]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "result.json"
            write_results(path, results)
            text = path.read_text(encoding="utf-8")

        self.assertNotIn("plain", text)
        self.assertNotIn("token-value", text)
        self.assertIn("password=***", text)
        self.assertEqual("***", redact({"password": "hidden"})["password"])
        report = json.loads(text)
        self.assertEqual("FAIL", report["cases"][0]["steps"][0]["status"])
        self.assertEqual("FAIL", report["cases"][0]["status"])

    def test_report_writer_serializes_pass_with_blocked_status(self):
        result = NativeCaseResult(
            "kafka",
            (
                NativeStepResult("kafka", "cluster", "PASS", 0.1),
                NativeStepResult("kafka", "identity", "BLOCKED", 0.1, "identity unavailable"),
            ),
        )
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "result.json"
            write_results(path, [result])
            report = json.loads(path.read_text(encoding="utf-8"))

        self.assertEqual("PASS_WITH_BLOCKED", report["cases"][0]["status"])
        self.assertFalse(report["cases"][0]["ok"])


if __name__ == "__main__":
    unittest.main()
