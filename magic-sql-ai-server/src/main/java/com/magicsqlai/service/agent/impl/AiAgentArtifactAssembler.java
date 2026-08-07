package com.magicsqlai.service.agent.impl;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.magicsqlai.service.tool.AiToolResult;
import com.magicsqlai.service.tool.AiToolSanitizer;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * 将受支持工具的真实结构化结果映射为前端 artifact。
 *
 * <p>映射过程不接触模型输出，并再次执行字段级脱敏与独立限量，避免工具实现或未来改动
 * 将凭据、超大结果集直接送入 SSE。</p>
 */
public final class AiAgentArtifactAssembler {

    static final int MAX_TABLES = 200;
    static final int MAX_DETAIL_COLUMNS = 120;
    static final int MAX_INDEXES = 40;
    static final int MAX_FOREIGN_KEYS = 40;
    static final int MAX_QUERY_COLUMNS = 40;
    static final int MAX_QUERY_ROWS = 200;
    static final int MAX_PLAN_NODES = 60;

    private static final int MAX_IDENTIFIER_CHARS = 200;
    private static final int MAX_TEXT_CHARS = 500;
    private static final int MAX_CELL_CHARS = 300;
    private static final int MAX_RAW_PLAN_CHARS = 4_000;

    private AiAgentArtifactAssembler() {
    }

    /**
     * 仅为明确支持的成功工具结果创建 artifact；未知工具或失败结果不创建。
     */
    public static Optional<Artifact> assemble(String toolName, AiToolResult result) {
        if (toolName == null || result == null || !result.ok() || result.data() == null) {
            return Optional.empty();
        }
        LimitState state = new LimitState(result.truncated() || booleanValue(result.data().get("truncated")));
        Artifact artifact = switch (toolName) {
            case "metadata.tables" -> tableList(result.data(), state);
            case "metadata.table_detail" -> tableDetail(result.data(), state);
            case "sql.execute_select" -> queryResult(result.data(), state);
            case "sql.explain" -> explainPlan(result.data(), state);
            default -> null;
        };
        return Optional.ofNullable(artifact);
    }

    private static TableListArtifact tableList(Map<String, Object> data, LimitState state) {
        List<String> tables = strings(data.get("tables"), MAX_TABLES, MAX_IDENTIFIER_CHARS, state);
        return new TableListArtifact(
                "table_list",
                tables,
                tables.size(),
                integerValue(data.get("matchedTotal")),
                text(data.get("databaseName"), MAX_IDENTIFIER_CHARS, state),
                text(data.get("schemaName"), MAX_IDENTIFIER_CHARS, state),
                state.truncated
        );
    }

    private static TableDetailArtifact tableDetail(Map<String, Object> data, LimitState state) {
        List<TableColumnArtifact> columns = new ArrayList<>();
        List<?> sourceColumns = listValue(data.get("columns"));
        if (sourceColumns.size() > MAX_DETAIL_COLUMNS) {
            state.truncated = true;
        }
        for (Object value : sourceColumns.subList(0, Math.min(sourceColumns.size(), MAX_DETAIL_COLUMNS))) {
            Map<?, ?> column = mapValue(value);
            if (column == null) {
                continue;
            }
            String columnName = text(column.get("name"), MAX_IDENTIFIER_CHARS, state);
            Object defaultValue = column.get("default");
            columns.add(new TableColumnArtifact(
                    columnName,
                    text(column.get("type"), MAX_IDENTIFIER_CHARS, state),
                    booleanOrDefault(column.get("nullable"), true),
                    AiToolSanitizer.isSensitiveName(columnName) && defaultValue != null
                            ? "***" : text(defaultValue, MAX_TEXT_CHARS, state),
                    booleanValue(column.get("primaryKey")),
                    booleanValue(column.get("autoIncrement")),
                    text(column.get("comment"), MAX_TEXT_CHARS, state)
            ));
        }

        List<TableIndexArtifact> indexes = new ArrayList<>();
        List<?> sourceIndexes = listValue(data.get("indexes"));
        if (sourceIndexes.size() > MAX_INDEXES) {
            state.truncated = true;
        }
        for (Object value : sourceIndexes.subList(0, Math.min(sourceIndexes.size(), MAX_INDEXES))) {
            Map<?, ?> index = mapValue(value);
            if (index == null) {
                continue;
            }
            indexes.add(new TableIndexArtifact(
                    text(index.get("indexName"), MAX_IDENTIFIER_CHARS, state),
                    booleanValue(index.get("unique")),
                    strings(index.get("columns"), MAX_DETAIL_COLUMNS, MAX_IDENTIFIER_CHARS, state)
            ));
        }

        List<ForeignKeyArtifact> foreignKeys = new ArrayList<>();
        List<?> sourceForeignKeys = listValue(data.get("foreignKeys"));
        if (sourceForeignKeys.size() > MAX_FOREIGN_KEYS) {
            state.truncated = true;
        }
        for (Object value : sourceForeignKeys.subList(0, Math.min(sourceForeignKeys.size(), MAX_FOREIGN_KEYS))) {
            Map<?, ?> foreignKey = mapValue(value);
            if (foreignKey == null) {
                continue;
            }
            foreignKeys.add(new ForeignKeyArtifact(
                    text(foreignKey.get("column"), MAX_IDENTIFIER_CHARS, state),
                    text(foreignKey.get("referencedTable"), MAX_IDENTIFIER_CHARS, state),
                    text(foreignKey.get("referencedColumn"), MAX_IDENTIFIER_CHARS, state)
            ));
        }

        return new TableDetailArtifact(
                "table_detail",
                text(data.get("tableName"), MAX_IDENTIFIER_CHARS, state),
                text(data.get("tableComment"), MAX_TEXT_CHARS, state),
                columns,
                integerValue(data.get("columnCount")),
                strings(data.get("primaryKeys"), MAX_DETAIL_COLUMNS, MAX_IDENTIFIER_CHARS, state),
                indexes,
                foreignKeys,
                state.truncated
        );
    }

