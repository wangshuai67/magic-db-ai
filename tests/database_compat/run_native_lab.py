"""CLI for strict, inventory-driven Redis/MongoDB/Kafka/RabbitMQ/ZooKeeper tests."""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path
from typing import Callable, MutableMapping, Sequence

from tests.database_compat.native_lab import (
    NativeApi,
    NativeCaseResult,
    NativeCompatibilityLab,
    NativeLabError,
    NativeStepResult,
    load_native_inventory,
    redact,
    write_results,
)
from tests.native_test_server_runner import RunnerError, load_env_overlay


def main(
    argv: Sequence[str] | None = None,
    *,
    api_factory: Callable[[str], NativeApi] = NativeApi,
    environ: MutableMapping[str, str] | None = None,
) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url")
    parser.add_argument("--config", help="strict private inventory JSON path")
    parser.add_argument("--env-file", help="private KEY=VALUE overlay path")
    parser.add_argument("--auto", action="store_true", help="load MAGIC_TEST_CONFIG_FILE without prompts")
    parser.add_argument("--cases", help="comma-separated case names")
    parser.add_argument("--output", default="/tmp/magicdb-native-real.json")
    args = parser.parse_args(argv)
    env = os.environ if environ is None else environ

    try:
        env_file = args.env_file or (env.get("MAGIC_TEST_CONFIG_FILE") if args.auto else None)
        if args.auto and not env_file:
            raise RunnerError("--auto requires MAGIC_TEST_CONFIG_FILE")
        if env_file:
            load_env_overlay(env_file, env)
        config = args.config or env.get("MAGIC_TEST_SERVER_DATABASES_FILE")
        if not config:
            raise RunnerError("strict native deep lab requires --config or MAGIC_TEST_SERVER_DATABASES_FILE")
        selected = None if args.cases is None else [
            item.strip() for item in args.cases.split(",") if item.strip()
        ]
        if selected is not None and not selected:
            raise NativeLabError("native case selection is empty")
        inventory = load_native_inventory(config, env)
        if selected is not None:
            unknown = sorted(set(selected) - set(inventory))
            if unknown:
                raise NativeLabError(f"unknown native cases: {', '.join(unknown)}")
        base_url = args.base_url or env.get("MAGIC_DB_LAB_BASE_URL") or env.get("MAGIC_TEST_BASE_URL") or "http://127.0.0.1:18081"
        lab = NativeCompatibilityLab(api_factory(str(base_url)), inventory)
        results = lab.run(selected)
        cleanup = [step for step in lab.steps if step.case == "cleanup"]
        write_results(args.output, results, cleanup)
    except (RunnerError, NativeLabError, ValueError) as exc:
        safe = str(redact(exc))[:500]
        failure = NativeCaseResult(
            "runner",
            (NativeStepResult("runner", "configuration", "FAIL", 0.0, safe),),
        )
        write_results(args.output, [failure])
        print(f"[FAIL] runner: {safe}", file=sys.stderr)
        return 2

    for result in results:
        print(f"[{result.status}] {result.case}: {len(result.steps)} steps")
        for step in result.steps:
            suffix = f" - {step.detail}" if step.detail else ""
            print(f"  {step.status} {step.step} ({step.seconds:.3f}s){suffix}")
    if cleanup:
        print(f"[FAIL] cleanup: {len(cleanup)} failed operations")
    print(f"JSON: {Path(args.output)}")
    return 0 if results and all(result.ok for result in results) and not cleanup else 1


if __name__ == "__main__":
    raise SystemExit(main())
