# Contributing

Thank you for contributing to Magic DB AI.

## Before opening a change

- Search existing issues and pull requests to avoid duplicate work.
- Keep changes focused; do not mix unrelated refactors with a fix or feature.
- Never commit credentials, private connection details, runtime databases, logs,
  generated reports, packaged applications, or local AI-tool configuration.
- Add or update automated tests for changed behavior.

## Development checks

Install the test dependencies once:

```powershell
python -m pip install -r requirements-test.txt
cd magic-sql-ai-client
npm ci
npx playwright install chromium
cd ..
```

Run the checks that cover your change. The repository-level entry point runs
backend Maven, frontend typecheck/Vitest, Python API regression when its selected
environment is available, and the hermetic Chromium UI gate by default:

```powershell
.\scripts\test-all.ps1 -E2EMode Hermetic
.\scripts\test-all.ps1 -E2EMode Real -E2EProject chromium
.\scripts\test-all.ps1 -E2EMode Skip
```

```bash
./scripts/test-all.sh --e2e-mode hermetic
./scripts/test-all.sh --e2e-mode real --e2e-project chromium
./scripts/test-all.sh --e2e-mode skip
```

Only an explicit E2E skip is reported as `SKIPPED`; a missing default hermetic
suite, Node installation, `node_modules`, or browser is a failure. Run that UI
gate alone with `cd magic-sql-ai-client && npm run test:e2e:ci`.

Hermetic tests mock backend APIs and are the PR/CI gate. Real E2E requires a
running backend, configured databases, and local authentication. Visual tests
use platform-specific screenshot baselines (`npm run test:e2e:visual`) and are
not part of the default gate. For Python API and real database coverage, start
the throwaway databases with `docker compose -f docker-compose.test.yml up -d`
and select the local profile (`-TestEnv local` or `--env local`). See
[`docs/本地测试环境搭建.md`](docs/本地测试环境搭建.md) for details.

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

