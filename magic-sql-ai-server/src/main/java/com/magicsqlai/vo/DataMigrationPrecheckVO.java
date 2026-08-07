package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class DataMigrationPrecheckVO {
    private String sourceDbType;
    private String targetDbType;
    private String status;
    private boolean supported;
    private boolean blocked;
    private String summary;
    private int totalTables;
    private int totalColumns;
    private int okCount;
    private int warnCount;
    private int manualCount;
    private int blockedCount;
    private List<PrecheckIssue> issues;
    private List<TablePrecheck> tables;

    @Data
    public static class PrecheckIssue {
        private String level;
        private String code;
        private String message;
    }

    @Data
    public static class TablePrecheck {
        private String sourceTableName;
        private String targetTableName;
        private boolean existsInTarget;
        private String status;
        private List<ColumnMappingPrecheck> columnMappings;
    }

    @Data
    public static class ColumnMappingPrecheck {
        private String sourceColumn;
        private String targetColumn;
        private String sourceType;
        private String targetType;
        private String status;
        private String message;
    }
}
