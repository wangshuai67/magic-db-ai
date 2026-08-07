package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.AuditLogQueryDTO;
import com.magicsqlai.entity.AuditLog;
import com.magicsqlai.service.AuditLogService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@Slf4j
@RestController
@RequestMapping("/api/audit")
@RequiredArgsConstructor
public class AuditLogController {

    private final AuditLogService auditLogService;

    @PostMapping("/query")
    public Result<List<AuditLog>> query(@RequestBody AuditLogQueryDTO dto) {
        log.info("[audit] query");
        List<AuditLog> result = auditLogService.query(dto);
        log.info("[audit] query resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping("/count")
    public Result<Long> count(@RequestBody AuditLogQueryDTO dto) {
        log.info("[audit] count");
        Long result = auditLogService.count(dto);
        log.info("[audit] count result={}", result);
        return Result.success(result);
    }

    @PostMapping("/delete")
    public Result<Void> delete(@RequestBody List<Long> ids) {
        log.info("[audit] delete idsCount={}", ids != null ? ids.size() : 0);
        auditLogService.batchDelete(ids);
        log.info("[audit] delete success");
        return Result.success();
    }
}
