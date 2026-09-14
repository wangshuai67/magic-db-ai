#!/usr/bin/env bash
# 一键运行三/四层自动化测试（Linux / macOS）。
#
# 与 scripts/test-all.ps1 对齐的执行契约：
#   - Maven 与 Vitest 始终各跑一次，普通失败被记录，后续还能跑的步骤继续跑
#   - Maven package 失败或后端起不来，会阻塞依赖后端的 Python 层
#   - 缺依赖一律显式 SKIPPED，不会假装通过；SKIPPED 与 PASS 在汇总里分开
#   - 最终退出码 = 按执行顺序遇到的第一个非零退出码（跳过不算失败）
#
# 用法：
#   ./scripts/test-all.sh                      # 不依赖外部环境的层全跑，Python 层按配置决定
#   ./scripts/test-all.sh --env local          # 配合 docker compose -f docker-compose.test.yml up -d
#   ./scripts/test-all.sh --skip-python
#   ./scripts/test-all.sh --kafka 127.0.0.1:9092
#
# 说明：Playwright E2E 不在这个脚本里跑。E2E 需要真实浏览器与显示环境，
# 而且公开仓库不包含 e2e/ 套件；需要时单独 npx playwright test。

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKEND_DIR="$ROOT/magic-sql-ai-server"
FRONTEND_DIR="$ROOT/magic-sql-ai-client"
LOG_FILE="$ROOT/test-results.log"

TEST_ENV=""
KAFKA_BOOTSTRAP=""
SKIP_KAFKA=0
SKIP_BACKEND=0
SKIP_FRONTEND=0
SKIP_PYTHON=0

usage() {
    sed -n '2,20p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    exit 0
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --env)            TEST_ENV="${2:-}"; shift 2 ;;
        --env=*)          TEST_ENV="${1#*=}"; shift ;;
        --kafka)          KAFKA_BOOTSTRAP="${2:-}"; shift 2 ;;
        --kafka=*)        KAFKA_BOOTSTRAP="${1#*=}"; shift ;;
        --skip-kafka)     SKIP_KAFKA=1; shift ;;
        --skip-backend)   SKIP_BACKEND=1; shift ;;
        --skip-frontend)  SKIP_FRONTEND=1; shift ;;
        --skip-python)    SKIP_PYTHON=1; shift ;;
        -h|--help)        usage ;;
        *) echo "未知参数：$1（-h 看用法）" >&2; exit 2 ;;
    esac
done

case "$TEST_ENV" in
    ""|local|office|home) ;;
    *) echo "--env 只能是 local / office / home，收到：$TEST_ENV" >&2; exit 2 ;;
esac

OVERALL=0
SKIPPED_LAYERS=()

log() { printf '%s\n' "$*" | tee -a "$LOG_FILE"; }

record_result() {
    local name="$1" code="$2"
    if [[ "$code" -eq 0 ]]; then log "$name : PASS (exit=$code)"; else log "$name : FAIL (exit=$code)"; fi
}

record_skip() {
    local name="$1" reason="$2"
    SKIPPED_LAYERS+=("$name")
    log "$name : SKIPPED ($reason)"
}

# 只在当前还是 0 的时候记录首个非零退出码。
take_exit_code() {
    local code="$1"
    if [[ "$OVERALL" -eq 0 ]]; then OVERALL="$code"; fi
}

have() { command -v "$1" >/dev/null 2>&1; }

# Python profile：命令行 > 已有 MAGIC_TEST_ENV > 默认 local。
PY_PROFILE="${TEST_ENV:-${MAGIC_TEST_ENV:-local}}"
PY_PROFILE="$(printf '%s' "$PY_PROFILE" | tr '[:upper:]' '[:lower:]')"

