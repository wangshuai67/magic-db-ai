#!/usr/bin/env bash
# 一键运行后端、前端、API 与浏览器自动化测试（Linux / macOS）。
#
# 与 scripts/test-all.ps1 对齐的执行契约：
#   - Maven、Vitest、typecheck 与启用的 E2E 各跑一次；普通失败不阻止仍可运行的后续步骤
#   - Maven package 或 readiness 失败只阻塞依赖真实后端的 Python / real E2E
#   - 默认 hermetic E2E 独立运行 npm run test:e2e:ci，不依赖 Maven、后端或 Python
#   - E2E 只有显式 skip 才记 SKIPPED；默认 hermetic 缺 npm/node_modules/e2e 时记 FAIL，避免假绿
#   - 最终退出码 = 按执行顺序遇到的第一个非零退出码；汇总区分 PASS / FAIL / SKIPPED
#
# 用法：
#   ./scripts/test-all.sh                                  # 默认 hermetic Chromium UI 门禁
#   ./scripts/test-all.sh --env local --e2e-mode real      # Python 与 real E2E 共享后端
#   ./scripts/test-all.sh --e2e-mode real --e2e-project firefox
#   ./scripts/test-all.sh --e2e-mode skip --skip-python
#   ./scripts/test-all.sh --kafka 127.0.0.1:9092
#
# E2E 模式：hermetic（mock API、默认）、real（真实后端）或 skip（显式跳过）。
# 资源保护开关：--skip-backend、--skip-frontend、--skip-python、--skip-kafka。

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKEND_DIR="$ROOT/magic-sql-ai-server"
FRONTEND_DIR="$ROOT/magic-sql-ai-client"
LOG_FILE="$ROOT/test-results.log"

TEST_ENV=""
KAFKA_BOOTSTRAP=""
E2E_MODE="hermetic"
E2E_PROJECT="chromium"
SKIP_KAFKA=0
SKIP_BACKEND=0
SKIP_FRONTEND=0
SKIP_PYTHON=0

usage() {
    sed -n '2,19p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    exit 0
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --env)            TEST_ENV="${2:-}"; shift 2 ;;
        --env=*)          TEST_ENV="${1#*=}"; shift ;;
        --kafka)          KAFKA_BOOTSTRAP="${2:-}"; shift 2 ;;
        --kafka=*)        KAFKA_BOOTSTRAP="${1#*=}"; shift ;;
        --e2e-mode)
            [[ $# -ge 2 && -n "${2:-}" ]] || { echo "--e2e-mode 需要参数" >&2; exit 2; }
            E2E_MODE="$2"; shift 2 ;;
        --e2e-mode=*)     E2E_MODE="${1#*=}"; shift ;;
        --e2e-project)
            [[ $# -ge 2 && -n "${2:-}" ]] || { echo "--e2e-project 需要参数" >&2; exit 2; }
            E2E_PROJECT="$2"; shift 2 ;;
        --e2e-project=*)  E2E_PROJECT="${1#*=}"; shift ;;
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
case "$E2E_MODE" in
    hermetic|real|skip) ;;
    *) echo "--e2e-mode 只能是 hermetic / real / skip，收到：$E2E_MODE" >&2; exit 2 ;;
esac
if [[ -z "$E2E_PROJECT" ]]; then
    echo "--e2e-project 不能为空" >&2
    exit 2
fi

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
log "Execution contract: Maven, Vitest, typecheck, and enabled E2E each run once; ordinary failures are recorded and runnable later steps continue; backend prerequisite failures block only Python/real E2E; skipped != passed; first nonzero exit wins."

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
    echo "[1/5] Running backend Maven tests (Kafka=$KAFKA_ENABLED)..."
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
    echo "[2/5] Running frontend Vitest tests..."
    # vitest 必须在 client 目录下跑，否则会报找不到 @vitejs/plugin-vue。
    ( cd "$FRONTEND_DIR" && npm test )
    NPM_EXIT=$?
    record_result "Frontend Vitest tests" "$NPM_EXIT"
    take_exit_code "$NPM_EXIT"
fi

# ------------------------------------------------------------------ 3. TS 检查
if [[ "$SKIP_FRONTEND" -eq 1 ]]; then
    record_skip "TypeScript check" "--skip-frontend"
