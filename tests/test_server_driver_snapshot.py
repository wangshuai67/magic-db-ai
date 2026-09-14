"""Verify and restore the fixed JDBC driver snapshot used by test-server runs."""
from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, Mapping


REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SNAPSHOT = REPO_ROOT / "config" / "driver-curation" / "test-server-driver-snapshot-v1.json"
REGISTRY_SOURCE = "magic-sql-ai-server/src/main/resources/driver-registry/driver-registry-v1.json"
DEFAULT_REGISTRY = REPO_ROOT / REGISTRY_SOURCE
_TERMINAL_STATUSES = {"COMPLETED", "COMPLETED_WITH_ERRORS", "FAILED", "CANCELED"}


class SnapshotError(RuntimeError):
    """The tracked driver snapshot or its installed runtime has drifted."""


def _document(source: str | Path | Mapping[str, Any], label: str) -> dict[str, Any]:
    if isinstance(source, Mapping):
        return dict(source)
    path = Path(source)
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise SnapshotError(f"cannot read {label}: {path}") from exc
    if not isinstance(value, dict):
        raise SnapshotError(f"{label} must be a JSON object")
    return value


def _gavec(value: Mapping[str, Any]) -> str:
    return ":".join(str(value.get(key, "")) for key in (
        "groupId", "artifactId", "extension", "classifier", "version"
    ))


def load_snapshot(
    source: str | Path | Mapping[str, Any] = DEFAULT_SNAPSHOT,
    registry_source: str | Path | Mapping[str, Any] = DEFAULT_REGISTRY,
) -> dict[str, Any]:
    snapshot = _document(source, "test-server driver snapshot")
    registry = _document(registry_source, "driver registry")
    if snapshot.get("schemaVersion") != "test-server-driver-snapshot-v1":
        raise SnapshotError("unsupported snapshot schemaVersion")
    if snapshot.get("registrySource") != REGISTRY_SOURCE:
        raise SnapshotError("snapshot registrySource does not match the tracked driver registry")
    if snapshot.get("registryRevision") != registry.get("revision"):
        raise SnapshotError("snapshot registryRevision does not match the driver registry")

    drivers = snapshot.get("drivers")
    locks = snapshot.get("locks")
    if not isinstance(drivers, list) or not isinstance(locks, dict):
        raise SnapshotError("snapshot must contain drivers and locks")

    registry_drivers = {
        item.get("id"): item
        for item in registry.get("drivers", [])
        if isinstance(item, dict)
    }
    referenced_locks: set[str] = set()
    seen_keys: set[str] = set()
    for entry in drivers:
        if not isinstance(entry, dict):
            raise SnapshotError("snapshot driver entries must be objects")
        key = entry.get("driverKey")
        if not key or key in seen_keys:
            raise SnapshotError(f"duplicate or empty driverKey: {key}")
        seen_keys.add(key)
        registry_driver = registry_drivers.get(entry.get("registryDriverId"))
        if registry_driver is None:
            raise SnapshotError(f"driver {key} is absent from the driver registry")
        if entry.get("driverClass") != registry_driver.get("driverClass"):
            raise SnapshotError(f"driverClass drift for {key}")

        artifact_set_id = entry.get("artifactSetId")
        registry_sets = {
            item.get("id"): item
            for item in registry_driver.get("artifactSets", [])
            if isinstance(item, dict)
        }
        registry_set = registry_sets.get(artifact_set_id)
        lock = locks.get(artifact_set_id)
        if registry_set is None or not isinstance(lock, dict):
            raise SnapshotError(f"artifactSetId drift for {key}")
        root_gavec = _gavec(registry_set.get("rootGavec", {}))
        artifacts = {
            _gavec(item.get("gavec", {})): item
            for item in registry_set.get("artifacts", [])
            if isinstance(item, dict)
        }
        root_artifact = artifacts.get(root_gavec)
        expected_lock = {
            "rootGavec": root_gavec,
            "canonicalSource": root_artifact.get("canonicalSource") if root_artifact else None,
            "artifacts": {
                gavec: item.get("sha256")
                for gavec, item in artifacts.items()
            },
        }
        if lock != expected_lock:
            raise SnapshotError(f"SHA-256 or GAVEC drift for {artifact_set_id}")
        referenced_locks.add(artifact_set_id)

    if referenced_locks != set(locks):
        raise SnapshotError("snapshot contains unreferenced or missing locks")
    return snapshot


