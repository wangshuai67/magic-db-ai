package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class DataTransferPreviewVO {
    private List<TableTransferPreview> tables;

    @Data
    public static class TableTransferPreview {
        private String sourceTableName;
        private String targetTableName;
        private boolean existsInTarget;
        private List<ColumnMappingPreview> columnMappings;
        private List<String> warnings;
    }

    @Data
    public static class ColumnMappingPreview {
        private String sourceColumn;
        private String targetColumn;
        private String sourceType;
        private String targetType;
        private String warning;
    }
}
