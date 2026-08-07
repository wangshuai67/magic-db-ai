package com.magicsqlai.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

import java.time.LocalDateTime;

@Data
@TableName("audit_log")
public class AuditLog {
    @TableId(type = IdType.AUTO)
    private Long id;
    private Long userId;
    private String username;
    private String operation;
    private String resourceType;
    private String resourceId;
    private String detail;
    private String clientIp;
    private String userAgent;
    private String status;
    private String errorMsg;
    private Integer durationMs;
    private LocalDateTime createTime;
}