# 顺序要和 tests/config.py 的 _private_config_candidates 一致。
resolve_profile_config() {
    local profile="$1"
    if [[ -n "${MAGIC_TEST_CONFIG_FILE:-}" && -f "$MAGIC_TEST_CONFIG_FILE" ]]; then
        printf '%s' "$MAGIC_TEST_CONFIG_FILE"; return 0
    fi
    if [[ -n "${MAGIC_DB_PRIVATE_ROOT:-}" && -f "$MAGIC_DB_PRIVATE_ROOT/config/python-$profile.env" ]]; then
        printf '%s' "$MAGIC_DB_PRIVATE_ROOT/config/python-$profile.env"; return 0
    fi
    local sibling="$(dirname "$ROOT")/magic-db-ai-private/config/python-$profile.env"
    if [[ -f "$sibling" ]]; then printf '%s' "$sibling"; return 0; fi
    if [[ "$profile" == "local" && -f "$ROOT/config/python-local.env" ]]; then
        printf '%s' "$ROOT/config/python-local.env"; return 0
    fi
    return 1
}

wait_backend_ready() {
    local url="$1" attempts="${2:-60}"
    for _ in $(seq 1 "$attempts"); do
        sleep 1
        if curl -fsS --max-time 5 "$url" >/dev/null 2>&1; then return 0; fi
    done
    return 1
}

: > "$LOG_FILE"
log "Test run started at $(date -Is)"
log "Execution contract: Maven and Vitest both run; ordinary failures are recorded and runnable later steps continue; backend prerequisite failures block Python; skipped != passed; first nonzero exit wins."

# ------------------------------------------------------------------ 1. 后端
KAFKA_ENABLED=false
if [[ "$SKIP_KAFKA" -eq 0 && -n "$KAFKA_BOOTSTRAP" ]]; then KAFKA_ENABLED=true; fi
if [[ "$KAFKA_ENABLED" != "true" ]]; then KAFKA_BOOTSTRAP=""; fi
export MAGIC_TEST_KAFKA_ENABLED="$KAFKA_ENABLED"
export MAGIC_TEST_KAFKA_BOOTSTRAP_SERVERS="$KAFKA_BOOTSTRAP"

MVN_EXIT=0
if [[ "$SKIP_BACKEND" -eq 1 ]]; then
    record_skip "Backend Maven tests + package" "--skip-backend"
    MVN_EXIT=-1   # 既不算通过也不算失败，后面用它判断能不能起后端
elif ! have mvn; then
    record_skip "Backend Maven tests + package" "mvn not on PATH (需要 Maven 3.9+)"
    MVN_EXIT=-1
else
    echo "[1/4] Running backend Maven tests (Kafka=$KAFKA_ENABLED)..."
    ( cd "$BACKEND_DIR" && mvn package -B -q \
        "-Dkafka.it.enabled=$KAFKA_ENABLED" \
        "-Dkafka.it.bootstrapServers=$KAFKA_BOOTSTRAP" )
    MVN_EXIT=$?
    record_result "Backend Maven tests + package (Kafka=$KAFKA_ENABLED)" "$MVN_EXIT"
    take_exit_code "$MVN_EXIT"
fi

# ------------------------------------------------------------------ 2. 前端
# 这一层故意在 Maven 失败后仍然跑，一次拿到两层结果。
if [[ "$SKIP_FRONTEND" -eq 1 ]]; then
    record_skip "Frontend Vitest tests" "--skip-frontend"
elif ! have npm; then
    record_skip "Frontend Vitest tests" "npm not on PATH (需要 Node 18+)"
elif [[ ! -d "$FRONTEND_DIR/node_modules" ]]; then
    record_skip "Frontend Vitest tests" "node_modules 缺失，先在 magic-sql-ai-client 下 npm install"
else
    echo "[2/4] Running frontend Vitest tests..."
    # vitest 必须在 client 目录下跑，否则会报找不到 @vitejs/plugin-vue。
    ( cd "$FRONTEND_DIR" && npm test )
    NPM_EXIT=$?
    record_result "Frontend Vitest tests" "$NPM_EXIT"
    take_exit_code "$NPM_EXIT"
fi

# ------------------------------------------------------------------ 3. TS 检查
if [[ "$SKIP_FRONTEND" -eq 1 ]]; then
    record_skip "TypeScript check" "--skip-frontend"
