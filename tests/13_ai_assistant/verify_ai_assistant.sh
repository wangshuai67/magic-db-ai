#!/usr/bin/env bash
# AI 助手 端到端结果验证（DeepSeek 真实调用）
#
# 不只看「有没有返回」，而是验证返回的**内容类别**是否符合该组合的产品语义：
#   draft_only  → 必须返回 SQL 文本；且必须**没有**执行（无数据行）
#   read_only   → 必须调用只读工具、必须返回真实数据行；数值需与直连 SQL 的 ground truth 一致
#   agent_tools → 同上，且允许多轮工具
#
# 用法：bash tests/13_ai_assistant/verify_ai_assistant.sh [BASE_URL] [DS_ID]
set -uo pipefail

BASE="${1:-http://localhost:18080}"
DS="${2:-1}"
OUT="$(cd "$(dirname "$0")" && pwd)/results"
mkdir -p "$OUT"

PASS=0; FAIL=0; SKIP=0
declare -a FAILED_CASES=()

log()  { printf '%s\n' "$*"; }
ok()   { PASS=$((PASS+1)); printf '  \033[32mPASS\033[0m %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); FAILED_CASES+=("$1 — $2"); printf '  \033[31mFAIL\033[0m %s\n        原因: %s\n' "$1" "$2"; }
skip() { SKIP=$((SKIP+1)); printf '  \033[33mSKIP\033[0m %s (%s)\n' "$1" "$2"; }

# ---------- ground truth：直连执行，拿到权威数值 ----------
log "=== 0. Ground truth（直连 SQL 执行）==="
GT_FILE="$OUT/ground_truth.json"
curl -s -m 30 -X POST "$BASE/api/sql/execute" \
  -H 'Content-Type: application/json' \
  -d "{\"dataSourceId\":$DS,\"sql\":\"SELECT COUNT(*) AS c FROM customer\",\"limit\":10}" > "$GT_FILE"

GT_COUNT=$(grep -oE '"c"[: ]*[0-9]+' "$GT_FILE" | grep -oE '[0-9]+$' | head -1)
if [ -z "$GT_COUNT" ]; then
  GT_COUNT=$(grep -oE '[0-9]+' "$GT_FILE" | head -1)
fi
log "  customer 实际行数 = ${GT_COUNT:-UNKNOWN}"
[ -n "$GT_COUNT" ] && ok "ground truth 可用" || bad "ground truth" "无法从 /api/sql/execute 取到 COUNT"

# ---------- A. draft_only：只返回 SQL，不执行 ----------
log ""
log "=== A. draft_only —— 必须返回 SQL，且不得执行 ==="

check_sql_only() {
  local name="$1" endpoint="$2" payload="$3"
  local file="$OUT/${name}.json"
  local req="$OUT/${name}.req.json"
  # 必须走文件：内联 -d 传含中文的 body 会被 shell 引用破坏，服务端只会回
  # 「请求体格式错误」，看起来像接口 bug，实际是测试脚本自己发了非法 JSON
  printf '%s' "$payload" > "$req"
  curl -s -m 120 -X POST "$BASE$endpoint" \
    -H 'Content-Type: application/json; charset=UTF-8' -d @"$req" > "$file"

  if ! grep -q '"success":true' "$file"; then
    bad "$name" "接口未成功: $(head -c 200 "$file")"; return
  fi
  # 必须含 SQL 关键字
  if grep -qiE 'SELECT|INSERT|UPDATE|CREATE|WITH' "$file"; then
    ok "$name 返回了 SQL 文本"
  else
    bad "$name" "响应中找不到 SQL 关键字: $(head -c 300 "$file")"; return
  fi
  # 不得出现真实结果集结构（执行才会有 rows/columns 数组）
  if grep -qE '"rows"[: ]*\[' "$file"; then
    bad "$name" "draft_only 竟返回了结果集 rows[]，说明发生了执行"
  else
    ok "$name 未执行（无 rows[]）"
  fi
}

# 注意：字段名是 description（AiSqlGenerateDTO），不是 question —— 写错会得到 400 而非校验提示
check_sql_only "A1_generate_sql" "/api/ai/generate-sql" \
  "{\"dataSourceId\":$DS,\"description\":\"统计 customer 表的总行数\"}"

check_sql_only "A2_optimize_sql" "/api/ai/optimize-sql" \
  "{\"dataSourceId\":$DS,\"sql\":\"SELECT * FROM orders WHERE 1=1\"}"

# A1 生成的 SQL 不只要「像 SQL」，还要真的可执行且结果等于 ground truth。
# 这一步把「返回了 SQL」升级成「返回了正确的 SQL」。
log ""
log "--- A1b: 把生成的 SQL 真的执行一遍，比对 ground truth ---"
GEN_SQL=$(grep -oE '"sql":"[^"]*"' "$OUT/A1_generate_sql.json" | head -1 | sed 's/^"sql":"//; s/"$//')
if [ -z "$GEN_SQL" ]; then
  skip "A1b_generated_sql_correct" "未取到生成的 SQL"
else
  log "  生成的 SQL: $GEN_SQL"
  printf '{"dataSourceId":%s,"sql":"%s","limit":10}' "$DS" "$GEN_SQL" > "$OUT/A1b.req.json"
  curl -s -m 30 -X POST "$BASE/api/sql/execute" \
    -H 'Content-Type: application/json; charset=UTF-8' -d @"$OUT/A1b.req.json" > "$OUT/A1b_exec.json"
  if grep -q '"success":true' "$OUT/A1b_exec.json" && grep -qF "$GT_COUNT" "$OUT/A1b_exec.json"; then
    ok "A1b 生成的 SQL 可执行，且结果 = ground truth($GT_COUNT)"
  else
    bad "A1b_generated_sql_correct" "生成的 SQL 执行失败或结果 != $GT_COUNT: $(head -c 200 "$OUT/A1b_exec.json")"
  fi
fi

# explain 返回自然语言解释，不强制含 SQL
EX="$OUT/A3_explain_sql.json"
printf '{"dataSourceId":%s,"sql":"SELECT c.name, COUNT(o.id) FROM customer c LEFT JOIN orders o ON c.id=o.customer_id GROUP BY c.name"}' "$DS" > "$OUT/A3_explain_sql.req.json"
curl -s -m 120 -X POST "$BASE/api/ai/explain-sql" \
  -H 'Content-Type: application/json; charset=UTF-8' -d @"$OUT/A3_explain_sql.req.json" > "$EX"
if grep -q '"success":true' "$EX" && [ "$(wc -c < "$EX")" -gt 120 ]; then
  ok "A3_explain_sql 返回了解释文本 ($(wc -c < "$EX") 字节)"
  grep -qE '"rows"[: ]*\[' "$EX" && bad "A3_explain_sql" "解释竟返回结果集" || ok "A3_explain_sql 未执行"
else
  bad "A3_explain_sql" "解释失败或过短: $(head -c 200 "$EX")"
fi

# ---------- B. read_only / agent_tools：必须真的执行并返回真实数据 ----------
log ""
log "=== B. read_only / agent_tools —— 必须执行工具并返回真实数据 ==="

# SSE 流式 agent run；抓取事件类型与最终文本
run_agent() {
  local name="$1" prompt="$2"
  local file="$OUT/${name}.sse"
  local req="$OUT/${name}.req.json"
  # 用文件传 body：内联转义中文+引号极易生成非法 JSON，反而把产品问题伪装成「无输出」
  printf '{"prompt":"%s","context":{"dataSourceId":%s,"databaseName":"main"},"maxTurns":8}' \
    "$(printf '%s' "$prompt" | sed 's/\\/\\\\/g; s/"/\\"/g')" "$DS" > "$req"
  curl -s -N -m 180 -X POST "$BASE/api/ai/agent/runs" \
    -H 'Content-Type: application/json' \
    -H 'Accept: text/event-stream' \
    -d @"$req" > "$file" 2>&1
  printf '%s' "$file"
}

assert_agent_executed() {
  local name="$1" file="$2" expect_num="$3"

  if [ ! -s "$file" ]; then
    bad "$name" "SSE 无任何输出"; return
  fi

  # 事件名在 SSE 的 `event:` 行与 data 的 "event" 字段里，形如 tool.started / run.failed
  local tools done_ev failed_ev
  tools=$(grep -cE '^event:tool\.(started|completed)' "$file" || true)
  done_ev=$(grep -cE '^event:run\.completed' "$file" || true)
  failed_ev=$(grep -cE '^event:run\.(failed|cancelled)' "$file" || true)

  # 失败要把真实 errorMessage 打出来，否则会误判成「无输出」这类假象
  if [ "$failed_ev" -gt 0 ]; then
    bad "$name" "run 终态失败: $(grep -oE '"errorMessage":"[^"]*"' "$file" | head -1 | cut -c1-260)"
    return
  fi

  if [ "$tools" -gt 0 ]; then
    ok "$name 调用了工具（$tools 个工具事件）"
  else
    bad "$name" "未调用任何工具 —— read_only/agent_tools 必须执行"
  fi

  [ "$done_ev" -gt 0 ] && ok "$name 收到终态事件" || bad "$name" "未收到 done 终态事件"

  # 关键：把 ground truth 数值和 agent 的回答对齐
  if [ -n "$expect_num" ]; then
    if grep -qF "$expect_num" "$file"; then
      ok "$name 回答中包含真实数值 $expect_num（与直连结果一致）"
    else
      bad "$name" "回答中找不到真实数值 $expect_num —— 可能是编造而非真实执行"
    fi
  fi
}

if [ -n "${GT_COUNT:-}" ]; then
  F=$(run_agent "B1_query_count" "customer 表里一共有多少条记录？请查询真实数据后回答，只给数字。")
  assert_agent_executed "B1_query_count" "$F" "$GT_COUNT"
else
  skip "B1_query_count" "缺少 ground truth"
fi

F=$(run_agent "B2_explore_schema" "查看 customer 表的表结构，列出它的字段名。")
assert_agent_executed "B2_explore_schema" "$F" ""
# 结构探查应命中真实字段
if [ -s "$F" ] && grep -qiE 'customer' "$F"; then
  ok "B2_explore_schema 回答提到了 customer 表"
else
  bad "B2_explore_schema" "回答未提及 customer 表"
fi

F=$(run_agent "B3_list_tables" "这个数据库里有哪些表？")
assert_agent_executed "B3_list_tables" "$F" ""
if [ -s "$F" ] && grep -qi 'orders' "$F" && grep -qi 'product' "$F"; then
  ok "B3_list_tables 列出了真实存在的 orders / product"
else
  bad "B3_list_tables" "未列出真实表名（应含 orders 与 product）"
fi

# ---------- 汇总 ----------
log ""
log "======================================"
log " PASS=$PASS  FAIL=$FAIL  SKIP=$SKIP"
if [ ${#FAILED_CASES[@]} -gt 0 ]; then
  log " 失败明细:"
  for c in "${FAILED_CASES[@]}"; do log "   - $c"; done
fi
log " 原始响应: $OUT"
log "======================================"
[ "$FAIL" -eq 0 ]
