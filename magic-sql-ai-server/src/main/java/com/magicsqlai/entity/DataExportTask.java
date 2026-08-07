package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableLogic;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("data_export_task")
public class DataExportTask {

    @TableId(value = "task_id", type = IdType.INPUT)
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
    private String filePath;
    private Long totalRows;
    private Long exportedRows;
    private Long fileSize;
    private Integer progress;
    private String message;

    @TableLogic
    private Integer deleted;
    private LocalDateTime createTime;
    private LocalDateTime finishTime;
    private LocalDateTime updateTime;
}
