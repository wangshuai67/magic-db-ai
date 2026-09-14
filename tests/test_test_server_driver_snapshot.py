from __future__ import annotations

import json
import unittest
from copy import deepcopy
from pathlib import Path

from tests.test_server_driver_snapshot import (
    DEFAULT_REGISTRY,
    DEFAULT_SNAPSHOT,
    SnapshotError,
    load_snapshot,
    provision_drivers,
)


EXPECTED_TARGETS = {
    "hive": ("Hive",),
    "kingbase-es": ("KingbaseES",),
    "dm": ("DM",),
    "cassandra": ("ScyllaDB",),
    "presto": ("Presto",),
    "spark": ("Apache Spark",),
    "orientdb": ("OrientDB",),
}


class FakeDriverApi:
    def __init__(self, snapshot):
        self.snapshot = snapshot
        self.installed = set()
        self.posts = []

    def get(self, path):
        if path.startswith("/api/drivers/download-tasks/"):
            key = path.rsplit("/", 1)[-1]
            entry = next(item for item in self.snapshot["drivers"] if item["driverKey"] == key)
            lock = self.snapshot["locks"][entry["artifactSetId"]]
            self.installed.add(key)
            return {
                "status": "COMPLETED",
                "registryRevision": self.snapshot["registryRevision"],
                "artifactSetId": entry["artifactSetId"],
                "expectedSha256": lock["artifacts"],
                "actualSha256": lock["artifacts"],
                "verificationStatus": "PASSED",
            }
        if path.endswith("/classes"):
            key = path.split("/")[3]
            entry = next(item for item in self.snapshot["drivers"] if item["driverKey"] == key)
            return [entry["driverClass"]]
        key = path.split("/")[3]
        entry = next(item for item in self.snapshot["drivers"] if item["driverKey"] == key)
        lock = self.snapshot["locks"][entry["artifactSetId"]]
        installed = key in self.installed
        files = [
            {"name": gavec.rsplit(":", 2)[0] + ".jar", "sha256": sha256}
            for gavec, sha256 in lock["artifacts"].items()
        ] if installed else []
        return {
            "id": key,
            "availability": "INSTALLED" if installed else "MISSING",
            "registryRevision": self.snapshot["registryRevision"],
            "libraries": [{"artifactSetId": entry["artifactSetId"], "files": files}],
        }

    def post(self, path):
        key = path.split("/")[3]
        self.posts.append(path)
        entry = next(item for item in self.snapshot["drivers"] if item["driverKey"] == key)
        lock = self.snapshot["locks"][entry["artifactSetId"]]
        return {
            "taskId": key,
            "status": "PENDING",
            "registryRevision": self.snapshot["registryRevision"],
            "artifactSetId": entry["artifactSetId"],
            "expectedSha256": lock["artifacts"],
        }


class TestServerDriverSnapshotTest(unittest.TestCase):
    def test_tracked_snapshot_pins_exact_seven_targets_to_registry_locks(self):
        snapshot = load_snapshot(DEFAULT_SNAPSHOT, DEFAULT_REGISTRY)

        self.assertEqual(
            EXPECTED_TARGETS,
            {item["driverKey"]: tuple(item["targetDbTypes"]) for item in snapshot["drivers"]},
        )
        self.assertEqual(7, len(snapshot["drivers"]))
        self.assertEqual(6, len(snapshot["locks"]))
        self.assertEqual(
            "magic-sql-ai-server/src/main/resources/driver-registry/driver-registry-v1.json",
            snapshot["registrySource"],
        )
        for lock in snapshot["locks"].values():
            self.assertRegex(lock["rootGavec"], r"^[^:]+:[^:]+:[^:]+:[^:]*:[^:]+$")
            self.assertRegex(lock["canonicalSource"], r"^https://")
            self.assertTrue(lock["artifacts"])
            for gavec, sha256 in lock["artifacts"].items():
                self.assertRegex(gavec, r"^[^:]+:[^:]+:[^:]+:[^:]*:[^:]+$")
                self.assertRegex(sha256, r"^[0-9a-f]{64}$")

    def test_missing_drivers_are_installed_and_repeated_run_is_idempotent(self):
        snapshot = load_snapshot(DEFAULT_SNAPSHOT, DEFAULT_REGISTRY)
        api = FakeDriverApi(snapshot)

        first = provision_drivers(api, snapshot, poll_interval=0, timeout=1)
        second = provision_drivers(api, snapshot, poll_interval=0, timeout=1)

        self.assertEqual(["INSTALLED"] * 7, [item["status"] for item in first])
        self.assertEqual(["INSTALLED"] * 7, [item["status"] for item in second])
        self.assertEqual(
            [
                f"/api/drivers/{entry['driverKey']}/libraries/0/download-tasks"
                for entry in snapshot["drivers"]
            ],
            api.posts,
        )

    def test_hash_mismatch_fails_instead_of_marking_driver_blocked_or_skipped(self):
        snapshot = load_snapshot(DEFAULT_SNAPSHOT, DEFAULT_REGISTRY)
        api = FakeDriverApi(snapshot)
        original_get = api.get

        def mismatching_get(path):
            value = original_get(path)
            if path.startswith("/api/drivers/download-tasks/"):
                value = deepcopy(value)
                key = next(iter(value["actualSha256"]))
                value["actualSha256"][key] = "0" * 64
            return value

        api.get = mismatching_get
        with self.assertRaisesRegex(SnapshotError, "SHA-256"):
            provision_drivers(api, snapshot, poll_interval=0, timeout=1)

    def test_failed_download_task_is_rejected(self):
        snapshot = load_snapshot(DEFAULT_SNAPSHOT, DEFAULT_REGISTRY)
        api = FakeDriverApi(snapshot)
        original_get = api.get

        def failed_get(path):
            value = original_get(path)
            if path.startswith("/api/drivers/download-tasks/"):
                value = deepcopy(value)
                value["status"] = "FAILED"
            return value

        api.get = failed_get
        with self.assertRaisesRegex(SnapshotError, "download ended as FAILED"):
            provision_drivers(api, snapshot, poll_interval=0, timeout=1)

    def test_installed_driver_class_must_match_the_snapshot(self):
        snapshot = load_snapshot(DEFAULT_SNAPSHOT, DEFAULT_REGISTRY)
        api = FakeDriverApi(snapshot)
        original_get = api.get

        def missing_class_get(path):
            if path == "/api/drivers/hive/classes":
                return ["com.example.NotHiveDriver"]
            return original_get(path)

        api.get = missing_class_get
        with self.assertRaisesRegex(SnapshotError, "driver class unavailable for hive"):
            provision_drivers(api, snapshot, poll_interval=0, timeout=1)

    def test_registry_revision_drift_is_rejected_before_network_calls(self):
        snapshot = json.loads(Path(DEFAULT_SNAPSHOT).read_text(encoding="utf-8"))
        snapshot["registryRevision"] += 1

        with self.assertRaisesRegex(SnapshotError, "registryRevision"):
            load_snapshot(snapshot, DEFAULT_REGISTRY)

    def test_snapshot_hash_drift_is_rejected_against_registry(self):
        snapshot = json.loads(Path(DEFAULT_SNAPSHOT).read_text(encoding="utf-8"))
        lock = next(iter(snapshot["locks"].values()))
        gavec = next(iter(lock["artifacts"]))
        lock["artifacts"][gavec] = "0" * 64

        with self.assertRaisesRegex(SnapshotError, "SHA-256"):
            load_snapshot(snapshot, DEFAULT_REGISTRY)


if __name__ == "__main__":
    unittest.main()
