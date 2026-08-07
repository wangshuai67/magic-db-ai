package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class AiDesignTableResultVO {

    private String ddl;

    private String tableName;

    private String explanation;

    /**
     * 从 DDL 解析出的结构化列定义（第一张表），供前端以数据字典表格展示。
     * 多表场景请优先消费 {@link #tables}，此字段保留向后兼容。
     */
    private List<Column> columns;

    /** 解析出的所有表（支持一次设计多张表）。 */
    private List<Table> tables;

    private String rawResponse;

    private TokenUsageVO tokenUsage;

    @Data
    public static class Table {
        private String tableName;
        private String ddl;
        private List<Column> columns;
    }

    @Data
    public static class Column {
        private String name;
        private String type;
        private boolean nullable;
        private boolean primaryKey;
        private String defaultValue;
        private String comment;
    }
}