    private static QueryResultArtifact queryResult(Map<String, Object> data, LimitState state) {
        List<?> sourceColumns = listValue(data.get("columns"));
        if (sourceColumns.size() > MAX_QUERY_COLUMNS || booleanValue(data.get("columnsTruncated"))) {
            state.truncated = true;
        }
        List<ColumnName> columnNames = new ArrayList<>();
        for (Object source : sourceColumns.subList(0, Math.min(sourceColumns.size(), MAX_QUERY_COLUMNS))) {
            String original = source == null ? null : String.valueOf(source);
            String sanitized = text(source, MAX_IDENTIFIER_CHARS, state);
            if (original != null && sanitized != null) {
                columnNames.add(new ColumnName(original, sanitized));
            }
        }

        List<?> sourceRows = listValue(data.get("rows"));
        if (sourceRows.size() > MAX_QUERY_ROWS) {
            state.truncated = true;
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Object value : sourceRows.subList(0, Math.min(sourceRows.size(), MAX_QUERY_ROWS))) {
            Map<?, ?> row = mapValue(value);
            if (row == null) {
                continue;
            }
            Map<String, Object> mapped = new LinkedHashMap<>();
            for (ColumnName column : columnNames) {
                Object cell = row.get(column.original());
                mapped.put(column.sanitized(), sanitizeCell(column.original(), cell, state));
            }
            rows.add(mapped);
        }

        return new QueryResultArtifact(
                "query_result",
                columnNames.stream().map(ColumnName::sanitized).toList(),
                rows,
                rows.size(),
                integerValue(data.get("offset")),
                integerValue(data.get("limit")),
                longValue(data.get("totalRows")),
                longValue(data.get("executionTimeMs")),
                state.truncated
        );
    }

    private static ExplainPlanArtifact explainPlan(Map<String, Object> data, LimitState state) {
        List<?> sourceNodes = listValue(data.get("nodes"));
        if (sourceNodes.size() > MAX_PLAN_NODES) {
            state.truncated = true;
        }
        List<ExplainNodeArtifact> nodes = new ArrayList<>();
        for (Object value : sourceNodes.subList(0, Math.min(sourceNodes.size(), MAX_PLAN_NODES))) {
            Map<?, ?> node = mapValue(value);
            if (node == null) {
                continue;
            }
            nodes.add(new ExplainNodeArtifact(
                    integerValue(node.get("depth")),
                    text(node.get("operation"), MAX_IDENTIFIER_CHARS, state),
                    text(node.get("table"), MAX_IDENTIFIER_CHARS, state),
                    text(node.get("accessType"), MAX_IDENTIFIER_CHARS, state),
                    longValue(node.get("rows")),
                    decimalValue(node.get("cost")),
                    text(node.get("extra"), MAX_TEXT_CHARS, state),
                    booleanValue(node.get("warn"))
            ));
        }
        return new ExplainPlanArtifact(
                "explain_plan",
                text(data.get("dbType"), MAX_IDENTIFIER_CHARS, state),
                nodes,
                nodes.size(),
                text(data.get("rawText"), MAX_RAW_PLAN_CHARS, state),
                state.truncated
        );
    }

