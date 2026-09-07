package com.magicsqlai.dto;

import lombok.Data;

import java.util.List;

@Data
public class DataTransferDTO {
    private Long sourceDataSourceId;
    private String sourceDatabaseName;
    private String sourceSchemaName;
    private Long targetDataSourceId;
    private String targetDatabaseName;
    private String targetSchemaName;
    private List<TableTransferConfig> tables;
    private Boolean transferStructure = true;
    private Boolean transferData = true;
    private Integer batchSize = 1000;
    private Boolean stopOnError = true;
}
