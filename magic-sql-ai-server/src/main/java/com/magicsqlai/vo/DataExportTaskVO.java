package com.magicsqlai.vo;

import lombok.Builder;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@Builder
public class DataExportTaskVO {

    private String taskId;

    private Long dataSourceId;

    private String databaseName;

    private String schemaName;

    private String sourceType;

    private String tableName;

    private String sqlPreview;

    private String format;

    private String channel;

    private String status;

    private String fileName;

    private String downloadUrl;

    private long totalRows;

    private long exportedRows;

    private long fileSize;

    private int progress;

    private String message;

    private LocalDateTime createTime;

    private LocalDateTime finishTime;

    private LocalDateTime retainedUntil;
}
