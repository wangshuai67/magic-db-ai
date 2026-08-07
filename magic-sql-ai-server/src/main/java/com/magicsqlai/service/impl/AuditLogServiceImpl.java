package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.magicsqlai.dto.AuditLogQueryDTO;
import com.magicsqlai.entity.AuditLog;
import com.magicsqlai.mapper.AuditLogMapper;
import com.magicsqlai.service.AuditLogService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.List;

@Service
@RequiredArgsConstructor
public class AuditLogServiceImpl implements AuditLogService {

    private final AuditLogMapper auditLogMapper;

    @Override
    public void save(AuditLog log) {
        auditLogMapper.insert(log);
    }

    @Override
    public List<AuditLog> query(AuditLogQueryDTO dto) {
        Page<AuditLog> page = new Page<>(dto.getPageNum(), dto.getPageSize());
        auditLogMapper.selectPage(page, buildWrapper(dto));
        return page.getRecords();
    }

    @Override
    public long count(AuditLogQueryDTO dto) {
        // COUNT 查询不能带 ORDER BY(H2 等严格数据库会直接语法错误)
        return auditLogMapper.selectCount(buildWrapper(dto, false));
    }

    @Override
    public void batchDelete(List<Long> ids) {
        if (ids == null || ids.isEmpty()) return;
        auditLogMapper.deleteBatchIds(ids);
    }

    private LambdaQueryWrapper<AuditLog> buildWrapper(AuditLogQueryDTO dto) {
        return buildWrapper(dto, true);
    }

    private LambdaQueryWrapper<AuditLog> buildWrapper(AuditLogQueryDTO dto, boolean withOrder) {
        LambdaQueryWrapper<AuditLog> qw = new LambdaQueryWrapper<>();
        if (dto.getUserId() != null) {
            qw.eq(AuditLog::getUserId, dto.getUserId());
        }
        if (StringUtils.hasText(dto.getOperation())) {
            qw.eq(AuditLog::getOperation, dto.getOperation());
        }
        if (StringUtils.hasText(dto.getResourceType())) {
            qw.eq(AuditLog::getResourceType, dto.getResourceType());
        }
        if (StringUtils.hasText(dto.getStatus())) {
            qw.eq(AuditLog::getStatus, dto.getStatus());
        }
        if (dto.getStartTime() != null) {
            qw.ge(AuditLog::getCreateTime, dto.getStartTime());
        }
        if (dto.getEndTime() != null) {
            qw.le(AuditLog::getCreateTime, dto.getEndTime());
        }
        if (withOrder) {
            qw.orderByDesc(AuditLog::getCreateTime);
        }
        return qw;
    }
}
