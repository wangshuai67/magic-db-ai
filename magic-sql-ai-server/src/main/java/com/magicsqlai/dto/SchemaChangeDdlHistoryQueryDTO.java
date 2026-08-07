package com.magicsqlai.dto;

import lombok.Data;

import java.time.LocalDateTime;

@Data
public class SchemaChangeDdlHistoryQueryDTO {
    private Long dataSourceId;
    private String databaseName;
    private String ddlType;
    private String keyword;
    private LocalDateTime startTime;
    private LocalDateTime endTime;
    private Integer page = 1;
    private Integer pageSize = 20;
}
