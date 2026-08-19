# Desktop Packaging

The public repository contains the desktop packaging assets and toolchain, including:

- application icons, the NSIS installer script, macOS entitlements, and license text under `magic-sql-ai-client/build/`;
- backend JAR staging and target JRE validation under `magic-sql-ai-client/electron/`;
- pinned JRE recipes, download checksums, runtime probes, and installer checks under `magic-sql-ai-client/scripts/`.

A fresh clone can therefore build desktop packages. A locally built package is not automatically an official release: official releases additionally require a fixed source tag, a clean build environment, release validation, artifact checksums, and maintainer publication.

## Current signing status

The repository does not contain signing certificates or notarization credentials. Without credentials supplied securely by the build environment, Electron Builder produces unsigned packages.

The currently published macOS packages are unsigned and unnotarized. Intel users may be able to use **Open** from Finder's context menu; Apple Silicon distribution remains blocked by Gatekeeper. Do not describe current macOS artifacts as signed or notarized.

## Prerequisites

- Node.js 18+ and npm;
- Java 17+ and Maven 3.9+ for the backend build;
- network access for `npm ci`, Maven dependencies, and initial JRE preparation;
- the native packaging toolchain required by the target platform.

Build on the target operating system. The bundled JRE is platform-specific and `jlink` does not produce Windows, macOS, and Linux runtimes interchangeably from one host.

## Install dependencies

```bash
cd magic-sql-ai-client
npm ci
```

Use `npm ci`, not `npm install`, for release candidates so dependencies match `package-lock.json`.

## Prepare the bundled JRE

From `magic-sql-ai-client/`:

```bash
npm run jre:fetch
```

`jre:fetch` prepares `jre-<arch>/` using this order:

1. reuse an existing runtime only when it matches `scripts/jre-recipe.json`;
2. download a matching entry from `scripts/jre-manifest.json` and verify its SHA-256;
3. on the current platform, build the pinned runtime locally with `jlink`.

On macOS, prepare both package architectures before building the configured x64 and arm64 targets:

```bash
npm run jre:fetch -- --all-mac
```

The JRE preparation step is separate from the Electron build commands. Neither `electron:build` nor `electron:build:full` implicitly runs `jre:fetch`.

## Build desktop packages

From `magic-sql-ai-client/`:

```bash
# Use an existing backend *-boot.jar, stage it, then package the app
npm run electron:build

# Build the backend first, stage its *-boot.jar, then package the app
npm run electron:build:full
```

Both commands:

- run the frontend type check;
- build Vite with `ELECTRON=true` and relative asset paths;
- stage the unique backend boot JAR at `build/backend/app.jar`;
- validate that the bundled JRE matches the target OS and architecture;
- invoke the repository-pinned Electron Builder dependency.

`electron:build` still bundles the prepared JRE; the difference is that it does not run Maven first. `electron:build:full` runs the backend Maven package step before staging and packaging.

Generated artifacts are written to:

```text
magic-sql-ai-client/dist-electron/
```

Targets are defined in `magic-sql-ai-client/package.json`:

- Windows: NSIS installer and portable ZIP, x64;
- macOS: DMG, x64 and arm64;
- Linux: AppImage, DEB, and RPM, x64.

## Validate a release candidate

Prepare the JRE first, then run the strongest packaged-app gate from `magic-sql-ai-client/`:

```bash
npm run verify:packaging
```

This builds the backend and desktop package, verifies the packaged bundle, and runs the installed-app smoke test. It is platform-sensitive and may install or launch the generated application.

On Windows, the public static installer regression check is also available:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File magic-sql-ai-client/scripts/verify-installer.ps1
```

Static installer checks do not replace a real Windows VM or machine test covering installation, startup, backend readiness, paths containing spaces, uninstall behavior, and the absence of unexpected elevation.

Before publishing, also run the repository test entry point from the repository root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/test-all.ps1
```

```bash
bash scripts/test-all.sh
```

A release-required test layer that is skipped or reported as incomplete must not be treated as a passing release gate.

## Legacy helper

`scripts/package-public.sh` is a legacy compatibility helper. It does not use the complete pinned-JRE and packaged-app verification workflow documented above and must not be used to produce release artifacts. Use `jre:fetch`, `electron:build:full`, and `verify:packaging` instead.

## Release checklist

Before publishing an artifact:

1. build from a clean checkout at an immutable release tag;
2. confirm `package.json`, `package-lock.json`, the tag, and the displayed application version agree;
3. prepare and validate the target-platform JRE;
4. run tests, bundle verification, and installed-app smoke tests;
5. sign and notarize where supported, or label the artifact explicitly as unsigned;
6. publish SHA-256 checksums and record the source commit for every artifact;
7. never store signing keys, notarization credentials, or model/data-source secrets in the repository.

## Troubleshooting

**Backend JAR is missing or ambiguous**: run the Maven package step and remove stale boot JARs from `magic-sql-ai-server/target/`. Staging intentionally fails unless exactly one `*-boot.jar` is available.

**Bundled JRE is missing or has the wrong platform/architecture**: rerun `npm run jre:fetch` on the target platform. Do not copy a runtime from another operating system.

**JRE checksum validation fails**: do not bypass the check. Confirm the artifact and update `jre-manifest.json` only after verifying the intended binary.

**macOS reports that the app is damaged**: current packages are unsigned and unnotarized. This is a release-signing limitation, not a JRE download problem.
