package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.SchemaChangeDdlHistoryQueryDTO;
import com.magicsqlai.service.SchemaChangeDdlHistoryService;
import com.magicsqlai.vo.PageResult;
import com.magicsqlai.vo.SchemaChangeDdlHistoryVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDateTime;

@Slf4j
@RestController
@RequestMapping("/api/schema-change-ddl")
@RequiredArgsConstructor
public class SchemaChangeDdlHistoryController {

    private final SchemaChangeDdlHistoryService schemaChangeDdlHistoryService;

    @GetMapping("/history")
    public Result<PageResult<SchemaChangeDdlHistoryVO>> history(
            @RequestParam(required = false) Long dataSourceId,
            @RequestParam(required = false) String databaseName,
            @RequestParam(required = false) String ddlType,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) LocalDateTime startTime,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) LocalDateTime endTime,
            @RequestParam(required = false, defaultValue = "1") Integer page,
            @RequestParam(required = false, defaultValue = "20") Integer pageSize) {
        SchemaChangeDdlHistoryQueryDTO query = new SchemaChangeDdlHistoryQueryDTO();
        query.setDataSourceId(dataSourceId);
        query.setDatabaseName(databaseName);
        query.setDdlType(ddlType);
        query.setKeyword(keyword);
        query.setStartTime(startTime);
        query.setEndTime(endTime);
        query.setPage(page);
        query.setPageSize(pageSize);
        log.info("[schema-change-ddl] history dataSourceId={} database={} ddlType={} page={}", dataSourceId, databaseName, ddlType, page);
        return Result.success(schemaChangeDdlHistoryService.searchHistory(query));
    }
}