elif ! have npx || [[ ! -d "$FRONTEND_DIR/node_modules" ]]; then
    record_skip "TypeScript check" "缺 npx 或 node_modules"
else
    echo "[3/4] Running TypeScript check (vue-tsc --noEmit)..."
    ( cd "$FRONTEND_DIR" && npx vue-tsc --noEmit )
    TSC_EXIT=$?
    record_result "TypeScript check" "$TSC_EXIT"
    take_exit_code "$TSC_EXIT"
fi

# ------------------------------------------------------------------ 4. Python
BACKEND_PID=""
BACKEND_RUNTIME_ROOT=""
cleanup() {
    # 只杀这个脚本自己起的进程，不碰恰好占着 18080 的别人。
    if [[ -n "$BACKEND_PID" ]] && kill -0 "$BACKEND_PID" 2>/dev/null; then
        kill "$BACKEND_PID" 2>/dev/null || true
        wait "$BACKEND_PID" 2>/dev/null || true
    fi
    # 只清理由本脚本 mktemp 创建的隔离目录，绝不触碰用户或仓库数据。
    local temp_base="${TMPDIR:-/tmp}"
    if [[ -n "$BACKEND_RUNTIME_ROOT" && "$BACKEND_RUNTIME_ROOT" == "$temp_base"/magicdb-test-backend.* ]]; then
        rm -rf "$BACKEND_RUNTIME_ROOT"
    fi
}
trap cleanup EXIT INT TERM

PY_CMD=""
for candidate in python3 python py; do
    if have "$candidate"; then PY_CMD="$candidate"; break; fi
done

