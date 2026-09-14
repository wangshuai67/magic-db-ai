"""Contract tests for the exhaustive database/middleware verification matrix."""
from __future__ import annotations

import json
import re
import unittest
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
ENUM_PATH = ROOT / "magic-sql-ai-server/src/main/java/com/magicsqlai/enums/DbTypeEnum.java"
MATRIX_PATH = ROOT / "config/database-type-test-matrix.json"
ENUM_PATTERN = re.compile(r'^\s+([A-Z][A-Z0-9_]*)\(', re.MULTILINE)
REAL_LEVELS = {"REAL_DEEP", "REAL_API", "REAL_NATIVE", "REAL_PARTIAL"}
ATTEMPTED_RESULTS = {"PASS", "PASS_WITH_BLOCKED", "FAIL"}


def enum_types() -> list[str]:
    source = ENUM_PATH.read_text(encoding="utf-8")
    body = source.split("public enum DbTypeEnum {", 1)[1]
    body = body.split("private final String displayName;", 1)[0]
    return ENUM_PATTERN.findall(body)


def matrix_document() -> dict:
    return json.loads(MATRIX_PATH.read_text(encoding="utf-8"))


class DatabaseTypeMatrixTest(unittest.TestCase):
    def test_matrix_covers_every_declared_type_exactly_once(self):
        declared = enum_types()
        entries = matrix_document()["entries"]
        covered = [entry["dbType"] for entry in entries]

        self.assertEqual(99, len(declared), "DbTypeEnum count changed; update the matrix intentionally")
        self.assertEqual(len(covered), len(set(covered)), "matrix contains duplicate dbType entries")
        self.assertEqual(set(declared), set(covered))
        self.assertEqual(declared, covered, "matrix order must follow DbTypeEnum for readable diffs")

    def test_every_entry_has_an_auditable_verdict_and_unblock_contract(self):
        document = matrix_document()
        evidence_ids = set(document["evidenceCatalog"])
        allowed_results = {"PASS", "PASS_WITH_BLOCKED", "FAIL", "BLOCKED"}
        allowed_levels = REAL_LEVELS | {"STATIC_ONLY"}

        for entry in document["entries"]:
            with self.subTest(dbType=entry["dbType"]):
                self.assertIn(entry["result"], allowed_results)
                self.assertIn(entry["testLevel"], allowed_levels)
                self.assertIn(entry["runtimeKind"], {"JDBC", "NATIVE"})
                self.assertTrue(entry["assetStatus"])
                self.assertTrue(entry["reason"].strip())
                self.assertTrue(entry["evidence"])
                self.assertTrue(set(entry["evidence"]).issubset(evidence_ids))

                if entry["result"] == "PASS":
                    self.assertIn(entry["testLevel"], REAL_LEVELS)
                    self.assertNotEqual("REAL_PARTIAL", entry["testLevel"])
                    self.assertEqual("", entry["requiredToUnblock"])
                else:
                    self.assertTrue(entry["requiredToUnblock"].strip())

                if entry["testLevel"] == "STATIC_ONLY":
                    self.assertEqual("BLOCKED", entry["result"])

    def test_summary_counts_are_derived_from_entries(self):
        document = matrix_document()
        entries = document["entries"]
        result_counts = Counter(entry["result"] for entry in entries)
        level_counts = Counter(entry["testLevel"] for entry in entries)
        attempted = [entry for entry in entries if entry["testLevel"] in REAL_LEVELS]
        real_pass = [entry for entry in attempted if entry["result"] in {"PASS", "PASS_WITH_BLOCKED"}]
        failed = [entry for entry in attempted if entry["result"] == "FAIL"]

        expected = document["summary"]
        self.assertEqual(len(entries), expected["declaredTypes"])
        self.assertEqual(len(attempted), expected["realAttemptedTypes"])
        self.assertEqual(len(real_pass), expected["realPassTypes"])
        self.assertEqual(len(failed), expected["realFailOrPartialTypes"])
        self.assertEqual(level_counts["STATIC_ONLY"], expected["staticOnlyBlockedTypes"])
        self.assertEqual(dict(sorted(result_counts.items())), expected["resultCounts"])
        self.assertEqual(dict(sorted(level_counts.items())), expected["testLevelCounts"])

    def test_known_real_attempts_cannot_regress_to_static_claims(self):
        attempted_types = {
            "MYSQL", "MARIADB", "POSTGRESQL", "OPENGAUSS", "KINGBASE_ES",
            "COCKROACHDB", "ORACLE", "DM", "GBASE8S", "SQLSERVER", "SQLITE",
            "H2", "HIVE", "CLICKHOUSE", "STARROCKS", "OCEANBASE", "TIDB",
            "TDENGINE", "DUCKDB", "IOTDB", "KWDB", "GREATSQL", "QUESTDB",
            "MANTICORE", "TRINO", "FIREBIRD", "NEO4J", "CASSANDRA",
            "SCYLLADB", "DATABEND", "ELASTICSEARCH", "MONGODB_NATIVE", "REDIS",
            "KAFKA", "ZOOKEEPER", "RABBITMQ",
        }
        entries = {entry["dbType"]: entry for entry in matrix_document()["entries"]}

        self.assertEqual(36, len(attempted_types))
        for db_type in attempted_types:
            with self.subTest(dbType=db_type):
                self.assertIn(entries[db_type]["testLevel"], REAL_LEVELS)
                self.assertIn(entries[db_type]["result"], ATTEMPTED_RESULTS)

    def test_mongodb_alias_is_static_and_canonical_native_is_real(self):
        document = matrix_document()
        entries = {entry["dbType"]: entry for entry in document["entries"]}
        alias = entries["MONGODB"]
        canonical = entries["MONGODB_NATIVE"]

        self.assertEqual("NATIVE", alias["runtimeKind"])
        self.assertEqual("DEPRECATED_ALIAS", alias["assetStatus"])
        self.assertEqual("STATIC_ONLY", alias["testLevel"])
        self.assertEqual("BLOCKED", alias["result"])
        self.assertNotIn("driver-install-2026-08-24", alias["evidence"])
        self.assertEqual("MongoDB", canonical["displayName"])
        self.assertEqual("NATIVE", canonical["runtimeKind"])
        self.assertEqual("REAL_NATIVE", canonical["testLevel"])
        self.assertEqual("PASS", canonical["result"])
        self.assertEqual(
            "22 类真实连接中心与 SQL 工作台逐类型复验：22 类连接和工作台只读查询均通过；"
            "MongoDB 使用 canonical Native API，不进入 JDBC；forbidden=0、datasource 残留=0",
            document["evidenceCatalog"]["ui-real-22-2026-08-31"]["scope"],
        )

    def test_protocol_compatible_types_are_not_promoted_without_their_own_instance(self):
        entries = {entry["dbType"]: entry for entry in matrix_document()["entries"]}
        independent_types = {
            "GREENPLUM", "GAUSSDB", "DORIS", "OCEANBASE_ORACLE", "PRESTO",
            "MONGODB", "SELECTDB", "TDSQL", "POLARDB", "YUGABYTEDB",
            "ALLOYDB", "TIMESCALEDB", "EDB", "NEON", "SUPABASE",
            "AURORA_POSTGRESQL", "PERCONA", "AURORA_MYSQL", "AZURE_SQL",
            "KYUUBI", "STARBURST", "BYCONITY",
        }
        for db_type in independent_types:
            with self.subTest(dbType=db_type):
                self.assertEqual("BLOCKED", entries[db_type]["result"])
                self.assertEqual("STATIC_ONLY", entries[db_type]["testLevel"])


if __name__ == "__main__":
    unittest.main()