elif ! have npm || [[ ! -d "$FRONTEND_DIR/node_modules" ]]; then
    record_skip "TypeScript check" "缺 npm 或 node_modules"
else
    echo "[3/5] Running frontend TypeScript check..."
    ( cd "$FRONTEND_DIR" && npm run typecheck )
    TSC_EXIT=$?
    record_result "TypeScript check" "$TSC_EXIT"
    take_exit_code "$TSC_EXIT"
fi

# ------------------------------------------------------------------ 4. 真实后端与 Python
BACKEND_PID=""
BACKEND_RUNTIME_ROOT=""
BACKEND_READY=0
BACKEND_ATTEMPTED=0
BACKEND_FAILURE_REASON=""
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

ensure_backend_ready() {
    if [[ "$BACKEND_READY" -eq 1 ]]; then return 0; fi
    if [[ "$BACKEND_ATTEMPTED" -eq 1 ]]; then return 1; fi
    BACKEND_ATTEMPTED=1

    if have curl && curl -fsS --max-time 5 "http://localhost:18080/api/datasource/list" >/dev/null 2>&1; then
        BACKEND_READY=1
        log "Reusing backend already listening on 18080"
        return 0
    fi
    if [[ "$MVN_EXIT" -gt 0 ]]; then
        BACKEND_FAILURE_REASON="Maven package failed"
        return 1
    fi

    local jar="" candidate
    for candidate in "$BACKEND_DIR"/target/magic-sql-ai-server-*-boot.jar; do
        if [[ -f "$candidate" ]]; then jar="$candidate"; break; fi
    done
    if [[ -z "$jar" ]]; then
        # 不带 -boot 的是 thin jar，java -jar 会报“没有主清单属性”，所以只认 -boot.jar。
        BACKEND_FAILURE_REASON="boot jar missing（先跑 mvn package，别用 --skip-backend）"
        return 1
    fi
    if ! have java; then
        BACKEND_FAILURE_REASON="java not on PATH（需要 Java 17+）"
        record_result "Backend startup for dependent tests" 1
        take_exit_code 1
        return 1
    fi
    if ! have curl; then
        BACKEND_FAILURE_REASON="curl not on PATH，无法执行 readiness 检查"
        record_result "Backend startup for dependent tests" 1
        take_exit_code 1
        return 1
    fi

    echo "[4/5] Starting backend for Python/real E2E tests..."
    # 测试进程只使用会话级临时密钥和隔离数据目录，不覆盖调用方配置。
    if [[ -z "${MAGIC_SQL_AI_DATASOURCE_SECRET-}" ]]; then
        if have openssl; then
            MAGIC_SQL_AI_DATASOURCE_SECRET="$(openssl rand -base64 32)"
        else
            MAGIC_SQL_AI_DATASOURCE_SECRET="$(head -c 32 /dev/urandom | base64 | tr -d '\r\n')"
        fi
        export MAGIC_SQL_AI_DATASOURCE_SECRET
    fi
    if ! BACKEND_RUNTIME_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/magicdb-test-backend.XXXXXX")"; then
        BACKEND_FAILURE_REASON="failed to create isolated backend runtime directory"
        record_result "Backend startup for dependent tests" 1
        take_exit_code 1
        return 1
    fi
    MAGIC_SQL_AI_DATA_DIR="$BACKEND_RUNTIME_ROOT/data"; export MAGIC_SQL_AI_DATA_DIR
    MAGIC_SQL_AI_LOG_DIR="$BACKEND_RUNTIME_ROOT/logs"; export MAGIC_SQL_AI_LOG_DIR
    MAGIC_SQL_AI_BACKUP_DIR="$BACKEND_RUNTIME_ROOT/backups"; export MAGIC_SQL_AI_BACKUP_DIR
    MAGIC_SQL_AI_EXPORT_DIR="$BACKEND_RUNTIME_ROOT/exports"; export MAGIC_SQL_AI_EXPORT_DIR
    MAGIC_SQL_AI_DRIVER_DIR="$BACKEND_RUNTIME_ROOT/drivers"; export MAGIC_SQL_AI_DRIVER_DIR
    if ! mkdir -p "$MAGIC_SQL_AI_DATA_DIR" "$MAGIC_SQL_AI_LOG_DIR" "$MAGIC_SQL_AI_BACKUP_DIR" \
        "$MAGIC_SQL_AI_EXPORT_DIR" "$MAGIC_SQL_AI_DRIVER_DIR"; then
        BACKEND_FAILURE_REASON="failed to initialize isolated backend runtime directories"
        record_result "Backend startup for dependent tests" 1
        take_exit_code 1
        return 1
    fi
    # Python 回归依赖仓库内的基线 H2 测试夹具；复制后启动，不修改 tracked 数据。
    local baseline_db="${MAGIC_SQL_AI_TEST_BASELINE_DB:-$ROOT/data/magic-sql-ai.mv.db}"
    if [[ -f "$baseline_db" ]]; then
        cp "$baseline_db" "$MAGIC_SQL_AI_DATA_DIR/magic-sql-ai.mv.db"
    fi
    java -jar "$jar" >"$ROOT/test-backend.log" 2>&1 &
    BACKEND_PID=$!
    log "Backend process started : PID=$BACKEND_PID"
    if ! wait_backend_ready "http://localhost:18080/api/datasource/list" 60; then
        BACKEND_FAILURE_REASON="backend readiness timeout（见 test-backend.log）"
        record_result "Backend startup for dependent tests" 1
        take_exit_code 1
        return 1
    fi
    BACKEND_READY=1
    record_result "Backend startup for dependent tests" 0
    return 0
}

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
    if ! ensure_backend_ready; then
        record_skip "Python API tests" "$BACKEND_FAILURE_REASON"
        return
    fi

    log "Python profile config : $cfg"
    echo "[4/5] Running Python API regression tests (profile=$PY_PROFILE)..."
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

