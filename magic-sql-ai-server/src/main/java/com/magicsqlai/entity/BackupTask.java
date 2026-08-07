package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("backup_task")
public class BackupTask {

    @TableId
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

    private Integer cancelable;

    private LocalDateTime createdAt;

    private LocalDateTime startedAt;

    private LocalDateTime finishedAt;

    private LocalDateTime updatedAt;
}