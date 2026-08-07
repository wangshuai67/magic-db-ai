package com.magicsqlai.dto;

import java.util.*;

/**
 * AI 上下文快照构建器 —— 提供从现有 DTO 和零散数据构建 {@link AiContextSnapshot} 的工厂方法。
 *
 * <p>设计目标：
 * <ul>
 *   <li>兼容所有现有 AI 任务的上下文需求</li>
 *   <li>统一样例数据行数限制（默认 20 行）</li>
 *   <li>支持 STRUCTURE_ONLY 模式（不含样例数据）</li>
 *   <li>自动生成上下文摘要</li>
 * </ul>
 */
public class AiContextSnapshotBuilder {

    private static final int DEFAULT_MAX_SAMPLE_ROWS = 20;
    private static final int DEFAULT_MAX_FIELD_LENGTH = 128;

    private final AiContextSnapshot snapshot = new AiContextSnapshot();
    private int maxSampleRows = DEFAULT_MAX_SAMPLE_ROWS;
    private int maxFieldLength = DEFAULT_MAX_FIELD_LENGTH;

    private AiContextSnapshotBuilder() {}

    public static AiContextSnapshotBuilder builder() {
        return new AiContextSnapshotBuilder();
    }

    // ==================== 连接与数据库上下文 ====================

    public AiContextSnapshotBuilder dataSourceId(Long dataSourceId) {
        snapshot.setDataSourceId(dataSourceId);
        return this;
    }

    public AiContextSnapshotBuilder databaseName(String databaseName) {
        snapshot.setDatabaseName(databaseName);
        return this;
    }

    public AiContextSnapshotBuilder schemaName(String schemaName) {
        snapshot.setSchemaName(schemaName);
        return this;
    }

    public AiContextSnapshotBuilder dbType(String dbType) {
        snapshot.setDbType(dbType);
        return this;
    }

    // ==================== SQL 编辑器上下文 ====================

    public AiContextSnapshotBuilder editorSql(String editorSql) {
        snapshot.setEditorSql(editorSql);
        return this;
    }

    public AiContextSnapshotBuilder selectedSql(String selectedSql) {
        snapshot.setSelectedSql(selectedSql);
        return this;
    }

    public AiContextSnapshotBuilder description(String description) {
        snapshot.setDescription(description);
        return this;
    }

    public AiContextSnapshotBuilder schemaContext(String schemaContext) {
        snapshot.setSchemaContext(schemaContext);
        return this;
    }

    // ==================== 执行结果上下文 ====================

    public AiContextSnapshotBuilder executedSql(String executedSql) {
        snapshot.setExecutedSql(executedSql);
        return this;
    }

    public AiContextSnapshotBuilder errorMessage(String errorMessage) {
        snapshot.setErrorMessage(errorMessage);
        return this;
    }

    public AiContextSnapshotBuilder explainPlan(String explainPlan) {
        snapshot.setExplainPlan(explainPlan);
        return this;
    }

    public AiContextSnapshotBuilder rowCount(Integer rowCount) {
        snapshot.setRowCount(rowCount);
        return this;
    }

    public AiContextSnapshotBuilder columns(List<AiContextSnapshot.ColumnStats> columns) {
        snapshot.setColumns(columns);
        return this;
    }

    public AiContextSnapshotBuilder sampleRows(List<Map<String, Object>> sampleRows) {
        if (sampleRows == null || sampleRows.isEmpty()) {
            snapshot.setSampleRows(sampleRows);
            return this;
        }
        // 行数限制
        List<Map<String, Object>> limited = sampleRows.size() > maxSampleRows
                ? sampleRows.subList(0, maxSampleRows)
                : sampleRows;
        // 字段长度截断
        List<Map<String, Object>> truncated = new ArrayList<>();
        for (Map<String, Object> row : limited) {
            Map<String, Object> newRow = new LinkedHashMap<>();
            for (Map.Entry<String, Object> entry : row.entrySet()) {
                Object value = entry.getValue();
                if (value instanceof String s && s.length() > maxFieldLength) {
                    value = s.substring(0, maxFieldLength) + "...";
                }
                newRow.put(entry.getKey(), value);
            }
            truncated.add(newRow);
        }
        snapshot.setSampleRows(truncated);
        return this;
    }

    // ==================== 表结构上下文 ====================

    public AiContextSnapshotBuilder tableName(String tableName) {
        snapshot.setTableName(tableName);
        return this;
    }

    public AiContextSnapshotBuilder tableColumns(List<AiContextSnapshot.TableColumn> tableColumns) {
        snapshot.setTableColumns(tableColumns);
        return this;
    }

    public AiContextSnapshotBuilder tableIndexes(List<AiContextSnapshot.TableIndex> tableIndexes) {
        snapshot.setTableIndexes(tableIndexes);
        return this;
    }

    // ==================== 通用配置 ====================

    public AiContextSnapshotBuilder modelProvider(String modelProvider) {
        snapshot.setModelProvider(modelProvider);
        return this;
    }

    public AiContextSnapshotBuilder contextMode(AiContextSnapshot.ContextMode contextMode) {
        snapshot.setContextMode(contextMode);
        return this;
    }

    public AiContextSnapshotBuilder maxSampleRows(int maxSampleRows) {
        this.maxSampleRows = maxSampleRows;
        return this;
    }

    public AiContextSnapshotBuilder maxFieldLength(int maxFieldLength) {
        this.maxFieldLength = maxFieldLength;
        return this;
    }

