package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class SchemaCompareResultVO {

    private List<TableDiff> tableDiffs;
    private String syncSql;

    public enum DiffType { ADDED, REMOVED, MODIFIED, UNCHANGED }

    @Data
    public static class TableDiff {
        private String tableName;
        private DiffType type;
        private List<ColumnDiff> columnDiffs;
        private List<IndexDiff> indexDiffs;
        private String alterSql;
    }

    @Data
    public static class ColumnDiff {
        private String columnName;
        private DiffType type;
        private String sourceType;
        private String targetType;
    }

    @Data
    public static class IndexDiff {
        private String indexName;
        private DiffType type;
    }
}
