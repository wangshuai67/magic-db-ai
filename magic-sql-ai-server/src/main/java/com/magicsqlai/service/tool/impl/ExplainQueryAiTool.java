package com.magicsqlai.service.tool.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.dto.agent.AiToolDefinition;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.ExplainPlanService;
import com.magicsqlai.service.SqlExecutionRegistries;
import com.magicsqlai.service.SqlExecutionRegistry;
import com.magicsqlai.service.SqlSafetyGuardService;
import com.magicsqlai.service.analyzer.SqlScriptSplitter;
import com.magicsqlai.service.tool.AiTool;
import com.magicsqlai.service.tool.AiToolArgumentException;
import com.magicsqlai.service.tool.AiToolArguments;
import com.magicsqlai.service.tool.AiToolContext;
import com.magicsqlai.service.tool.AiToolErrorCode;
import com.magicsqlai.service.tool.AiToolExecutionContext;
import com.magicsqlai.service.tool.AiToolResult;
import com.magicsqlai.service.tool.AiToolSanitizer;
import com.magicsqlai.vo.DataSourceVO;
import com.magicsqlai.vo.ExplainPlanVO;
import com.magicsqlai.vo.SqlSafetyCheckVO;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

/**
 * 只读工具：获取查询执行计划。
 *
 * <p>复用 {@link ExplainPlanService}，不重复实现方言分支。数据库不支持 explain 时返回
 * {@code TOOL_UNSUPPORTED} 结构化错误，绝不生成假计划。
 */
@Component
@RequiredArgsConstructor
public class ExplainQueryAiTool implements AiTool {

    /** 工具名。 */
    public static final String NAME = "sql.explain";
    /** 最多下发多少个计划节点。 */
    private static final int MAX_NODES = 60;
    /** rawText 最大长度。 */
    private static final int MAX_RAW_CHARS = 4_000;
    /** 静态计划默认 JDBC 超时，与工具定义保持一致。 */
    private static final int DEFAULT_TIMEOUT_SECS = (int) (AiToolDefinition.DEFAULT_TIMEOUT_MS / 1000L);
    private static final SqlExecutionRegistry EXECUTION_REGISTRY = SqlExecutionRegistries.shared();
    /**
     * Runtime 取消 Future 时会中断工具线程；单独的 daemon watcher 将该信号转换为 Statement.cancel()，
     * 即使 JDBC 驱动忽略线程中断也能继续发出数据库取消请求。
     */
    private static final ScheduledExecutorService CANCELLATION_WATCHER =
            Executors.newSingleThreadScheduledExecutor(runnable -> {
                Thread thread = new Thread(runnable, "sql-explain-cancellation");
                thread.setDaemon(true);
                return thread;
            });

    /** 非 SQL 引擎，没有 explain 语义。 */
    private static final Set<DbTypeEnum> UNSUPPORTED_DB_TYPES =
            Set.of(DbTypeEnum.MONGODB_NATIVE, DbTypeEnum.REDIS);

