package com.magicsqlai.dto;

import lombok.Data;

import java.util.List;
import java.util.Map;

/**
 * AI 上下文快照 —— 统一的 AI 任务上下文结构。
 *
 * <p>包含连接、库表、SQL、结果集、错误、执行计划等全量上下文，
 * 用于替代前端各处分散的上下文构建逻辑，为所有 AI 任务提供一致的结构化输入。
 *
 * <p>所有字段均为可选，具体 AI 任务根据需要从快照中提取所需字段。
 *
 * @see AiContextSnapshotBuilder
 */
@Data
public class AiContextSnapshot {

    // ==================== 连接与数据库上下文 ====================

    /** 数据源 ID */
    private Long dataSourceId;

    /** 数据库名 */
    private String databaseName;

    /** Schema 名 */
    private String schemaName;

    /** 数据库类型，如 MySQL、PostgreSQL、MongoDB、Redis 等 */
    private String dbType;

    // ==================== SQL 编辑器上下文 ====================

    /** 当前编辑器中的完整 SQL 内容 */
    private String editorSql;

    /** 用户选中的 SQL 片段 */
    private String selectedSql;

    /** 自然语言描述（用于生成 SQL、设计表等） */
    private String description;

    /** 表结构上下文（如 CREATE TABLE 语句、字段列表等） */
    private String schemaContext;

    // ==================== 执行结果上下文 ====================

    /** 最近一次执行的 SQL */
    private String executedSql;

    /** 执行错误信息 */
    private String errorMessage;

    /** 执行计划（EXPLAIN 结果） */
    private String explainPlan;

    /** 结果集总行数 */
    private Integer rowCount;

    /** 结果集列统计信息 */
    private List<ColumnStats> columns;

    /** 结果集样例数据（默认不超过 20 行） */
    private List<Map<String, Object>> sampleRows;

    /**
     * 用户针对结果集提出的问题（仅 AI 结果集问数场景使用）。
     *
     * <p>当 `question` 同时与 `columns + executedSql` 出现时，应路由到结果集问答任务，
     * 而非把问题当作"生成 SQL 的自然语言描述"。
     */
    private String question;

    // ==================== 表结构上下文 ====================

    /** 当前选中的表名 */
    private String tableName;

    /** 表列信息 */
    private List<TableColumn> tableColumns;

    /** 表索引信息 */
    private List<TableIndex> tableIndexes;

    // ==================== 通用配置 ====================

    /** 模型提供商 */
    private String modelProvider;

    /** 上下文模式：FULL（完整，含样例数据）或 STRUCTURE_ONLY（仅结构信息） */
    private ContextMode contextMode = ContextMode.FULL;

    /** 上下文摘要（用于前端展示） */
    private String summary;

    /**
     * 上下文模式枚举
     */
    public enum ContextMode {
        /** 完整上下文，包含样例数据 */
        FULL,
        /** 仅结构信息，不含样例数据 */
        STRUCTURE_ONLY
    }

    /**
     * 列统计信息
     */
    @Data
    public static class ColumnStats {
        private String name;
        private String dataType;
        private Object min;
        private Object max;
        private Double avg;
        private Integer nullCount;
        private Integer distinctCount;
        private List<Map<String, Object>> topValues;
    }

    /**
     * 表列信息
     */
    @Data
    public static class TableColumn {
        private String name;
        private String dataType;
        private String comment;
        private Boolean nullable;
        private Boolean primaryKey;
        private String defaultValue;
    }

    /**
     * 表索引信息
     */
    @Data
    public static class TableIndex {
        private String name;
        private List<String> columns;
        private Boolean unique;
        private String type;
    }
}
