package com.magicsqlai.importtask.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("import_task")
public class ImportTaskEntity {
    @TableId(type = IdType.INPUT)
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
    private String preludeSql;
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
    private Boolean cancelRequested;
    private Boolean cancelable;
    private LocalDateTime createdAt;
    private LocalDateTime startedAt;
    private LocalDateTime finishedAt;
    private LocalDateTime updatedAt;
}
