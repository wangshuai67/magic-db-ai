package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

/**
 * 表信息
 */
@Data
public class TableVO {

    /**
     * 表名
     */
    private String tableName;

    /**
     * 表注释
     */
    private String tableComment;

    /**
     * 字段列表
     */
    private List<ColumnVO> columns;

    /**
     * 索引列表
     */
    private List<IndexVO> indices;

    /**
     * 外键列表
     */
    private List<ForeignKeyVO> foreignKeys;

    /**
     * CHECK 约束列表
     */
    private List<CheckConstraintVO> checkConstraints;

    /**
     * 触发器列表
     */
    private List<TriggerVO> triggers;

    /**
     * 表选项
     */
    private TableOptionsVO tableOptions;

    @Data
    public static class ColumnVO {
        private String columnName;
        private String dataType;
        private Integer columnSize;
        private Integer decimalDigits;
        private Boolean nullable;
        private String defaultValue;
        private String columnComment;
        private Boolean primaryKey;
        private Boolean autoIncrement;
    }

    @Data
    public static class IndexVO {
        private String indexName;
        private Boolean unique;
        /** Whether this index is the physical backing index of the table primary-key constraint. */
        private Boolean primaryKey;
        private List<String> columnNames;
        /** PostgreSQL catalog definition from pg_get_indexdef, retained for lossless DDL export. */
        private String rawDefinition;
        /** PostgreSQL expression-index expression, when present. */
        private String expression;
        /** PostgreSQL partial-index predicate, when present. */
        private String predicate;
    }

    @Data
    public static class ForeignKeyVO {
        private String constraintName;
        private String columnName;
        private String referencedSchemaName;
        private String referencedTableName;
        private String referencedColumnName;
        private Integer updateRule;
        private Integer deleteRule;
    }

    @Data
    public static class CheckConstraintVO {
        private String constraintName;
        private String checkClause;
        private Boolean enforced;
    }

    @Data
    public static class TriggerVO {
        private String triggerName;
        private String timing;
        private String event;
        private String body;
        private String status;
    }

    @Data
    public static class TableOptionsVO {
        private String engine;
        private String charset;
        private String collation;
        private String tablespace;
        private String fillfactor;
    }
}
