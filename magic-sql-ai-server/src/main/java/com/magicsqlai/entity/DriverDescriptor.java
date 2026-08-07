package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.FieldFill;
import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("driver_descriptor")
public class DriverDescriptor {
    @TableId(type = IdType.AUTO)
    private Long id;

    private String driverKey;
    private String name;
    private String description;
    private String category;
    private String driverClass;
    private String sampleUrl;
    private Integer defaultPort;
    private String defaultDatabase;
    private String defaultUser;
    private String webUrl;
    private String icon;
    private Integer embedded;
    private Integer promoted;
    private Integer custom;
    private String connectionProperties;
    private String providerId;
    private Integer anonymousAccess;
    private Integer allowsEmptyPassword;
    private Integer propagateDriverProperties;
    private Integer threadSafe;
    private Integer instantiable;
    private Integer disabled;
    private String driverParameters;

    @TableField(fill = FieldFill.INSERT)
    private LocalDateTime createTime;

    @TableField(fill = FieldFill.INSERT_UPDATE)
    private LocalDateTime updateTime;
}