    private static Object sanitizeCell(String columnName, Object value, LimitState state) {
        if (AiToolSanitizer.isSensitiveName(columnName)) {
            return value == null ? null : "***";
        }
        if (value == null || value instanceof Number || value instanceof Boolean) {
            return value;
        }
        return text(value, MAX_CELL_CHARS, state);
    }

    private static List<String> strings(Object value, int limit, int maxChars, LimitState state) {
        List<?> source = listValue(value);
        if (source.size() > limit) {
            state.truncated = true;
        }
        List<String> result = new ArrayList<>();
        for (Object item : source.subList(0, Math.min(source.size(), limit))) {
            String sanitized = text(item, maxChars, state);
            if (sanitized != null) {
                result.add(sanitized);
            }
        }
        return result;
    }

    private static String text(Object value, int maxChars, LimitState state) {
        if (value == null) {
            return null;
        }
        String raw = String.valueOf(value);
        if (raw.isBlank()) {
            return raw;
        }
        String sanitized = AiToolSanitizer.sanitizeText(raw, maxChars);
        if (raw.length() > maxChars) {
            state.truncated = true;
        }
        return sanitized;
    }

    private static List<?> listValue(Object value) {
        return value instanceof List<?> list ? list : List.of();
    }

    private static Map<?, ?> mapValue(Object value) {
        return value instanceof Map<?, ?> map ? map : null;
    }

    private static boolean booleanValue(Object value) {
        return value instanceof Boolean bool ? bool : Boolean.parseBoolean(String.valueOf(value));
    }

    private static boolean booleanOrDefault(Object value, boolean defaultValue) {
        return value == null ? defaultValue : booleanValue(value);
    }

    private static Integer integerValue(Object value) {
        return value instanceof Number number ? number.intValue() : null;
    }

    private static Long longValue(Object value) {
        return value instanceof Number number ? number.longValue() : null;
    }

    private static Double decimalValue(Object value) {
        return value instanceof Number number ? number.doubleValue() : null;
    }

    private record ColumnName(String original, String sanitized) {
    }

    private static final class LimitState {
        private boolean truncated;

        private LimitState(boolean truncated) {
            this.truncated = truncated;
        }
    }

    public sealed interface Artifact permits TableListArtifact, TableDetailArtifact,
            QueryResultArtifact, ExplainPlanArtifact {
        String type();

        boolean truncated();
    }

    public record TableListArtifact(
            String type,
            List<String> tables,
            int count,
            Integer matchedTotal,
            String databaseName,
            String schemaName,
            boolean truncated
    ) implements Artifact {
    }

    public record TableDetailArtifact(
            String type,
            String tableName,
            String tableComment,
            List<TableColumnArtifact> columns,
            Integer columnCount,
            List<String> primaryKeys,
            List<TableIndexArtifact> indexes,
            List<ForeignKeyArtifact> foreignKeys,
            boolean truncated
    ) implements Artifact {
    }

    public record TableColumnArtifact(
            String name,
            String type,
            boolean nullable,
            @JsonProperty("default") String defaultValue,
            boolean primaryKey,
            boolean autoIncrement,
            String comment
    ) {
    }

    public record TableIndexArtifact(String indexName, boolean unique, List<String> columns) {
    }

    public record ForeignKeyArtifact(String column, String referencedTable, String referencedColumn) {
    }

    public record QueryResultArtifact(
            String type,
            List<String> columns,
            List<Map<String, Object>> rows,
            int rowCount,
            Integer offset,
            Integer limit,
            Long totalRows,
            Long executionTimeMs,
            boolean truncated
    ) implements Artifact {
    }

    public record ExplainPlanArtifact(
            String type,
            String dbType,
            List<ExplainNodeArtifact> nodes,
            int nodeCount,
            String rawText,
            boolean truncated
    ) implements Artifact {
    }

    public record ExplainNodeArtifact(
            Integer depth,
            String operation,
            String table,
            String accessType,
            Long rows,
            Double cost,
            String extra,
            boolean warn
    ) {
    }
}
