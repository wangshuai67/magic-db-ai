#!/usr/bin/env bash
# scripts/package-public.sh
# 公开仓库的简化打包流程（使用占位符图标与开源 JRE）

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
CLIENT_DIR="$ROOT_DIR/magic-sql-ai-client"

echo "=== Magic DB AI - Public Repository Packaging ==="
echo ""
echo "This script builds desktop installers using placeholder assets."
echo "Official branded builds are produced from the development repository."
echo ""

# 1. Check prerequisites
if ! command -v node &>/dev/null; then
  echo "❌ Node.js not found. Install from https://nodejs.org/"
  exit 1
fi

if ! command -v java &>/dev/null; then
  echo "❌ Java not found. Install JDK 17+ from https://adoptium.net/"
  exit 1
fi

# 2. Build backend JAR
echo "[1/4] Building backend JAR..."
cd "$ROOT_DIR/magic-sql-ai-server"
mvn package -DskipTests -B -q
BOOT_JAR=$(find target -name "*-boot.jar" | head -1)
if [[ ! -f "$BOOT_JAR" ]]; then
  echo "❌ Backend JAR not found after mvn package"
  exit 1
fi
echo "✓ Backend JAR: $BOOT_JAR"

# 3. Stage backend JAR (替代 electron/stage-backend-jar.cjs)
echo "[2/4] Staging backend JAR..."
cd "$CLIENT_DIR"
mkdir -p build/backend
cp "$ROOT_DIR/magic-sql-ai-server/$BOOT_JAR" build/backend/app.jar
echo "✓ Staged to build/backend/app.jar"

# 4. Download JRE if missing (替代 jre:fetch + jre:build)
ARCH=$(uname -m)
case "$ARCH" in
  x86_64|amd64) JRE_ARCH="x64" ;;
  aarch64|arm64) JRE_ARCH="arm64" ;;
  *) echo "❌ Unsupported architecture: $ARCH"; exit 1 ;;
esac

JRE_DIR="jre-$JRE_ARCH"
if [[ ! -d "$JRE_DIR" ]]; then
  echo "[3/4] Downloading JRE for $JRE_ARCH..."
  echo ""
  echo "⚠️  JRE download requires ~200MB and takes a few minutes."
  echo "    Public builds use Eclipse Temurin (AdoptOpenJDK successor)."
  echo ""

  # 从 Adoptium API 获取最新 JRE 21 LTS
  JRE_URL="https://api.adoptium.net/v3/binary/latest/21/ga/linux/$JRE_ARCH/jre/hotspot/normal/eclipse"
  JRE_TAR="$JRE_DIR.tar.gz"

  if ! curl -L -o "$JRE_TAR" "$JRE_URL"; then
    echo "❌ JRE download failed. Please download manually from:"
    echo "   https://adoptium.net/temurin/releases/?version=21&package=jre"
    echo "   Extract to: $CLIENT_DIR/$JRE_DIR"
    exit 1
  fi

  mkdir -p "$JRE_DIR"
  tar -xzf "$JRE_TAR" -C "$JRE_DIR" --strip-components=1
  rm "$JRE_TAR"
  echo "✓ JRE extracted to $JRE_DIR"
else
  echo "[3/4] JRE already present at $JRE_DIR"
fi

# 5. Use placeholder icons if build/ missing
if [[ ! -d "build" ]]; then
  echo ""
  echo "⚠️  build/ directory not found (brand assets excluded from public repo)."
  echo "    Using placeholder icons. Official builds have branded assets."
  echo ""
  mkdir -p build

  # 生成简单的占位符图标（需要 ImageMagick）
  if command -v convert &>/dev/null; then
    convert -size 512x512 xc:#2563eb -gravity center \
      -pointsize 72 -fill white -annotate +0+0 "MDB" \
      build/icon.png
    convert build/icon.png -resize 256x256 build/icon.icns
    convert build/icon.png build/icon.ico
    echo "✓ Generated placeholder icons"
  else
    echo "   ImageMagick not found, skipping icon generation."
    echo "   electron-builder will use default Electron icon."
  fi
fi

# 6. Build frontend + package
echo "[4/4] Building Electron app..."
cd "$CLIENT_DIR"
npm run build  # vite build
npx electron-builder --config.extraMetadata.version="$(node -p "require('./package.json').version")-public"

echo ""
echo "✅ Packaging complete!"
echo ""
echo "Output: $CLIENT_DIR/dist-electron/"
ls -lh dist-electron/*.{dmg,AppImage,deb,exe,zip} 2>/dev/null || echo "(no installers found, check electron-builder logs)"
echo ""
echo "Note: Public builds use placeholder icons and are marked with '-public' suffix."