def _assert_task(task: Mapping[str, Any], entry: Mapping[str, Any], snapshot: Mapping[str, Any]) -> None:
    lock = snapshot["locks"][entry["artifactSetId"]]
    if task.get("status") != "COMPLETED":
        raise SnapshotError(f"driver {entry['driverKey']} download ended as {task.get('status')}")
    if task.get("registryRevision") != snapshot["registryRevision"]:
        raise SnapshotError(f"registryRevision drift for {entry['driverKey']}")
    if task.get("artifactSetId") != entry["artifactSetId"]:
        raise SnapshotError(f"artifactSetId drift for {entry['driverKey']}")
    if task.get("verificationStatus") != "PASSED":
        raise SnapshotError(f"verification failed for {entry['driverKey']}")
    if task.get("expectedSha256") != lock["artifacts"] or task.get("actualSha256") != lock["artifacts"]:
        raise SnapshotError(f"SHA-256 mismatch for {entry['driverKey']}")


def _assert_installed(api: Any, entry: Mapping[str, Any], snapshot: Mapping[str, Any]) -> None:
    key = entry["driverKey"]
    descriptor = api.get(f"/api/drivers/{key}")
    if descriptor.get("registryRevision") != snapshot["registryRevision"]:
        raise SnapshotError(f"registryRevision drift for {key}")
    libraries = descriptor.get("libraries") or []
    library = next((item for item in libraries if item.get("artifactSetId") == entry["artifactSetId"]), None)
    if library is None:
        raise SnapshotError(f"artifact set is not installed for {key}")
    actual_hashes = sorted(
        item.get("sha256")
        for item in library.get("files", [])
        if item.get("sha256")
    )
    expected_hashes = sorted(snapshot["locks"][entry["artifactSetId"]]["artifacts"].values())
    if actual_hashes != expected_hashes:
        raise SnapshotError(f"SHA-256 mismatch for installed driver {key}")
    classes = api.get(f"/api/drivers/{key}/classes")
    if entry["driverClass"] not in classes:
        raise SnapshotError(f"driver class unavailable for {key}: {entry['driverClass']}")


def provision_drivers(
    api: Any,
    snapshot: Mapping[str, Any],
    *,
    poll_interval: float = 0.5,
    timeout: float = 300,
) -> list[dict[str, str]]:
    results: list[dict[str, str]] = []
    deadline = time.monotonic() + timeout
    for entry in snapshot["drivers"]:
        key = entry["driverKey"]
        descriptor = api.get(f"/api/drivers/{key}")
        if descriptor.get("registryRevision") != snapshot["registryRevision"]:
            raise SnapshotError(f"registryRevision drift for {key}")
        library_index = next((
            index for index, item in enumerate(descriptor.get("libraries") or [])
            if item.get("artifactSetId") == entry["artifactSetId"]
        ), None)
        if library_index is None:
            raise SnapshotError(f"artifact set is unavailable for {key}")

        if descriptor.get("availability") not in {"INSTALLED", "AVAILABLE", "BUILT_IN"}:
            artifact_set_id = entry["artifactSetId"]
            task = api.post(f"/api/drivers/{key}/libraries/{library_index}/download-tasks")
            if task.get("registryRevision") != snapshot["registryRevision"]:
                raise SnapshotError(f"registryRevision drift for {key}")
            if task.get("artifactSetId") != artifact_set_id:
                raise SnapshotError(f"artifactSetId drift for {key}")
            while task.get("status") not in _TERMINAL_STATUSES:
                if time.monotonic() >= deadline:
                    raise SnapshotError(f"driver download timed out for {key}")
                if poll_interval:
                    time.sleep(poll_interval)
                task = api.get(f"/api/drivers/download-tasks/{task['taskId']}")
            _assert_task(task, entry, snapshot)
            descriptor = api.get(f"/api/drivers/{key}")
            if descriptor.get("availability") not in {"INSTALLED", "AVAILABLE", "BUILT_IN"}:
                raise SnapshotError(f"driver remains unavailable after install: {key}")
        _assert_installed(api, entry, snapshot)
        results.append({"driverKey": key, "status": "INSTALLED"})
    return results
