# Contributing

Thank you for contributing to Magic DB AI.

## Before opening a change

- Search existing issues and pull requests to avoid duplicate work.
- Keep changes focused; do not mix unrelated refactors with a fix or feature.
- Never commit credentials, private connection details, runtime databases, logs,
  generated reports, packaged applications, or local AI-tool configuration.
- Describe how you verified your change by hand (see below — this snapshot ships
  without test code, so automated suites cannot be your evidence here).

## Development checks

This repository is a snapshot generated from the development repository, and test
code is deliberately excluded by `scripts/public-snapshot-manifest.json`
(`tests/`, `magic-sql-ai-client/e2e/`, `magic-sql-ai-server/src/test/`, and every
`*.spec.*` / `*.test.*` file). Those suites are bound to internal test-database
hosts and accounts, which must not ship publicly.

What that means in practice: `mvn test` runs zero tests and `npx vitest run`
finds no spec files. A green result from either is **not** evidence that anything
passes. There is no `scripts/test-all.ps1` in this snapshot.

The checks that do work here:

```powershell
# Type check and build the frontend
cd magic-sql-ai-client
npx vue-tsc --noEmit
npm run build

# Compile the backend
cd ..\magic-sql-ai-server
mvn package -DskipTests
```

Then run the app (see "从源码运行" in the README) and exercise the path you
changed against a real database. State in the pull request which database type
and version you used and which flows you walked through. Maintainers add the
matching automated tests in the development repository before merging.

For documentation-only changes, verify links, commands, and examples manually.
For public-source preparation, run:

```powershell
.\scripts\create-public-snapshot.ps1 -Destination <empty-directory> -WhatIf
node .\scripts\verify-public-snapshot.mjs <snapshot-directory>
```

## Pull requests

Describe the user-visible behavior, implementation scope, and verification
performed. Call out known limitations and any checks that could not be run.
Keep generated evidence and large binary artifacts out of the pull request.

By contributing, you agree that your contributions are licensed under the MIT
License in this repository.
