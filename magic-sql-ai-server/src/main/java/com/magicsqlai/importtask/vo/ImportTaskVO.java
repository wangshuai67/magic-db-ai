package com.magicsqlai.importtask.vo;

import lombok.Builder;
import lombok.Data;

import java.time.LocalDateTime;
import java.util.List;

@Data
@Builder
public class ImportTaskVO {
    private String taskId;
    private String taskType;
    private String title;
    private Long dataSourceId;
    private String databaseName;
    private String schemaName;
    private String tableName;
    private String fileName;
    private String importType;
    private String transactionMode;
    private String retryOfTaskId;
    private String status;
    private Integer progress;
    private String currentStep;
    private Integer completedUnits;
    private Integer totalUnits;
    private Integer successUnits;
    private Integer failedUnits;
    private Integer successRows;
    private Integer failedRows;
    private String errorMessage;
    private Boolean cancelable;
    private LocalDateTime createdAt;
    private LocalDateTime startedAt;
    private LocalDateTime finishedAt;
    private LocalDateTime updatedAt;
    private List<ImportTaskBatchVO> failedBatches;
}
