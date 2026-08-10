# Contributing

Thank you for contributing to Magic DB AI.

## Before opening a change

- Search existing issues and pull requests to avoid duplicate work.
- Keep changes focused; do not mix unrelated refactors with a fix or feature.
- Never commit credentials, private connection details, runtime databases, logs,
  generated reports, packaged applications, or local AI-tool configuration.
- Add or update automated tests for changed behavior.

## Development checks

Run the checks that cover your change. Unit tests need no database:

```powershell
# Backend tests
cd magic-sql-ai-server
mvn test

# Frontend checks
cd ..\magic-sql-ai-client
npx vue-tsc --noEmit
npx vitest run

# Repository-level regression entry point
cd ..
.\scripts\test-all.ps1
```

`test-all.ps1` skips the database-dependent layers explicitly when no test
database is reachable, so a run without containers is not a false green. To
cover those layers, start the throwaway test databases first — six containers
bound to `127.0.0.1` with publicly known credentials, never for real use:

```bash
docker compose -f docker-compose.test.yml up -d
python -m tests.run_all --env local
```

See [`docs/本地测试环境搭建.md`](docs/本地测试环境搭建.md) for ports, the
`config/python-local.env` defaults, and how to point the suites at your own
databases instead.

The end-to-end suite (`magic-sql-ai-client/e2e/`) is bound to an internal
environment and is not part of the public snapshot, so E2E results are not
expected on a pull request. State which database type and version you exercised
by hand instead.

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

## Developer Certificate of Origin

By contributing to this project, you certify that:

- The contribution was created in whole or in part by you and you have the
  right to submit it under the MIT License; or
- The contribution is based upon previous work that, to the best of your
  knowledge, is covered under an appropriate open source license and you have
  the right under that license to submit that work with modifications, whether
  created in whole or in part by you, under the MIT License; or
- The contribution was provided directly to you by some other person who
  certified (1) or (2) and you have not modified it.

This certification is made under the [Developer Certificate of Origin v1.1](https://developercertificate.org/).

## License and commercial use

By contributing, you agree that your contributions are licensed under the MIT
License in this repository. You acknowledge that this project follows an
open-core model: community contributions under the MIT License may be
incorporated into both the open-source edition and future commercial or
enterprise editions published by the project maintainers.

