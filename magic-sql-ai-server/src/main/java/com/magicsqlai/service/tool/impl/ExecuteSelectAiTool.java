package com.magicsqlai.service.tool.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.dto.agent.AiToolDefinition;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.SqlExecutorService;
import com.magicsqlai.service.SqlSafetyGuardService;
import com.magicsqlai.service.analyzer.SqlScriptSplitter;
import com.magicsqlai.service.tool.AiTool;
import com.magicsqlai.service.tool.AiToolArgumentException;
import com.magicsqlai.service.tool.AiToolArguments;
import com.magicsqlai.service.tool.AiToolContext;
import com.magicsqlai.service.tool.AiToolErrorCode;
import com.magicsqlai.service.tool.AiToolExecutionContext;
import com.magicsqlai.service.tool.AiToolResult;
import com.magicsqlai.vo.DataSourceVO;
import com.magicsqlai.vo.SqlResultVO;
import com.magicsqlai.vo.SqlSafetyCheckVO;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * 只读工具：执行 SELECT 查询。
 *
 * <p>只读保证由四层叠加而成，不依赖全局开关：
 * <ol>
 *   <li>正则要求语句以只读关键字开头；</li>
 *   <li>{@link SqlScriptSplitter} 切分后必须只有一条语句，杜绝 {@code select 1; drop table t}；</li>
 *   <li>{@link SqlSafetyGuardService} 无条件调用（不看 {@code guardEnabled} 全局配置），非只读即拒；</li>
 *   <li>始终显式传 offset/limit/maxRows，确保走 {@link SqlExecutorService#executeSelect} 的分页只读分支，
 *       不会 fallback 到通用 {@code execute}。</li>
 * </ol>
 */
@Component
@RequiredArgsConstructor
public class ExecuteSelectAiTool implements AiTool {

    /** 工具名。 */
    public static final String NAME = "sql.execute_select";
    /** 默认返回行数。 */
    private static final int DEFAULT_LIMIT = 200;
    /** 单次查询硬上限。 */
    private static final int MAX_LIMIT = 1000;
    /** SQL 查询默认超时，与工具定义保持一致。 */
    private static final int DEFAULT_TIMEOUT_SECS = (int) (AiToolDefinition.DEFAULT_TIMEOUT_MS / 1000L);
    /** 下发给模型的最大列数。 */
    private static final int MAX_COLUMNS = 40;
    /** 单个单元格截断长度。 */
    private static final int MAX_CELL_CHARS = 300;

    /** 允许的只读语句开头。与 SqlExecutorService 的 QUERY 判定保持一致但更严格（不含 CALL / 写语句）。 */
    private static final Pattern READ_ONLY_HEAD =
            Pattern.compile("^\\s*(SELECT|WITH|SHOW|DESC|DESCRIBE|EXPLAIN|VALUES|TABLE)\\b",
                    Pattern.CASE_INSENSITIVE);

    /**
     * 前导注释。切分器会保留注释，而 {@link #READ_ONLY_HEAD} 锚在 {@code ^}，
     * 所以 {@code -- 注释\nSELECT 1} 会被误判成非只读。判定前先剥掉。
     * 正则与 {@code SqlExecutorServiceImpl.LEADING_COMMENTS} / {@code SchemaChangeDdlHistoryServiceImpl}
     * 保持一致，避免三处口径分叉。
     */
    private static final Pattern LEADING_COMMENTS =
            Pattern.compile("^(\\s*(--[^\\n]*\\n|/\\*[\\s\\S]*?\\*/))*\\s*", Pattern.CASE_INSENSITIVE);

    private final SqlExecutorService sqlExecutorService;
    private final SqlSafetyGuardService sqlSafetyGuardService;
    private final SqlScriptSplitter sqlScriptSplitter;
    private final DataSourceService dataSourceService;

    @Override
    public AiToolDefinition definition() {
        Map<String, Object> properties = new LinkedHashMap<>();
        properties.put("sql", Map.of(
                "type", "string",
                "description", "单条只读 SQL（SELECT/WITH/SHOW/DESCRIBE 等）。禁止多语句、写语句和 DDL。"));
        properties.put("offset", Map.of(
                "type", "integer",
                "description", "起始行偏移，默认 0",
                "minimum", 0));
        properties.put("limit", Map.of(
                "type", "integer",
                "description", "最多返回行数，默认 " + DEFAULT_LIMIT + "，上限 " + MAX_LIMIT,
                "minimum", 1,
                "maximum", MAX_LIMIT));
        Map<String, Object> schema = new LinkedHashMap<>();
        schema.put("type", "object");
        schema.put("properties", properties);
        schema.put("required", List.of("sql"));
        // parallelSafe=false：避免模型同时发起多个重查询把连接池打满
        return new AiToolDefinition(NAME,
                "执行单条只读查询并返回有限行。写操作、DDL 和多语句会被拒绝。",
                schema, true, false,
                AiToolDefinition.DEFAULT_TIMEOUT_MS, AiToolDefinition.DEFAULT_MAX_RESULT_CHARS);
    }

    @Override
    public AiToolResult execute(AiToolContext context, JsonNode arguments) throws Exception {
        Long dataSourceId = AiToolContexts.requireDataSourceId(context);
        AiToolContexts.rejectConnectionOverride(arguments);
        String sql = AiToolArguments.requiredString(arguments, "sql");
        int offset = AiToolArguments.optionalInt(arguments, "offset", 0, 0, Integer.MAX_VALUE - MAX_LIMIT);
        int limit = AiToolArguments.optionalInt(arguments, "limit", DEFAULT_LIMIT, 1, MAX_LIMIT);

        String dbType = resolveDbType(dataSourceId);
        String singleSql = requireSingleReadOnlyStatement(sql, dbType);
        AiToolExecutionContext.SqlExecution execution = AiToolExecutionContext.currentSqlExecution();
        String executionId = execution == null || execution.executionId() == null || execution.executionId().isBlank()
                ? "agent-sql-" + UUID.randomUUID()
                : execution.executionId();
        int timeoutSecs = execution == null || execution.timeoutSecs() <= 0
                ? DEFAULT_TIMEOUT_SECS
                : execution.timeoutSecs();

        SqlExecuteDTO dto = new SqlExecuteDTO();
        dto.setDataSourceId(dataSourceId);
        dto.setDatabaseName(context.databaseName());
        dto.setSchemaName(context.schemaName());
        dto.setSql(singleSql);
        dto.setExecutionId(executionId);
        dto.setTimeoutSecs(timeoutSecs);
        // offset/limit 必须同时非 null，否则 executeSelect 会退回通用 execute 分支
        dto.setOffset(offset);
        dto.setLimit(limit);
        dto.setMaxRows(limit);
        dto.setTransactional(false);

        SqlResultVO result = sqlExecutorService.executeSelect(dto);
        if (result == null) {
            return AiToolResult.error(AiToolErrorCode.TOOL_EXECUTION_FAILED, "查询未返回结果");
        }
        if (Boolean.FALSE.equals(result.getSuccess())) {
            // 不伪造空结果成功，把真实原因交给模型
            return AiToolResult.error(AiToolErrorCode.TOOL_EXECUTION_FAILED,
                    result.getMessage() == null ? "查询执行失败" : result.getMessage());
        }
        return AiToolResult.ok(toData(result, offset, limit), buildSummary(result))
                .withTruncation(isTruncated(result, limit), 0, 0);
    }

    /**
     * 单语句 + 只读双重校验。
     */
    private String requireSingleReadOnlyStatement(String sql, String dbType) {
        List<String> statements = sqlScriptSplitter.split(dbType, sql);
        if (statements == null || statements.isEmpty()) {
            throw new AiToolArgumentException("SQL 为空");
        }
        if (statements.size() > 1) {
            throw new AiToolArgumentException("只允许执行单条查询语句，当前解析出 " + statements.size() + " 条");
        }
        String single = statements.get(0).trim();
        // 只在做头部判定时剥注释；真正下发执行的仍是原文，保留 Oracle /*+ HINT */ 等有语义的注释
        String headProbe = LEADING_COMMENTS.matcher(single).replaceFirst("");
        if (!READ_ONLY_HEAD.matcher(headProbe).find()) {
            throw new AiToolArgumentException("只允许执行只读查询（SELECT/WITH/SHOW/DESCRIBE 等）");
        }
        // 无条件走安全守卫，不受全局 guardEnabled 影响
        SqlSafetyCheckVO check = sqlSafetyGuardService.inspect(single, dbType);
        if (check != null && !check.isReadOnly()) {
            throw new AiToolArgumentException("检测到非只读语句，已拒绝执行"
                    + (check.getReason() == null ? "" : "：" + check.getReason()));
        }
        return single;
    }

    /**
     * 取 dbType 供切分器与安全守卫选择方言；取不到时降级为 null（走 scanner 兜底）。
     */
    private String resolveDbType(Long dataSourceId) {
        try {
            DataSourceVO detail = dataSourceService.getDetail(dataSourceId);
            return detail == null ? null : detail.getDbType();
        } catch (Exception e) {
            return null;
        }
    }

    private Map<String, Object> toData(SqlResultVO result, int offset, int limit) {
        List<String> columns = result.getColumns() == null ? List.of() : result.getColumns();
        boolean columnsTruncated = columns.size() > MAX_COLUMNS;
        List<String> keptColumns = columnsTruncated ? List.copyOf(columns.subList(0, MAX_COLUMNS)) : List.copyOf(columns);

        List<Map<String, Object>> rows = new ArrayList<>();
        List<Map<String, Object>> source = result.getData() == null ? List.of() : result.getData();
        for (Map<String, Object> row : source) {
            if (rows.size() >= limit) {
                break;
            }
            Map<String, Object> kept = new LinkedHashMap<>();
            for (String column : keptColumns) {
                kept.put(column, clip(row == null ? null : row.get(column)));
            }
            rows.add(kept);
        }

        Map<String, Object> data = new LinkedHashMap<>();
        data.put("columns", keptColumns);
        data.put("rows", rows);
        data.put("rowCount", rows.size());
        data.put("offset", offset);
        data.put("limit", limit);
        if (result.getTotalRows() != null) {
            data.put("totalRows", result.getTotalRows());
        }
        if (result.getExecutionTime() != null) {
            data.put("executionTimeMs", result.getExecutionTime());
        }
        if (columnsTruncated) {
            data.put("columnsTruncated", true);
            data.put("totalColumns", columns.size());
        }
        data.put("truncated", isTruncated(result, limit) || columnsTruncated);
        return data;
    }

    private boolean isTruncated(SqlResultVO result, int limit) {
        if (Boolean.TRUE.equals(result.getTruncated())) {
            return true;
        }
        List<Map<String, Object>> rows = result.getData();
        return rows != null && rows.size() >= limit;
    }

    private Object clip(Object value) {
        if (!(value instanceof String text)) {
            return value;
        }
        if (text.length() <= MAX_CELL_CHARS) {
            return text;
        }
        return text.substring(0, MAX_CELL_CHARS) + "...";
    }

    private String buildSummary(SqlResultVO result) {
        int rowCount = result.getData() == null ? 0 : result.getData().size();
        StringBuilder sb = new StringBuilder("返回 ").append(rowCount).append(" 行");
        if (result.getTotalRows() != null) {
            sb.append("，总计 ").append(result.getTotalRows()).append(" 行");
        }
        if (result.getExecutionTime() != null) {
            sb.append("，耗时 ").append(result.getExecutionTime()).append("ms");
        }
        return sb.toString();
    }
}
