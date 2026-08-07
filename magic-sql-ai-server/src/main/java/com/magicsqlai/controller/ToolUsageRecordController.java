package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.entity.ToolUsageRecord;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.PageResult;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;

@Slf4j
@RestController
@RequestMapping("/api/tool-records")
@RequiredArgsConstructor
public class ToolUsageRecordController {

    private final ToolUsageRecordService service;

    @GetMapping
    public Result<PageResult<ToolUsageRecord>> listRecords(
            @RequestParam(required = false) String toolType,
            @RequestParam(required = false) Long dataSourceId,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) @DateTimeFormat(pattern = "yyyy-MM-dd HH:mm:ss") LocalDateTime startTime,
            @RequestParam(required = false) @DateTimeFormat(pattern = "yyyy-MM-dd HH:mm:ss") LocalDateTime endTime,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "20") int pageSize) {
        log.info("[tool-record] listRecords toolType={} dataSourceId={} page={}", toolType, dataSourceId, page);
        PageResult<ToolUsageRecord> result = service.listRecords(toolType, dataSourceId, status, startTime, endTime, page, pageSize);
        log.info("[tool-record] listRecords success total={}", result != null ? result.getTotal() : 0);
        return Result.success(result);
    }

    @GetMapping("/{id}")
    public Result<ToolUsageRecord> getRecord(@PathVariable Long id) {
        log.info("[tool-record] getRecord id={}", id);
        ToolUsageRecord result = service.getRecord(id);
        log.info("[tool-record] getRecord success");
        return Result.success(result);
    }

    @DeleteMapping("/{id}")
    public Result<Void> deleteRecord(@PathVariable Long id) {
        log.info("[tool-record] deleteRecord id={}", id);
        service.deleteRecord(id);
        log.info("[tool-record] deleteRecord success");
        return Result.success();
    }

    @DeleteMapping("/batch")
    public Result<Integer> deleteRecordsByType(
            @RequestParam(required = false) String toolType,
            @RequestParam(required = false) @DateTimeFormat(pattern = "yyyy-MM-dd HH:mm:ss") LocalDateTime before) {
        log.info("[tool-record] deleteRecordsByType toolType={} before={}", toolType, before);
        Integer result = service.deleteRecordsByType(toolType, before);
        log.info("[tool-record] deleteRecordsByType success deleted={}", result);
        return Result.success(result);
    }
}
