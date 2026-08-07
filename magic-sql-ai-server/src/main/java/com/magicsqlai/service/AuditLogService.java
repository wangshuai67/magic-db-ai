package com.magicsqlai.service;

import com.magicsqlai.dto.AuditLogQueryDTO;
import com.magicsqlai.entity.AuditLog;

import java.util.List;

public interface AuditLogService {
    void save(AuditLog log);
    List<AuditLog> query(AuditLogQueryDTO dto);
    long count(AuditLogQueryDTO dto);
    void batchDelete(List<Long> ids);
}
