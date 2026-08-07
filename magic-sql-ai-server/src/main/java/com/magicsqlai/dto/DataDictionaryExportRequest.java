package com.magicsqlai.dto;

import lombok.Data;

import java.util.List;

@Data
public class DataDictionaryExportRequest {

    private Long dataSourceId;

    private String databaseName;

    private String schemaName;

    private List<String> tableNames;

    private String format = "html";
}
