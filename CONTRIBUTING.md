# Contributing

Thank you for contributing to Magic DB AI.

## Before opening a change

- Search existing issues and pull requests to avoid duplicate work.
- Keep changes focused; do not mix unrelated refactors with a fix or feature.
- Never commit credentials, private connection details, runtime databases, logs,
  generated reports, packaged applications, or local AI-tool configuration.
- Add or update automated tests for changed behavior.

## Development checks

Run the checks that cover your change. The main project checks are:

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
