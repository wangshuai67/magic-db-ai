package com.magicsqlai.dto;

import lombok.Data;

import java.time.LocalDateTime;

@Data
public class SqlHistoryQueryDTO {

    private Long dataSourceId;

    private String keyword;

    private Integer status;

    private LocalDateTime startTime;

    private LocalDateTime endTime;

    private Integer page = 1;

    private Integer pageSize = 20;

    private String databaseName;
}
