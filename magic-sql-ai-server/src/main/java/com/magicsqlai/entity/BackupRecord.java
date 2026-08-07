package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableLogic;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("backup_record")
public class BackupRecord {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String name;
    private Long dataSourceId;
    private String databaseName;
    private String backupType;
    private Integer includeData;
    private Integer includeStructure;
    private Integer compressed;
    private String filePath;
    private Long fileSize;
    private Integer tableCount;
    private Long rowCount;
    private String status;
    private String errorMsg;

    @TableLogic
    private Integer deleted;
    private LocalDateTime createTime;
    private LocalDateTime updateTime;
}