run_python_layer() {
    if [[ "$SKIP_PYTHON" -eq 1 ]]; then
        record_skip "Python API tests" "--skip-python"; return
    fi
    if [[ -z "$PY_CMD" ]]; then
        record_skip "Python API tests" "no python interpreter on PATH (需要 Python 3.9+)"; return
    fi

    local cfg
    if ! cfg="$(resolve_profile_config "$PY_PROFILE")"; then
        if [[ "$PY_PROFILE" == "local" ]]; then
            record_skip "Python API tests" \
                "no config/python-local.env; 先 docker compose -f docker-compose.test.yml up -d"
        else
            record_skip "Python API tests" \
                "no config/python-$PY_PROFILE.env under MAGIC_DB_PRIVATE_ROOT（真实内网配置不进仓库）"
        fi
        return
    fi

    if [[ "$MVN_EXIT" -gt 0 ]]; then
        record_skip "Python API tests" "Maven package failed"; return
    fi

    local jar
    jar="$(ls -1 "$BACKEND_DIR"/target/magic-sql-ai-server-*-boot.jar 2>/dev/null | head -n 1)"
    if [[ -z "$jar" ]]; then
        # 不带 -boot 的那个是 thin jar，java -jar 会报"没有主清单属性"，所以只认 -boot.jar。
        record_skip "Python API tests" "boot jar missing（先跑 mvn package，别用 --skip-backend）"; return
    fi

    if curl -fsS --max-time 5 "http://localhost:18080/api/datasource/list" >/dev/null 2>&1; then
        log "Reusing backend already listening on 18080"
    else
        echo "[4/4] Starting backend for Python API tests..."
        # 与正式启动脚本保持同一约束：数据源密码加密密钥必须存在。
        # 测试进程只需要会话级临时值，不写入仓库或日志，也不覆盖调用方显式传入的密钥。
        if [[ -z "${MAGIC_SQL_AI_DATASOURCE_SECRET-}" ]]; then
            if have openssl; then
                MAGIC_SQL_AI_DATASOURCE_SECRET="$(openssl rand -base64 32)"
            else
                MAGIC_SQL_AI_DATASOURCE_SECRET="$(head -c 32 /dev/urandom | base64 | tr -d '\r\n')"
            fi
            export MAGIC_SQL_AI_DATASOURCE_SECRET
        fi
        BACKEND_RUNTIME_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/magicdb-test-backend.XXXXXX")"
        MAGIC_SQL_AI_DATA_DIR="$BACKEND_RUNTIME_ROOT/data"; export MAGIC_SQL_AI_DATA_DIR
        MAGIC_SQL_AI_LOG_DIR="$BACKEND_RUNTIME_ROOT/logs"; export MAGIC_SQL_AI_LOG_DIR
        MAGIC_SQL_AI_BACKUP_DIR="$BACKEND_RUNTIME_ROOT/backups"; export MAGIC_SQL_AI_BACKUP_DIR
        MAGIC_SQL_AI_EXPORT_DIR="$BACKEND_RUNTIME_ROOT/exports"; export MAGIC_SQL_AI_EXPORT_DIR
        MAGIC_SQL_AI_DRIVER_DIR="$BACKEND_RUNTIME_ROOT/drivers"; export MAGIC_SQL_AI_DRIVER_DIR
        mkdir -p "$MAGIC_SQL_AI_DATA_DIR" "$MAGIC_SQL_AI_LOG_DIR" "$MAGIC_SQL_AI_BACKUP_DIR" \
            "$MAGIC_SQL_AI_EXPORT_DIR" "$MAGIC_SQL_AI_DRIVER_DIR"
        # Python 回归依赖仓库内的基线 H2 测试夹具（本地账号、SQLite 数据源等）。
        # 复制到隔离目录后启动，既保留完整测试覆盖，又不会修改 tracked 数据库文件。
        local baseline_db="${MAGIC_SQL_AI_TEST_BASELINE_DB:-$ROOT/data/magic-sql-ai.mv.db}"
        if [[ -f "$baseline_db" ]]; then
            cp "$baseline_db" "$MAGIC_SQL_AI_DATA_DIR/magic-sql-ai.mv.db"
        fi
        java -jar "$jar" >"$ROOT/test-backend.log" 2>&1 &
        BACKEND_PID=$!
        log "Backend process started : PID=$BACKEND_PID"
        if ! wait_backend_ready "http://localhost:18080/api/datasource/list" 60; then
            record_result "Backend startup for Python tests (readiness timeout)" 1
            take_exit_code 1
            record_skip "Python API tests" "backend readiness timeout（见 test-backend.log）"
            return
        fi
        record_result "Backend startup for Python tests" 0
    fi

    log "Python profile config : $cfg"
    echo "[4/4] Running Python API regression tests (profile=$PY_PROFILE)..."
    ( cd "$ROOT" && MAGIC_TEST_ENV="$PY_PROFILE" "$PY_CMD" -m tests.run_all --env "$PY_PROFILE" )
    local code=$?
    # run_all.py 退出码：0=全过, 1=有失败, 2=无通过, 3=有跳过
    if [[ "$code" -eq 3 ]]; then
        record_result "Python API tests ($PY_CMD, profile=$PY_PROFILE) - INCOMPLETE (some tests skipped)" "$code"
    else
        record_result "Python API tests ($PY_CMD, profile=$PY_PROFILE)" "$code"
    fi
    take_exit_code "$code"
}

run_python_layer

# ------------------------------------------------------------------ 汇总
log ""
if [[ "${#SKIPPED_LAYERS[@]}" -gt 0 ]]; then
    # 跳过不等于通过：单独列出来，避免 exit 0 被读成"全绿"。
    # ${arr[*]} 只取 IFS 的第一个字符，想要 ", " 得单独补空格。
    log "Skipped layers (${#SKIPPED_LAYERS[@]}): $(IFS=,; printf '%s' "${SKIPPED_LAYERS[*]}" | sed 's/,/, /g')"
    log "Skipped is NOT passed - see the SKIPPED lines above for the reason."
fi
log "Overall exit code: $OVERALL"
log "Test run finished at $(date -Is)"

if [[ "$OVERALL" -lt 0 ]]; then OVERALL=0; fi
exit "$OVERALL"
