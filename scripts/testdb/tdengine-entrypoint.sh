#!/bin/sh
set -eu

if [ "${TAOS_QUERY_USE_MEMORY_POOL:-}" != "" ]; then
  printf '\nqueryUseMemoryPool %s\n' "$TAOS_QUERY_USE_MEMORY_POOL" >> /etc/taos/taos.cfg
fi

exec /usr/bin/entrypoint.sh "$@"
