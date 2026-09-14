"""CLI runner for the real application-level multi-database matrix."""
from __future__ import annotations

import argparse
import json
import os
import sys
from dataclasses import asdict
from pathlib import Path
from typing import Callable, MutableMapping, Sequence

from tests.database_compat.lab import (
    LabError,
    MagicDbApi,
    load_cases_from_config,
    redact_payload,
    run_matrix,
    select_cases,
)


def main(
    argv: Sequence[str] | None = None,
    *,
    api_factory: Callable[[str], MagicDbApi] = lambda base_url: MagicDbApi(base_url, timeout=150),
    environ: MutableMapping[str, str] | None = None,
) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url")
    parser.add_argument("--databases")
    parser.add_argument("--config", help="strict private JDBC inventory JSON path")
    parser.add_argument("--json", action="store_true", help="print machine-readable results")
    parser.add_argument("--output", help="optional redacted JSON output path")
    args = parser.parse_args(argv)
    env = os.environ if environ is None else environ

    try:
        config = args.config or env.get("MAGIC_DB_LAB_CONFIG")
        if not config:
            raise LabError("strict JDBC lab requires --config or MAGIC_DB_LAB_CONFIG")
        cases = select_cases(load_cases_from_config(config, require_strict=True), args.databases or env.get("MAGIC_DB_LAB_DATABASES"))
        if not cases:
            raise LabError("database selection produced an empty list")
    except LabError as exc:
        print(f"[FAIL] runner: {exc}", file=sys.stderr)
        if args.output:
            Path(args.output).parent.mkdir(parents=True, exist_ok=True)
            Path(args.output).write_text(json.dumps(redact_payload({"status": "fail", "error": str(exc)}), ensure_ascii=False, indent=2), encoding="utf-8")
        return 2

    base_url = args.base_url or env.get("MAGIC_DB_LAB_BASE_URL") or "http://127.0.0.1:18081"
    results = run_matrix(api_factory(base_url), cases)
    report = [asdict(result) | {"ok": result.ok} for result in results]
    if args.output:
        Path(args.output).parent.mkdir(parents=True, exist_ok=True)
        Path(args.output).write_text(json.dumps(redact_payload(report), ensure_ascii=False, indent=2), encoding="utf-8")
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        for result in results:
            status = "PASS" if result.ok else "FAIL"
            duration = sum(step.seconds for step in result.steps)
            print(f"[{status}] {result.key}: {len(result.steps)} steps, {duration:.2f}s")
            for step in result.steps:
                suffix = f" - {step.detail}" if step.detail else ""
                print(f"  {'OK' if step.ok else 'FAIL'} {step.name} ({step.seconds:.3f}s){suffix}")
        print(f"SUMMARY {sum(result.ok for result in results)}/{len(results)} databases")
    return 0 if results and all(result.ok for result in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
