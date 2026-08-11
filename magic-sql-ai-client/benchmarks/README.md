# Deterministic Local Benchmark Runner

This runner turns the Wave 0 benchmark core and deterministic fixtures into an executable local smoke suite. It is intentionally **not** a formal baseline and is not wired into CI.

## Run

From `magic-sql-ai-client`:

```powershell
npm run benchmark:local
```

The default report directory is under the operating-system temp directory. The command prints the absolute JSON and Markdown paths. To keep reports in a chosen directory:

```powershell
node benchmarks/runner/launch.mjs --output-dir=benchmarks/reports/local
```

On Windows PowerShell, use the direct Node launcher for advanced flags because npm may consume unknown long options before forwarding them.

Other options:

```text
--config <path>       Suite/workload configuration
--baseline <path>     Baseline statistics configuration
--thresholds <path>   Advisory threshold configuration
--output-dir=<path>   JSON/Markdown output directory (equals form is launcher-safe)
--enforce             Opt in to a non-zero exit code for threshold failures
--help                Show command help
```

## Configuration separation

- `config/local-suite.json`: fixed suite identity, explicit metadata timestamp, seed, warmup/sample counts, and workload sizes.
- `config/baseline.none.json`: contains no collected values and declares baseline status `none`. Create a separate candidate file only after controlled repeated runs; do not overwrite this template with machine results.
- `config/thresholds.advisory.json`: contains threshold policies only. It is empty and advisory by default, so the package script is not a CI gate.

A custom threshold file may define absolute checks or baseline regression limits using the existing Benchmark Core `ThresholdPolicy` shape. Threshold evaluation is always included in reports. Process failure is opt-in through `--enforce`; configuration/runtime errors return exit code `2`.

## Determinism guarantees

- Workload inputs use one explicit suite seed plus stable workload IDs.
- Fixture generation has no network, production database, credentials, wall-clock timestamp, or non-fixed randomness.
- Warmup and sample counts are explicit; warmups are never included in statistics.
- Metric ordering, report metadata, JSON keys, and report file names are stable inputs.
- Timing uses only the monotonic `performance.now()` clock. Durations naturally vary with machine load, so identical bytes are not promised and a single run must never be described as an improvement or regression.
- The launcher bundles TypeScript with the repository's direct Vite development dependency into an OS temp directory, executes it, and removes the temporary bundle. It does not install packages or access the network.

## Current scope

The suite measures deterministic fixture-generation workloads for large SQL, large schemas, result rows, Redis keys, and Mongo documents. It does not yet measure Electron startup, backend startup, Monaco/AG Grid rendering, or installed-package behavior. Those require later component/E2E runners and controlled machines.
