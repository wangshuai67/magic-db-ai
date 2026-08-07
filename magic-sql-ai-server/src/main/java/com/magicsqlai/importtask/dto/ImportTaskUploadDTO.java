package com.magicsqlai.importtask.dto;

import lombok.Data;

@Data
public class ImportTaskUploadDTO {
    private Long dataSourceId;
    private String databaseName;
    private String schemaName;
    private String tableName;
    private String fileName;
    private String importType;
    private String transactionMode;
    private String preludeSql;
    private Integer batchSize;
}
