package com.magicsqlai.vo;

import lombok.Data;

import java.time.LocalDateTime;

@Data
public class SchemaChangeDdlHistoryVO {
    private Long id;
    private Long dataSourceId;
    private String dataSourceName;
    private String databaseName;
    private String sqlContent;
    private Integer executionTime;
    private Integer rowCount;
    private Integer status;
    private LocalDateTime createTime;
    private String ddlType;
    private String objectType;
    private String objectName;
    private String riskLevel;
    private String riskDescription;
    private Boolean parsed;
}