    // ==================== 从现有 DTO 构建 ====================

    /**
     * 从 SQL 生成 DTO 构建快照
     */
    public static AiContextSnapshot from(AiSqlGenerateDTO dto) {
        return builder()
                .dataSourceId(dto.getDataSourceId())
                .databaseName(dto.getDatabaseName())
                .description(dto.getDescription())
                .schemaContext(dto.getSchemaContext())
                .dbType(dto.getDbType())
                .modelProvider(dto.getModelProvider())
                .build();
    }

    /**
     * 从 SQL 解释参数构建快照
     */
    public static AiContextSnapshot fromExplainSql(String sql, String dbType, String modelProvider) {
        return builder()
                .selectedSql(sql)
                .dbType(dbType)
                .modelProvider(modelProvider)
                .build();
    }

    /**
     * 从 SQL 修复 DTO 构建快照
     */
    public static AiContextSnapshot from(AiFixSqlDTO dto) {
        return builder()
                .selectedSql(dto.getSql())
                .errorMessage(dto.getErrorMessage())
                .dbType(dto.getDbType())
                .modelProvider(dto.getModelProvider())
                .build();
    }

    /**
     * 从 SQL 优化 DTO 构建快照
     */
    public static AiContextSnapshot from(AiOptimizeSqlDTO dto) {
        return builder()
                .selectedSql(dto.getSql())
                .explainPlan(dto.getExplainPlan())
                .dbType(dto.getDbType())
                .modelProvider(dto.getModelProvider())
                .build();
    }

    /**
     * 从结果分析 DTO 构建快照
     */
    public static AiContextSnapshot from(AiAnalyzeResultDTO dto) {
        List<AiContextSnapshot.ColumnStats> columns = null;
        if (dto.getColumns() != null) {
            columns = dto.getColumns().stream().map(c -> {
                AiContextSnapshot.ColumnStats stats = new AiContextSnapshot.ColumnStats();
                stats.setName(c.getName());
                stats.setDataType(c.getDataType());
                stats.setMin(c.getMin());
                stats.setMax(c.getMax());
                stats.setAvg(c.getAvg());
                stats.setNullCount(c.getNullCount());
                stats.setDistinctCount(c.getDistinctCount());
                stats.setTopValues(c.getTopValues());
                return stats;
            }).toList();
        }
        return builder()
                .executedSql(dto.getSql())
                .rowCount(dto.getRowCount())
                .columns(columns)
                .dbType(dto.getDbType())
                .modelProvider(dto.getModelProvider())
                .build();
    }

    /**
     * 从表设计 DTO 构建快照
     */
    public static AiContextSnapshot from(AiDesignTableDTO dto) {
        return builder()
                .description(dto.getDescription())
                .dbType(dto.getDbType())
                .modelProvider(dto.getModelProvider())
                .build();
    }

    /**
     * 从生成规则推断 DTO 构建快照
     */
    public static AiContextSnapshot from(AiInferGeneratorRulesDTO dto) {
        List<AiContextSnapshot.TableColumn> columns = null;
        if (dto.getColumns() != null) {
            columns = dto.getColumns().stream().map(c -> {
                AiContextSnapshot.TableColumn col = new AiContextSnapshot.TableColumn();
                col.setName(c.getName());
                col.setDataType(c.getDataType());
                col.setComment(c.getComment());
                col.setNullable(c.getNullable());
                return col;
            }).toList();
        }
        return builder()
                .tableName(dto.getTableName())
                .tableColumns(columns)
                .dbType(dto.getDbType())
                .modelProvider(dto.getModelProvider())
                .build();
    }

    // ==================== 构建 ====================

    public AiContextSnapshot build() {
        snapshot.setSummary(buildSummary());
        if (snapshot.getContextMode() == AiContextSnapshot.ContextMode.STRUCTURE_ONLY) {
            snapshot.setSampleRows(null);
        }
        return snapshot;
    }

    private String buildSummary() {
        List<String> parts = new ArrayList<>();
        if (snapshot.getDbType() != null) {
            parts.add("数据库: " + snapshot.getDbType());
        }
        if (snapshot.getDatabaseName() != null) {
            parts.add("库: " + snapshot.getDatabaseName());
        }
        if (snapshot.getTableName() != null) {
            parts.add("表: " + snapshot.getTableName());
        }
        if (snapshot.getSelectedSql() != null) {
            String sql = snapshot.getSelectedSql().trim();
            if (sql.length() > 30) sql = sql.substring(0, 30) + "...";
            parts.add("SQL: " + sql);
        } else if (snapshot.getExecutedSql() != null) {
            String sql = snapshot.getExecutedSql().trim();
            if (sql.length() > 30) sql = sql.substring(0, 30) + "...";
            parts.add("SQL: " + sql);
        }
        if (snapshot.getRowCount() != null) {
            parts.add("结果: " + snapshot.getRowCount() + " 行");
        }
        if (snapshot.getSampleRows() != null && !snapshot.getSampleRows().isEmpty()) {
            parts.add("样例: " + snapshot.getSampleRows().size() + " 行");
        }
        if (snapshot.getErrorMessage() != null) {
            parts.add("错误: " + snapshot.getErrorMessage().substring(0, Math.min(30, snapshot.getErrorMessage().length())));
        }
        if (snapshot.getContextMode() == AiContextSnapshot.ContextMode.STRUCTURE_ONLY) {
            parts.add("(仅结构信息)");
        }
        return String.join(" | ", parts);
    }
}
