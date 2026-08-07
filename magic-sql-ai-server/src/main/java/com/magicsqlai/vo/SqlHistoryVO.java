package com.magicsqlai.vo;

import lombok.Data;

import java.time.LocalDateTime;

@Data
public class SqlHistoryVO {
    private Long id;
    private Long dataSourceId;
    private String dataSourceName;
    private String databaseName;
    private String sqlContent;
    private Integer executionTime;
    private Integer rowCount;
    private Integer status;
    private String errorMessage;
    private LocalDateTime createTime;
}
