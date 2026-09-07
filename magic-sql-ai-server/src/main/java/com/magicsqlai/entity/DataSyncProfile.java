package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableLogic;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("data_sync_profile")
public class DataSyncProfile {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String name;
    private Long sourceDatasourceId;
    private String sourceDatabase;
    private String sourceSchemaName;
    private Long targetDatasourceId;
    private String targetDatabase;
    private String targetSchemaName;
    private String tableNames;
    private String options;

    @TableLogic
    private Integer deleted;
    private LocalDateTime createTime;
    private LocalDateTime updateTime;
}
