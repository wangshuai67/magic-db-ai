package com.magicsqlai.dto;

import lombok.Data;

import java.time.LocalDateTime;

@Data
public class AuditLogQueryDTO {
    private Long userId;
    private String operation;
    private String resourceType;
    private String status;
    private LocalDateTime startTime;
    private LocalDateTime endTime;
    private Integer pageNum = 1;
    private Integer pageSize = 50;
}