    private static final String SQL_TRIVIA =
            "(?:(?:\\s+)|(?:--[^\\n]*(?:\\n|$))|(?:/\\*[\\s\\S]*?\\*/))*";
    private static final Pattern READ_ONLY_HEAD =
            Pattern.compile("^\\s*(SELECT|WITH|SHOW|DESC|DESCRIBE|VALUES|TABLE)\\b",
                    Pattern.CASE_INSENSITIVE);
    private static final Pattern EXPLAIN_ANALYZE_HEAD = Pattern.compile(
            "^EXPLAIN\\b" + SQL_TRIVIA + "(?:ANALYZE\\b|\\([^)]*\\bANALYZE\\b[^)]*\\))",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern STATIC_EXPLAIN_PREFIX =
            Pattern.compile("^EXPLAIN\\b" + SQL_TRIVIA, Pattern.CASE_INSENSITIVE);

    /** Skip leading line/block comments only for head validation. */
    private static final Pattern LEADING_COMMENTS =
            Pattern.compile("^(\\s*(--[^\\n]*\\n|/\\*[\\s\\S]*?\\*/))*\\s*", Pattern.CASE_INSENSITIVE);

    private final ExplainPlanService explainPlanService;
    private final SqlSafetyGuardService sqlSafetyGuardService;
    private final SqlScriptSplitter sqlScriptSplitter;
    private final DataSourceService dataSourceService;

    @Override
    public AiToolDefinition definition() {
        Map<String, Object> properties = new LinkedHashMap<>();
        properties.put("sql", Map.of(
                "type", "string",
                "description", "单条只读 SQL。仅生成静态执行计划，禁止 EXPLAIN ANALYZE，不会执行查询本身。"));
        Map<String, Object> schema = new LinkedHashMap<>();
        schema.put("type", "object");
        schema.put("properties", properties);
        schema.put("required", List.of("sql"));
        return AiToolDefinition.readOnly(NAME,
                "获取单条只读 SQL 的静态执行计划；禁止 EXPLAIN ANALYZE，不会重执行查询。",
                schema, true);
    }

    @Override
    public AiToolResult execute(AiToolContext context, JsonNode arguments) throws Exception {
        Long dataSourceId = AiToolContexts.requireDataSourceId(context);
        AiToolContexts.rejectConnectionOverride(arguments);
        String sql = AiToolArguments.requiredString(arguments, "sql");

        String dbType = resolveDbType(dataSourceId);
        if (dbType != null) {
            try {
                if (UNSUPPORTED_DB_TYPES.contains(DbTypeEnum.fromName(dbType))) {
                    return AiToolResult.error(AiToolErrorCode.TOOL_UNSUPPORTED,
                            "当前数据库类型 " + dbType + " 不支持执行计划");
                }
            } catch (IllegalArgumentException ignored) {
                // Preserve the existing fallback for unknown/extension database types.
            }
        }
        String singleSql = requireSingleReadOnlyStatement(sql, dbType);
        AiToolExecutionContext.SqlExecution execution = AiToolExecutionContext.currentSqlExecution();
        String executionId = execution == null || execution.executionId() == null
                || execution.executionId().isBlank()
                ? "agent-explain-" + UUID.randomUUID()
                : execution.executionId().trim();
        int timeoutSecs = execution == null || execution.timeoutSecs() <= 0
                ? DEFAULT_TIMEOUT_SECS : execution.timeoutSecs();

        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(dataSourceId);
        dto.setDatabaseName(context.databaseName());
        dto.setSchemaName(context.schemaName());
        dto.setSql(singleSql);
        dto.setExecutionId(executionId);
        dto.setTimeoutSecs(timeoutSecs);

        Thread ownerThread = Thread.currentThread();
        AtomicBoolean cancellationForwarded = new AtomicBoolean(false);
        ScheduledFuture<?> cancellationWatch = CANCELLATION_WATCHER.scheduleWithFixedDelay(() -> {
            boolean cancelled = ownerThread.isInterrupted() || context.cancelled() || context.expired();
            if (cancelled && cancellationForwarded.compareAndSet(false, true)) {
                EXECUTION_REGISTRY.cancelOrRemember(executionId);
            }
        }, 10L, 10L, TimeUnit.MILLISECONDS);

        ExplainPlanVO plan;
        try {
            plan = explainPlanService.explain(dto);
        } catch (AiToolArgumentException e) {
            throw e;
        } catch (Exception e) {
            // 方言不支持 explain 时底层通常直接抛 SQL 语法错误，归类为 unsupported 更利于模型换策略
            return AiToolResult.error(AiToolErrorCode.TOOL_UNSUPPORTED,
                    "获取执行计划失败，当前数据库可能不支持: " + AiToolSanitizer.sanitize(e.getMessage()));
        } finally {
            cancellationWatch.cancel(false);
        }
        boolean emptyPlan = plan == null
                || ((plan.getNodes() == null || plan.getNodes().isEmpty())
                    && (plan.getRawText() == null || plan.getRawText().isBlank()));
        if (emptyPlan) {
            return AiToolResult.error(AiToolErrorCode.TOOL_UNSUPPORTED,
                    "当前数据库未返回执行计划" + (dbType == null ? "" : "（" + dbType + "）"));
        }

        boolean truncated = false;
        List<Map<String, Object>> nodes = new ArrayList<>();
        if (plan.getNodes() != null) {
            truncated = flatten(plan.getNodes(), nodes);
        }
        String rawText = plan.getRawText();
        if (rawText != null && rawText.length() > MAX_RAW_CHARS) {
            rawText = rawText.substring(0, MAX_RAW_CHARS) + "...";
            truncated = true;
        }

        Map<String, Object> data = new LinkedHashMap<>();
        if (dbType != null) {
            data.put("dbType", dbType);
        }
        data.put("nodes", nodes);
        data.put("nodeCount", nodes.size());
        if (rawText != null && !rawText.isBlank()) {
            data.put("rawText", rawText);
        }
        data.put("staticOnly", true);
        data.put("queryTimeoutSeconds", timeoutSecs);
        data.put("cancellationSupported", true);
        data.put("cancellationLimitation", "已接入 Statement.cancel；实际效果仍取决于 JDBC driver 支持");
        data.put("truncated", truncated);
        String summary = "静态执行计划包含 " + nodes.size() + " 个节点"
                + (truncated ? "（已裁剪）" : "")
                + "；staticOnly=true，JDBC 超时 " + timeoutSecs + " 秒，支持运行中请求 JDBC 取消";
        return AiToolResult.ok(data, summary).withTruncation(truncated, 0, 0);
    }

    /**
     * 计划树扁平化，只保留模型判断性能需要的字段。
     *
     * @return 是否发生节点裁剪
     */
    private boolean flatten(List<ExplainPlanVO.PlanNode> source, List<Map<String, Object>> target) {
        boolean truncated = false;
        for (ExplainPlanVO.PlanNode node : source) {
            if (node == null) {
                continue;
            }
            if (target.size() >= MAX_NODES) {
                return true;
            }
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("depth", node.getDepth());
            item.put("operation", node.getOperation());
            if (node.getTable() != null) {
                item.put("table", node.getTable());
            }
            if (node.getType() != null) {
                item.put("accessType", node.getType());
            }
            if (node.getRows() != null) {
                item.put("rows", node.getRows());
            }
            if (node.getCost() != null) {
                item.put("cost", node.getCost());
            }
            if (node.getExtra() != null && !node.getExtra().isBlank()) {
                item.put("extra", node.getExtra());
            }
            if (node.isWarn()) {
                item.put("warn", true);
            }
            target.add(item);
            if (node.getChildren() != null && !node.getChildren().isEmpty()) {
                truncated |= flatten(node.getChildren(), target);
            }
        }
        return truncated;
    }

    private String requireSingleReadOnlyStatement(String sql, String dbType) {
        List<String> statements = sqlScriptSplitter.split(dbType, sql);
        if (statements == null || statements.isEmpty()) {
            throw new AiToolArgumentException("SQL 为空");
        }
        if (statements.size() > 1) {
            throw new AiToolArgumentException("只允许分析单条语句，当前解析出 " + statements.size() + " 条");
        }
        String single = statements.get(0).trim();
        String headProbe = LEADING_COMMENTS.matcher(single).replaceFirst("");
        if (EXPLAIN_ANALYZE_HEAD.matcher(headProbe).find()) {
            throw new AiToolArgumentException("禁止 EXPLAIN ANALYZE：该工具绝不执行查询本身");
        }
        String coreSql = STATIC_EXPLAIN_PREFIX.matcher(headProbe).replaceFirst("").trim();
        boolean hadExplainPrefix = !coreSql.equals(headProbe.trim());
        if (hadExplainPrefix && coreSql.isBlank()) {
            throw new AiToolArgumentException("EXPLAIN 后缺少查询语句");
        }
        String staticSql = hadExplainPrefix ? coreSql : single;
        String staticHeadProbe = LEADING_COMMENTS.matcher(staticSql).replaceFirst("");
        if (!READ_ONLY_HEAD.matcher(staticHeadProbe).find()) {
            throw new AiToolArgumentException("只允许分析只读查询（SELECT/WITH 等）");
        }
        SqlSafetyCheckVO check = sqlSafetyGuardService.inspect(staticSql, dbType);
        if (check != null && !check.isReadOnly()) {
            throw new AiToolArgumentException("检测到非只读语句，已拒绝分析"
                    + (check.getReason() == null ? "" : "：" + check.getReason()));
        }
        return staticSql;
    }

    private String resolveDbType(Long dataSourceId) {
        try {
            DataSourceVO detail = dataSourceService.getDetail(dataSourceId);
            return detail == null ? null : detail.getDbType();
        } catch (Exception e) {
            return null;
        }
    }
}
