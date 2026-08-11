# Benchmark Core

This directory contains deterministic, side-effect-free building blocks for future performance suites. It does not run Electron, start services, access production data, read secrets, or collect a formal baseline.

## Statistical method

- Samples must be finite, non-negative numbers.
- P50 and P95 use linear interpolation at position `(sampleCount - 1) * percentile` on a sorted copy.
- Standard deviation is the population standard deviation.
- Threshold comparisons are inclusive (`lte` and `gte`).
- Relative regression is positive when performance gets worse and negative when it improves. A positive baseline is required.

## Reproducibility rules

- Fixture generators require or default to a deterministic seed.
- Report timestamps, run IDs, environment metadata, and baseline status are explicit inputs.
- JSON keys and metric IDs are sorted for stable machine-readable output.
- The current high-load development machine must not be used to create or claim a formal baseline.

## Future runner contract

A later task may add package scripts and real benchmark runners. Those runners should use `thresholdExitCode` so any failed metric produces process exit code `1`, while passing or unbudgeted metrics produce `0`.
