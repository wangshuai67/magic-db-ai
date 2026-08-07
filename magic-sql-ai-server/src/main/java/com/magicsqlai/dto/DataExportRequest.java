package com.magicsqlai.dto;

import lombok.Data;

@Data
public class DataExportRequest {

    private Long dataSourceId;

    private String databaseName;

    private String schemaName;

    /**
     * TABLE or SQL.
     */
    private String sourceType = "SQL";

    private String tableName;

    private String sql;

    /**
     * CSV, XLSX, JSONL or INSERT_SQL.
     */
    private String format = "XLSX";

    /**
     * STANDARD keeps the ordinary full-export threshold; BIG_DATA allows large split exports.
     */
    private String channel = "STANDARD";

    private String fileName;

    private Integer splitRows;

    private Boolean compressed;

    private Boolean includeHeader;

    private Long maxRows;

    private Integer fetchSize;
}
