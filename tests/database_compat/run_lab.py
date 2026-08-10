"""CLI runner for the real application-level multi-database matrix."""
from __future__ import annotations

import argparse
import json
import os
from dataclasses import asdict

from tests.database_compat.lab import MagicDbApi, build_local_cases, run_matrix, select_cases


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default=os.environ.get("MAGIC_DB_LAB_BASE_URL", "http://127.0.0.1:18081"))
    parser.add_argument("--databases", default=os.environ.get("MAGIC_DB_LAB_DATABASES"))
    parser.add_argument("--json", action="store_true", help="print machine-readable results")
    args = parser.parse_args()

    cases = select_cases(build_local_cases(), args.databases)
    results = run_matrix(MagicDbApi(args.base_url, timeout=150), cases)
    if args.json:
        print(json.dumps([asdict(result) | {"ok": result.ok} for result in results], ensure_ascii=False, indent=2))
    else:
        for result in results:
            status = "PASS" if result.ok else "FAIL"
            duration = sum(step.seconds for step in result.steps)
            print(f"[{status}] {result.key}: {len(result.steps)} steps, {duration:.2f}s")
            for step in result.steps:
                suffix = f" - {step.detail}" if step.detail else ""
                print(f"  {'OK' if step.ok else 'FAIL'} {step.name} ({step.seconds:.3f}s){suffix}")
        print(f"SUMMARY {sum(result.ok for result in results)}/{len(results)} databases")
    return 0 if all(result.ok for result in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
