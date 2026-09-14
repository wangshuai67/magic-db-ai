#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd -- "$SCRIPT_DIR/../.." && pwd)
CATALOG="$SCRIPT_DIR/catalog.tsv"
WAIT_TIMEOUT=${MAGIC_TESTDB_WAIT_TIMEOUT:-900}

usage() {
  cat <<'EOF'
Usage:
  scripts/testdb/switch-db.sh list
  scripts/testdb/switch-db.sh status
  scripts/testdb/switch-db.sh stop
  scripts/testdb/switch-db.sh <database>
  scripts/testdb/switch-db.sh resolve <database>

Examples:
  scripts/testdb/switch-db.sh mysql
  scripts/testdb/switch-db.sh iotdb
  scripts/testdb/switch-db.sh oceanbase
  scripts/testdb/switch-db.sh stop

Only one magic-test-* database type is kept running. Images and named volumes remain.
EOF
}

catalog_rows() {
  awk -F '\t' 'NF >= 8 && $1 !~ /^#/ { print }' "$CATALOG"
}

canonical_key() {
  case "${1,,}" in
    postgres) echo postgresql ;;
    spark-thrift) echo spark ;;
    dm8) echo dm ;;
    gbase8s) echo gbase ;;
    *) echo "${1,,}" ;;
  esac
}

resolve_row() {
  local key
  key=$(canonical_key "$1")
  catalog_rows | awk -F '\t' -v key="$key" 'tolower($1) == key { print; found=1; exit } END { if (!found) exit 1 }'
}

list_databases() {
  printf '%-15s %-24s %-22s %s\n' KEY DATABASE ENDPOINT NOTE
  printf '%-15s %-24s %-22s %s\n' '---------------' '------------------------' '----------------------' '----'
  while IFS=$'\t' read -r key display _compose _profile _service endpoint _auth note; do
    printf '%-15s %-24s %-22s %s\n' "$key" "$display" "$endpoint" "$note"
  done < <(catalog_rows)
}

running_test_containers() {
  docker ps --format '{{.Names}}' | grep '^magic-test-' | sort || true
}

stop_all() {
  local containers=()
  mapfile -t containers < <(running_test_containers)
  if ((${#containers[@]} == 0)); then
    echo 'No running magic-test-* containers.'
    return
  fi
  echo "Stopping ${#containers[@]} magic-test-* container(s)..."
  docker stop "${containers[@]}"
}

wait_until_ready() {
  local container_id=$1 display=$2
  local deadline=$((SECONDS + WAIT_TIMEOUT))
  while ((SECONDS < deadline)); do
    local state health
    state=$(docker inspect --format '{{.State.Status}}' "$container_id" 2>/dev/null || true)
    health=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$container_id" 2>/dev/null || true)
    case "$state:$health" in
      running:healthy|running:none)
        echo "$display is ready (state=$state, health=$health)."
        return 0
        ;;
      exited:*|dead:*)
        echo "$display failed to start (state=$state). Recent logs:" >&2
        docker logs --tail 120 "$container_id" >&2 || true
        return 1
        ;;
    esac
    sleep 5
  done
  echo "Timed out after ${WAIT_TIMEOUT}s waiting for $display. Recent logs:" >&2
  docker logs --tail 120 "$container_id" >&2 || true
  return 1
}

show_status() {
  local names=()
  mapfile -t names < <(docker ps -a --format '{{.Names}}' | grep '^magic-test-' | sort || true)
  if ((${#names[@]} == 0)); then
    echo 'No magic-test-* containers have been created.'
    return
  fi
  docker ps -a --filter 'name=magic-test-' --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
}

command=${1:-}
case "$command" in
  list)
    list_databases
    exit 0
    ;;
  status)
    show_status
    exit 0
    ;;
  stop)
    stop_all
    exit 0
    ;;
  resolve)
    [[ $# -eq 2 ]] || { usage >&2; exit 2; }
    resolve_row "$2" || { echo "Unknown database: $2" >&2; exit 2; }
    exit 0
    ;;
  ''|-h|--help|help)
    usage
    exit 0
    ;;
esac

row=$(resolve_row "$command") || {
  echo "Unknown database: $command" >&2
  echo "Run '$0 list' to see available names." >&2
  exit 2
}
IFS=$'\t' read -r key display compose_file profile service endpoint auth note <<< "$row"

cd "$REPO_ROOT"
[[ -f "$compose_file" ]] || { echo "Compose file not found: $compose_file" >&2; exit 1; }

stop_all

echo "Starting only $display ($key)..."
docker compose -f "$compose_file" --profile "$profile" up -d "$service"
container_id=$(docker compose -f "$compose_file" --profile "$profile" ps -q "$service")
[[ -n "$container_id" ]] || { echo "Container id not found for $service" >&2; exit 1; }
wait_until_ready "$container_id" "$display"

cat <<EOF
Connection:
  Database: $display
  Endpoint: $endpoint
  Auth:     $auth
  Note:     $note
Stop with: scripts/testdb/switch-db.sh stop
EOF
