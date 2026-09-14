from __future__ import annotations

import copy
import csv
import hashlib
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts/generate_database_type_matrix.py"
SPEC = importlib.util.spec_from_file_location("generate_database_type_matrix", SCRIPT)
assert SPEC and SPEC.loader
matrix_generator = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = matrix_generator
SPEC.loader.exec_module(matrix_generator)

ENUM_PATH = ROOT / "magic-sql-ai-server/src/main/java/com/magicsqlai/enums/DbTypeEnum.java"
CANONICAL_PATH = ROOT / "docs/data/99种数据库逐类型核验矩阵-2026-08-25.json"
TASK_PATH = ROOT / "docs/data/测试服务器Agent整改任务-2026-08-25.json"
MARKDOWN_PATH = ROOT / "docs/99种数据库逐类型核验矩阵-2026-08-25.md"


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


class DatabaseTypeMatrixCanonicalTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.enum_types = matrix_generator.parse_db_type_enum(ENUM_PATH)
        cls.canonical = load_json(CANONICAL_PATH)
        cls.task_document = load_json(TASK_PATH)

    def empty_task_document(self) -> dict:
        task = copy.deepcopy(self.task_document)
        task["executionBackfill"] = []
        return task

    def valid_mongodb_backfill(self) -> dict:
        entry = next(item for item in self.canonical["entries"] if item["dbType"] == "TIMESCALEDB")
        backfill = {
            "taskId": "P1-NETWORK-9",
            "dbType": "TIMESCALEDB",
            **{
                field: copy.deepcopy(entry[field])
                for field in matrix_generator.BACKFILL_FIELDS
            },
            "sensitivePatternCount": 0,
            "cleanupResidualCount": 0,
            "legacyConflictDisposition": "PRESERVE",
        }
        latest_date = max(
            date.fromisoformat(entry["evidenceAsOf"]),
            date.fromisoformat(self.canonical["asOf"]),
        )
        backfill["evidenceAsOf"] = (latest_date + timedelta(days=1)).isoformat()
        backfill["stageResults"]["IDENTITY"] = "PASS"
        backfill["stageResults"]["WRITE"] = "NA"
        backfill["conclusion"] = "TimescaleDB deterministic canonical merge evidence."
        return backfill

    def test_parser_accepts_deprecated_javadoc_before_mongodb_alias(self) -> None:
        mongo_alias = next(item for item in self.enum_types if item.db_type == "MONGODB")

        self.assertEqual("MongoDB", mongo_alias.display_name)
        self.assertEqual("NATIVE", mongo_alias.runtime_kind)

    def test_real_canonical_matches_all_99_enum_types_and_summary(self) -> None:
        matrix_generator.validate_matrix(self.canonical, self.enum_types)

        self.assertEqual(99, len(self.enum_types))
        self.assertEqual("MYSQL", self.enum_types[0].db_type)
        self.assertEqual("CHROMA", self.enum_types[-1].db_type)
        self.assertEqual(
            [enum_type.db_type for enum_type in self.enum_types],
            [entry["dbType"] for entry in self.canonical["entries"]],
        )
        self.assertEqual(
            self.canonical["summary"],
            matrix_generator.recompute_summary(
                self.canonical["entries"],
                self.canonical["policy"],
                self.canonical["summary"]["conflictCounts"],
            ),
        )

    def test_mongodb_alias_cannot_claim_native_product_evidence(self) -> None:
        entries = {entry["dbType"]: entry for entry in self.canonical["entries"]}
        alias = entries["MONGODB"]
        canonical = entries["MONGODB_NATIVE"]

        self.assertEqual("NATIVE", alias["runtimeKind"])
        self.assertEqual("STATIC_ONLY", alias["applicability"])
        self.assertEqual("STATIC_CONTRACT", alias["verificationProfile"])
        self.assertEqual("BLOCKED", alias["status"])
        for stage in ("DRIVER", "CONNECT", "QUERY", "UI"):
            self.assertNotEqual("PASS", alias["stageResults"][stage], stage)
        self.assertEqual("MongoDB", canonical["displayName"])
        self.assertEqual("NATIVE", canonical["runtimeKind"])
        self.assertEqual("PASS", canonical["status"])
        self.assertNotEqual("STATIC_ONLY", canonical["applicability"])

    def test_p1_network_task_keeps_eight_non_mongodb_types(self) -> None:
        task = next(
            item for item in self.canonical["agentTasks"] if item["taskId"] == "P1-NETWORK-9"
        )

        self.assertEqual(
            [
                "TIMESCALEDB",
                "PERCONA",
                "CRATEDB",
                "QDRANT",
                "WEAVIATE",
                "CHROMA",
                "PULSAR",
                "ROCKETMQ",
            ],
            task["scopeDbTypes"],
        )
        self.assertNotIn("MONGODB", task["scopeDbTypes"])
        self.assertNotIn("MONGODB_NATIVE", task["scopeDbTypes"])
        self.assertEqual("恢复 8 条远端链路并执行精确产品只读复验。", task["objective"])
        self.assertEqual("8 项分别有 TCP 与精确身份证据。", task["acceptance"][0])

    def test_real_task_contract_and_39_backfills_are_explicit(self) -> None:
        expected_task_statuses = {
            "P0-DRIVER-7": "PENDING",
            "P0-PRODUCT-METADATA-2": "PENDING",
            "P0-UI-HIVE-TIMEOUT": "PENDING",
            "P1-NETWORK-9": "COMPLETED",
            "P1-AUTH-AND-INSTANCE-3": "COMPLETED",
            "P1-PRODUCT-CODE-2": "PENDING",
            "P1-LEGACY-PARTIAL-12": "IN_PROGRESS",
            "P1-TDENGINE-DEEP-RETEST": "COMPLETED",
            "P2-INSTALL-8": "BLOCKED",
            "HOLD-CLOUD-LICENSE-37": "DEFERRED",
            "P1-READONLY-CAMPAIGN-11": "COMPLETED",
            "P1-EMBEDDED-DEEP-2": "COMPLETED",
        }
        expected_pass = {
            "STARROCKS",
            "TDENGINE",
            "REDIS",
            "TIMESCALEDB",
            "CRATEDB",
            "RABBITMQ",
            "ROCKETMQ",
            "PULSAR",
            "QDRANT",
            "MILVUS",
            "WEAVIATE",
            "CHROMA",
            "MARIADB",
            "POSTGRESQL",
            "SQLSERVER",
            "CLICKHOUSE",
            "COCKROACHDB",
            "OPENGAUSS",
            "TIDB",
            "OCEANBASE",
            "SQLITE",
            "H2",
            "SCYLLADB",
        }
        expected_static = {
            "GREENPLUM",
            "DORIS",
            "OCEANBASE_ORACLE",
            "APACHE_KYLIN",
            "BABELFISH",
            "KYUUBI",
            "STARBURST",
            "BYCONITY",
        }

        self.assertEqual(
            list(matrix_generator.TASK_EXECUTION_STATUS_ORDER),
            self.canonical["policy"]["executionStatusValues"],
        )
        self.assertEqual(
            list(matrix_generator.TASK_EXECUTION_STATUS_ORDER),
            list(self.canonical["agentExecutionContract"]["executionStatusDefinitions"]),
        )
        self.assertEqual(
            expected_task_statuses,
            {task["taskId"]: task["executionStatus"] for task in self.canonical["agentTasks"]},
        )
        required_fields = self.canonical["agentExecutionContract"]["evidenceBackfill"]["requiredFields"]
        self.assertEqual(list(matrix_generator.BACKFILL_CONTRACT_FIELDS), required_fields)
        self.assertEqual(
            list(matrix_generator.BACKFILL_CONTRACT_FIELDS),
            list(self.task_document["executionBackfillTemplate"]),
        )

        backfills = self.task_document["executionBackfill"]
        self.assertEqual(39, len(backfills))
        self.assertEqual(expected_pass, {item["dbType"] for item in backfills if item["status"] == "PASS"})
        self.assertEqual(
            {item["dbType"] for item in backfills} - expected_pass,
            {item["dbType"] for item in backfills if item["status"] == "BLOCKED"},
        )
        self.assertEqual(
            expected_static,
            {item["dbType"] for item in backfills if item["applicability"] == "STATIC_ONLY"},
        )
        self.assertEqual(
            {item["dbType"] for item in backfills} - expected_static,
            {item["dbType"] for item in backfills if item["applicability"] == "CURRENT_REAL"},
        )
        self.assertTrue(all(item["cleanupResidualCount"] == 0 for item in backfills))
        self.assertTrue(all(item["sensitivePatternCount"] >= 0 for item in backfills))
        self.assertEqual(
            {"TDENGINE", "MILVUS"},
            {
                item["dbType"]
                for item in backfills
                if item["legacyConflictDisposition"] == "RESOLVED"
            },
        )

        merged = matrix_generator.merge_execution_backfill(
            self.canonical,
            self.task_document,
            self.enum_types,
        )
        merged_by_type = {entry["dbType"]: entry for entry in merged["entries"]}
        self.assertEqual("PROFILE_NARROWER_NEW_PASS", merged_by_type["STARROCKS"]["legacyConflictKind"])
        self.assertIn("不外推", merged_by_type["STARROCKS"]["conclusion"])
        self.assertEqual("NONE", merged_by_type["TDENGINE"]["legacyConflictKind"])
        self.assertEqual("DEEP_API", merged_by_type["TDENGINE"]["verificationProfile"])
        self.assertEqual("PASS", merged_by_type["TDENGINE"]["stageResults"]["WRITE"])
        self.assertEqual("BLOCKED", merged_by_type["DUCKDB"]["stageResults"]["DRIVER"])
        self.assertEqual("BLOCKED", merged_by_type["DUCKDB"]["stageResults"]["CONNECT"])
        self.assertEqual("NONE", merged_by_type["MILVUS"]["legacyConflictKind"])
        for entry in merged["entries"]:
            self.assertNotIn("cleanupResidualCount", entry)
            self.assertNotIn("sensitivePatternCount", entry)
            self.assertNotIn("legacyConflictDisposition", entry)

    def test_invalid_task_execution_status_is_rejected(self) -> None:
        matrix = copy.deepcopy(self.canonical)
        matrix["agentTasks"][0]["executionStatus"] = "DONE"
        with self.assertRaisesRegex(
            matrix_generator.MatrixValidationError,
            "executionStatus has invalid value 'DONE'",
        ):
            matrix_generator.validate_matrix(matrix, self.enum_types, validate_summary=False)

    def test_enum_order_mismatch_is_rejected(self) -> None:
        matrix = copy.deepcopy(self.canonical)
        matrix["entries"][0], matrix["entries"][1] = matrix["entries"][1], matrix["entries"][0]
        matrix["entries"][0]["ordinal"] = 1
        matrix["entries"][1]["ordinal"] = 2

        with self.assertRaisesRegex(
            matrix_generator.MatrixValidationError,
            "must follow DbTypeEnum order",
        ):
            matrix_generator.validate_matrix(matrix, self.enum_types, validate_summary=False)

    def test_backfill_requires_explicit_status_and_applicability(self) -> None:
        task = self.empty_task_document()
        backfill = self.valid_mongodb_backfill()
        del backfill["status"]
        del backfill["applicability"]
        task["executionBackfill"] = [backfill]

        with self.assertRaisesRegex(
            matrix_generator.MatrixValidationError,
            r"missing required fields: \['applicability', 'status'\]",
        ):
            matrix_generator.merge_execution_backfill(
                self.canonical,
                task,
                self.enum_types,
            )

    def test_backfill_template_must_match_required_contract_fields(self) -> None:
        task = self.empty_task_document()
        del task["executionBackfillTemplate"]["cleanupResidualCount"]
        with self.assertRaisesRegex(
            matrix_generator.MatrixValidationError,
            "fields must exactly match the backfill contract order",
        ):
            matrix_generator.merge_execution_backfill(self.canonical, task, self.enum_types)

    def test_backfill_counts_are_non_negative_and_terminal_cleanup_is_zero(self) -> None:
        cases = (
            ("sensitivePatternCount", -1, "must be a non-negative integer"),
            ("sensitivePatternCount", True, "must be a non-negative integer"),
            ("cleanupResidualCount", -1, "must be a non-negative integer"),
            ("cleanupResidualCount", 1, "must be 0 for terminal backfill status"),
        )
        for field, value, message in cases:
            with self.subTest(field=field, value=value):
                task = self.empty_task_document()
                backfill = self.valid_mongodb_backfill()
                backfill[field] = value
                task["executionBackfill"] = [backfill]
                with self.assertRaisesRegex(matrix_generator.MatrixValidationError, message):
                    matrix_generator.merge_execution_backfill(
                        self.canonical,
                        task,
                        self.enum_types,
                    )

    def test_resolved_legacy_conflict_is_restricted_to_tdengine_and_milvus(self) -> None:
        task = self.empty_task_document()
        backfill = self.valid_mongodb_backfill()
        backfill["legacyConflictDisposition"] = "RESOLVED"
        backfill["status"] = "PASS"
        backfill["verificationProfile"] = "DEEP_API"
        task["executionBackfill"] = [backfill]
        with self.assertRaisesRegex(
            matrix_generator.MatrixValidationError,
            "RESOLVED is only allowed for TDENGINE and MILVUS",
        ):
            matrix_generator.merge_execution_backfill(self.canonical, task, self.enum_types)

    def test_newer_complete_backfill_merges_and_recomputes_summary(self) -> None:
        task = self.empty_task_document()
        backfill = self.valid_mongodb_backfill()
        original = next(item for item in self.canonical["entries"] if item["dbType"] == "TIMESCALEDB")
        replacement_status = "FAIL" if original["status"] != "FAIL" else "BLOCKED"
        backfill["status"] = replacement_status
        task["executionBackfill"] = [backfill]

        merged = matrix_generator.merge_execution_backfill(
            self.canonical,
            task,
            self.enum_types,
        )
        actual = next(item for item in merged["entries"] if item["dbType"] == "TIMESCALEDB")

        self.assertEqual(backfill["evidenceAsOf"], merged["asOf"])
        self.assertEqual(replacement_status, actual["status"])
        self.assertEqual(backfill["conclusion"], actual["conclusion"])
        self.assertIn("P1-NETWORK-9", actual["taskIds"])
        self.assertEqual(
            self.canonical["summary"]["statusCounts"][original["status"]] - 1,
            merged["summary"]["statusCounts"][original["status"]],
        )
        self.assertEqual(
            self.canonical["summary"]["statusCounts"][replacement_status] + 1,
            merged["summary"]["statusCounts"][replacement_status],
        )
        matrix_generator.validate_matrix(merged, self.enum_types)

    def test_same_day_conflict_fails_identically_regardless_of_input_order(self) -> None:
        first = self.valid_mongodb_backfill()
        second = copy.deepcopy(first)
        second["conclusion"] = "Conflicting same-day conclusion."
        errors = []

        for records in ([first, second], [second, first]):
            task = self.empty_task_document()
            task["executionBackfill"] = records
            with self.assertRaises(matrix_generator.MatrixValidationError) as raised:
                matrix_generator.merge_execution_backfill(
                    self.canonical,
                    task,
                    self.enum_types,
                )
            errors.append(str(raised.exception))

        self.assertEqual(errors[0], errors[1])
        self.assertEqual(
            f"same-day conflicting backfill for TIMESCALEDB on {first['evidenceAsOf']}",
            errors[0],
        )

    def test_static_contract_cannot_pass_or_replace_real_evidence(self) -> None:
        task = self.empty_task_document()
        static_pass = self.valid_mongodb_backfill()
        static_pass.update(
            status="PASS",
            applicability="STATIC_ONLY",
            verificationProfile="STATIC_CONTRACT",
        )
        task["executionBackfill"] = [static_pass]

        with self.assertRaisesRegex(
            matrix_generator.MatrixValidationError,
            "STATIC_CONTRACT must not be PASS",
        ):
            matrix_generator.merge_execution_backfill(self.canonical, task, self.enum_types)

        static_blocked = copy.deepcopy(static_pass)
        static_blocked["status"] = "BLOCKED"
        task["executionBackfill"] = [static_blocked]
        with self.assertRaisesRegex(
            matrix_generator.MatrixValidationError,
            "must not replace real evidence for TIMESCALEDB",
        ):
            matrix_generator.merge_execution_backfill(self.canonical, task, self.enum_types)

    def test_markdown_generation_is_deterministic_and_preserves_manual_prose(self) -> None:
        manual_note = "- 人工说明：此行不属于 canonical 生成区，必须原样保留。"
        source = MARKDOWN_PATH.read_text(encoding="utf-8").replace(
            "- profile 规则：",
            manual_note + "\n- profile 规则：",
            1,
        )

        rendered = matrix_generator.render_markdown(self.canonical, source)
        text = rendered.decode("utf-8")

        self.assertEqual(len(matrix_generator.MARKDOWN_REGION_NAMES), text.count("<!-- BEGIN GENERATED:"))
        self.assertEqual(len(matrix_generator.MARKDOWN_REGION_NAMES), text.count("<!-- END GENERATED:"))
        self.assertIn(manual_note, text)
        self.assertIn("schemaVersion：`1`；asOf：`2026-08-31`", text)
        self.assertIn("PASS 31；PARTIAL 11；FAIL 1；BLOCKED 56", text)
        self.assertIn("CURRENT_REAL 38；CARRIED_REAL 15；STATIC_ONLY 46", text)
        self.assertIn("|`NONE`|80|", text)
        self.assertIn("|`PROFILE_NARROWER_NEW_PASS`|1|`STARROCKS`|", text)
        self.assertIn("## 5. 12 个 Agent 任务", text)
        self.assertNotIn("## 5. 10 个 Agent 任务", text)
        self.assertIn("|`P1-NETWORK-9`|`P1`|`COMPLETED`|", text)
        self.assertIn("|`P2-INSTALL-8`|`P2`|`BLOCKED`|", text)
        matrix_region = text.split(
            "<!-- BEGIN GENERATED: canonical-matrix -->\n",
            1,
        )[1].split("\n<!-- END GENERATED: canonical-matrix -->", 1)[0]
        matrix_rows = [
            line
            for line in matrix_region.splitlines()
            if line.startswith("|") and line.split("|", 2)[1].isdigit()
        ]
        self.assertEqual(99, len(matrix_rows))
        self.assertTrue(matrix_rows[0].startswith("|1|`MYSQL`|"))
        self.assertTrue(matrix_rows[-1].startswith("|99|`CHROMA`|"))
        self.assertEqual(rendered, matrix_generator.render_markdown(self.canonical, text))

    def test_markdown_generation_rejects_unpaired_markers(self) -> None:
        source = MARKDOWN_PATH.read_text(encoding="utf-8")
        source += "\n<!-- BEGIN GENERATED: canonical-summary -->\n"
        with self.assertRaisesRegex(
            matrix_generator.MatrixValidationError,
            "must have exactly one marker pair",
        ):
            matrix_generator.render_markdown(self.canonical, source)

    def test_write_and_check_generate_csv_and_synced_task_without_losing_backfill(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            canonical_path = directory / "matrix.json"
            csv_path = directory / "matrix.csv"
            task_path = directory / "task.json"
            markdown_path = directory / "matrix.md"
            canonical_path.write_bytes(matrix_generator.render_json(self.canonical))
            task = self.empty_task_document()
            backfill = self.valid_mongodb_backfill()
            task["executionBackfill"] = [backfill]
            task_path.write_bytes(matrix_generator.render_json(task))
            csv_path.write_text("stale\n", encoding="utf-8")
            markdown_path.write_text(MARKDOWN_PATH.read_text(encoding="utf-8"), encoding="utf-8")
            paths = matrix_generator.GenerationPaths(
                enum=ENUM_PATH,
                canonical=canonical_path,
                csv=csv_path,
                task=task_path,
                markdown=markdown_path,
            )

            artifacts = matrix_generator.build_artifacts(paths)
            self.assertEqual(4, len(matrix_generator.check_artifacts(paths, artifacts)))
            matrix_generator.write_artifacts(paths, artifacts)
            self.assertEqual([], matrix_generator.check_artifacts(paths, artifacts))

            generated_matrix = load_json(canonical_path)
            generated_task = load_json(task_path)
            generated_markdown = markdown_path.read_text(encoding="utf-8")
            rows = list(csv.DictReader(io.StringIO(csv_path.read_text(encoding="utf-8"))))
            self.assertEqual(99, len(rows))
            self.assertEqual("MYSQL", rows[0]["dbType"])
            self.assertEqual("CHROMA", rows[-1]["dbType"])
            self.assertIn("<!-- BEGIN GENERATED: canonical-matrix -->", generated_markdown)
            self.assertIn(f"`{backfill['evidenceAsOf']}`", generated_markdown)
            self.assertEqual(generated_matrix["policy"], generated_task["contracts"]["policy"])
            self.assertEqual(generated_matrix["agentTasks"], generated_task["agentTasks"])
            self.assertEqual(generated_matrix["entries"], generated_task["entries"])
            self.assertEqual([backfill], generated_task["executionBackfill"])
            self.assertEqual(
                hashlib.sha256(canonical_path.read_bytes()).hexdigest(),
                generated_task["matrixArtifactSha256"],
            )

            rebuilt = matrix_generator.build_artifacts(paths)
            self.assertEqual(artifacts, rebuilt)
            with redirect_stdout(io.StringIO()):
                exit_code = matrix_generator.main(
                    [
                        "--enum",
                        str(ENUM_PATH),
                        "--canonical",
                        str(canonical_path),
                        "--csv",
                        str(csv_path),
                        "--task",
                        str(task_path),
                        "--markdown",
                        str(markdown_path),
                        "--check",
                    ]
                )
            self.assertEqual(0, exit_code)


if __name__ == "__main__":
    unittest.main()
