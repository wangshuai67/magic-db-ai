package com.magicsqlai.dto;

import lombok.Data;

import java.util.List;

@Data
public class TableTransferConfig {
    private String sourceTableName;
    private String targetTableName;
    private List<ColumnMappingDTO> columnMappings;
    private Boolean createTargetTable = true;

    @Data
    public static class ColumnMappingDTO {
        private String sourceColumn;
        private String targetColumn;
        private String sourceType;
        private String targetType;
    }
}
