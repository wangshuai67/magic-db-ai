package com.magicsqlai.vo;

import lombok.Builder;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@Builder
public class BackupTaskVO {

    private String taskId;

    private String taskType;

    private String title;

    private Long dataSourceId;

    private String databaseName;

    private Long backupId;

    private String status;

    private Integer progress;

    private String currentStep;

    private Long completedUnits;

    private Long totalUnits;

    private Long successUnits;

    private Long failedUnits;

    private String resultReference;

    private String errorMessage;

    private boolean cancelable;

    private LocalDateTime createdAt;

    private LocalDateTime startedAt;

    private LocalDateTime finishedAt;

    private LocalDateTime updatedAt;
}