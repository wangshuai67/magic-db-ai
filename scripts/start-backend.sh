#!/usr/bin/env bash
set -euo pipefail
umask 077

no_start=false
case "${1:-}" in
  '') ;;
  --no-start) no_start=true ;;
  *) printf 'Usage: %s [--no-start]\n' "$0" >&2; exit 2 ;;
esac

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -z "${MAGIC_DB_PRIVATE_ROOT:-}" ]]; then
  sibling_private_root="$(cd "$(dirname "$repository_root")" && pwd)/magic-db-ai-private"
  if [[ -f "$sibling_private_root/README.md" ]]; then
    MAGIC_DB_PRIVATE_ROOT="$sibling_private_root"
    export MAGIC_DB_PRIVATE_ROOT
  fi
fi

if [[ -n "${MAGIC_DB_PRIVATE_ROOT:-}" ]]; then
  runtime_root="$MAGIC_DB_PRIVATE_ROOT/runtime"
else
  runtime_root="${HOME}/.magic-sql-ai/dev"
fi

data_dir="$runtime_root/server-data"
log_dir="$runtime_root/logs"
backup_dir="$runtime_root/backups"
export_dir="$runtime_root/exports"
driver_dir="$runtime_root/drivers"
mkdir -p "$data_dir" "$log_dir" "$backup_dir" "$export_dir" "$driver_dir"

secret_file="$data_dir/datasource-secret"
legacy_secret_file="$repository_root/magic-sql-ai-server/.dev-secret"
resolved_value="${MAGIC_SQL_AI_DATASOURCE_SECRET-}"
persist_resolved_value=false
if [[ -z "$resolved_value" && -s "$secret_file" ]]; then
  IFS= read -r resolved_value < "$secret_file" || true
fi
if [[ -z "$resolved_value" && -s "$legacy_secret_file" ]]; then
  IFS= read -r resolved_value < "$legacy_secret_file" || true
  [[ -n "$resolved_value" ]] && persist_resolved_value=true
fi
if [[ -z "$resolved_value" ]]; then
  if command -v openssl >/dev/null 2>&1; then
    resolved_value="$(openssl rand -base64 32)"
  else
    resolved_value="$(head -c 32 /dev/urandom | base64 | tr -d '\r\n')"
  fi
  persist_resolved_value=true
fi
if [[ "$persist_resolved_value" == true ]]; then
  printf '%s' "$resolved_value" > "$secret_file"
  chmod 600 "$secret_file" 2>/dev/null || true
fi

printf -v MAGIC_SQL_AI_DATASOURCE_SECRET '%s' "$resolved_value"
export MAGIC_SQL_AI_DATASOURCE_SECRET
unset resolved_value
MAGIC_SQL_AI_DATA_DIR="$data_dir"; export MAGIC_SQL_AI_DATA_DIR
MAGIC_SQL_AI_LOG_DIR="$log_dir"; export MAGIC_SQL_AI_LOG_DIR
MAGIC_SQL_AI_BACKUP_DIR="$backup_dir"; export MAGIC_SQL_AI_BACKUP_DIR
MAGIC_SQL_AI_EXPORT_DIR="$export_dir"; export MAGIC_SQL_AI_EXPORT_DIR
MAGIC_SQL_AI_DRIVER_DIR="$driver_dir"; export MAGIC_SQL_AI_DRIVER_DIR

printf '%s\n' 'Backend environment is ready (secret value hidden).'
printf 'Runtime root: %s\n' "$runtime_root"
if [[ -n "${MAGIC_DB_PRIVATE_ROOT:-}" ]]; then
  printf '%s\n' 'Private overlay: configured through MAGIC_DB_PRIVATE_ROOT.'
else
  printf '%s\n' 'Private overlay: not configured; using the user profile runtime directory.'
fi

if [[ "$no_start" == true ]]; then
  exit 0
fi
if ! command -v mvn >/dev/null 2>&1; then
  printf '%s\n' 'Maven was not found. Install Maven or add mvn to PATH, then run this script again.' >&2
  exit 1
fi

cd "$repository_root/magic-sql-ai-server"
exec mvn spring-boot:run
