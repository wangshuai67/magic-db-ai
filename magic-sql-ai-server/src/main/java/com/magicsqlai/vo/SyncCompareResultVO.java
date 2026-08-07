package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class SyncCompareResultVO {
    private String sourceDbType;
    private String targetDbType;
    private List<TableDiff> tableDiffs;
    private SyncSummary summary;

    @Data
    public static class TableDiff {
        private String diffType; // ADD, DROP, MODIFY
        private String tableName;
        private String sourceComment;
        private String targetComment;
        private List<ColumnDiff> columnDiffs;
        private List<IndexDiff> indexDiffs;
    }

    @Data
    public static class ColumnDiff {
        private String diffType; // ADD, DROP, MODIFY
        private String columnName;
        private String sourceType;
        private String targetType;
        private Boolean sourceNullable;
        private Boolean targetNullable;
        private String sourceDefault;
        private String targetDefault;
    }

    @Data
    public static class IndexDiff {
        private String diffType; // ADD, DROP, MODIFY
        private String indexName;
        private Boolean sourceUnique;
        private Boolean targetUnique;
        private List<String> sourceColumns;
        private List<String> targetColumns;
    }

    @Data
    public static class SyncSummary {
        private int tablesToAdd;
        private int tablesToDrop;
        private int tablesToModify;
        private int totalColumnChanges;
        private int totalIndexChanges;
    }
}
