# Desktop Packaging from Public Repository

The public repository **cannot produce official branded installers** because brand assets (`build/` directory with icons, installer scripts, and entitlements) are excluded from the snapshot.

You have two options:

## Option 1: Official Builds (Recommended for distribution)

Official branded builds are produced from the **development repository** only. These include:
- Official brand icons and splash screens
- Code-signed binaries (macOS/Windows)
- Proper installer scripts with brand-specific customization

If you need official builds, please contact the maintainers.

## Option 2: Community Builds (For development/testing)

You can build unbranded "community edition" installers from this public repository using placeholder assets.

### Prerequisites

- Node.js 18+ and npm
- Java 17+ (for backend build)
- ImageMagick (optional, for placeholder icon generation)

### Build Steps

```bash
# 1. Clone and install dependencies
git clone <this-repo>
cd magic-db-ai-public
cd magic-sql-ai-client && npm install && cd ..

# 2. Run the public packaging script
chmod +x scripts/package-public.sh
./scripts/package-public.sh
```

The script will:
1. Build the backend JAR (`mvn package`)
2. Stage it to `build/backend/app.jar`
3. Download Eclipse Temurin JRE 21 (~200MB, one-time)
4. Generate placeholder icons if ImageMagick is available
5. Build the Electron app with `-public` version suffix

Output: `magic-sql-ai-client/dist-electron/`

### Windows Users

Use Git Bash or WSL to run the shell script, or manually execute the equivalent commands in PowerShell:

```powershell
# Build backend
cd magic-sql-ai-server
mvn package -DskipTests

# Stage JAR
cd ..\magic-sql-ai-client
New-Item -ItemType Directory -Force -Path build\backend
Copy-Item ..\magic-sql-ai-server\target\*-boot.jar build\backend\app.jar

# Download JRE manually from https://adoptium.net/temurin/releases/?version=21&package=jre
# Extract to: magic-sql-ai-client\jre-x64\

# Build frontend + package
npm run build
npx electron-builder
```

### Differences from Official Builds

| Feature | Official Build | Community Build |
|---------|---------------|-----------------|
| Icons | Branded assets | Generic placeholder |
| Code Signing | Signed (macOS/Windows) | Unsigned |
| Installer Branding | Custom NSIS/DMG | Electron defaults |
| Version Suffix | Clean (e.g., `2026.8.601`) | `-public` suffix |
| Support | Official channels | Community-driven |

### Troubleshooting

**"backend JAR not found"**: Ensure Maven build succeeds (`mvn package` exit 0)

**"JRE download failed"**: Download manually from [Adoptium](https://adoptium.net/temurin/releases/?version=21&package=jre) and extract to `jre-x64/` (or `jre-arm64/` on ARM)

**"electron-builder error"**: Check that Node.js version is 18+ (`node --version`)

**macOS "damaged app" warning**: Unsigned apps must be opened via right-click → Open (Intel) or need Gatekeeper disable (Apple Silicon)
