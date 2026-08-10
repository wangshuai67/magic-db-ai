#!/usr/bin/env bash
set -euo pipefail

no_start=false
case "${1:-}" in
  '') ;;
  --no-start) no_start=true ;;
  *) printf 'Usage: %s [--no-start]\n' "$0" >&2; exit 2 ;;
esac

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
client_root="$repository_root/magic-sql-ai-client"
if [[ ! -f "$client_root/package.json" ]]; then
  printf '%s\n' 'magic-sql-ai-client/package.json was not found.' >&2
  exit 1
fi
if [[ ! -d "$client_root/node_modules" ]]; then
  printf '%s\n' 'Frontend dependencies are missing. Run npm ci in magic-sql-ai-client first.' >&2
  exit 1
fi

printf '%s\n' 'Frontend dependencies are ready.'
if [[ "$no_start" == true ]]; then
  exit 0
fi
if ! command -v npm >/dev/null 2>&1; then
  printf '%s\n' 'npm was not found. Install Node.js and npm, then run this script again.' >&2
  exit 1
fi

cd "$client_root"
exec npm run dev