run_e2e_layer() {
    if [[ "$E2E_MODE" == "skip" ]]; then
        echo "[5/5] Skipping Playwright E2E tests (--e2e-mode skip)."
        record_skip "Playwright E2E tests" "--e2e-mode skip"
        return
    fi

    local unavailable=""
    if ! have npm; then
        unavailable="npm not on PATH；安装 Node.js 18+ 后在 magic-sql-ai-client 运行 npm install"
    elif [[ ! -d "$FRONTEND_DIR/node_modules" ]]; then
        unavailable="node_modules 缺失；在 magic-sql-ai-client 运行 npm install"
    elif [[ ! -d "$FRONTEND_DIR/e2e" ]]; then
        unavailable="e2e 套件缺失于 $FRONTEND_DIR/e2e；请使用完整源码检出"
    elif [[ "$E2E_MODE" == "real" ]] && ! have npx; then
        unavailable="npx not on PATH；请重新安装 Node.js/npm"
    fi
    if [[ -n "$unavailable" ]]; then
        echo "[5/5] Playwright E2E tests cannot run: $unavailable"
        record_result "Playwright E2E tests ($E2E_MODE prerequisites)" 1
        take_exit_code 1
        return
    fi

    local code
    if [[ "$E2E_MODE" == "hermetic" ]]; then
        echo "[5/5] Running hermetic Playwright UI gate..."
        ( cd "$FRONTEND_DIR" && npm run test:e2e:ci )
        code=$?
        record_result "Playwright E2E tests (hermetic)" "$code"
    elif ! ensure_backend_ready; then
        echo "[5/5] Real Playwright E2E tests cannot run: $BACKEND_FAILURE_REASON"
        record_result "Playwright E2E tests (real, project=$E2E_PROJECT)" 1
        take_exit_code 1
        return
    else
        echo "[5/5] Running real Playwright E2E tests (project=$E2E_PROJECT)..."
        if [[ -z "${MAGIC_LOCAL_PASSWORD-}" ]]; then
            echo "      MAGIC_LOCAL_PASSWORD not set; leaving it unset for test-level authentication skips"
        fi
        ( cd "$FRONTEND_DIR" && npx playwright test "--project=$E2E_PROJECT" )
        code=$?
        record_result "Playwright E2E tests (real, project=$E2E_PROJECT)" "$code"
    fi
    take_exit_code "$code"
}

run_python_layer
run_e2e_layer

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
