package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableLogic;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("tool_usage_record")
public class ToolUsageRecord {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String toolType;
    private Long dataSourceId;
    private String databaseName;
    private Long targetDataSourceId;
    private String targetDatabaseName;
    private String parameters;
    private String resultSummary;
    private String status;
    private Long duration;
    private String errorMessage;

    @TableLogic
    private Integer deleted;
    private LocalDateTime createTime;
}
