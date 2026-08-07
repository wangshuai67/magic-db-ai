package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.SyncCompareDTO;
import com.magicsqlai.dto.SyncExecuteDTO;
import com.magicsqlai.dto.SyncScriptDTO;
import com.magicsqlai.entity.ToolUsageRecord;
import com.magicsqlai.service.SyncService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.SyncCompareResultVO;
import com.magicsqlai.vo.SyncExecuteResultVO;
import com.magicsqlai.vo.SyncScriptResultVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

@Slf4j
@RestController
@RequestMapping("/api/sync")
@RequiredArgsConstructor
public class SyncController {

    private final SyncService syncService;
    private final ToolUsageRecordService toolUsageRecordService;

    @PostMapping("/compare")
    public Result<SyncCompareResultVO> compare(@Valid @RequestBody SyncCompareDTO dto) throws Exception {
        log.info("[sync] compare sourceDs={} sourceDb={}", dto.getSourceDataSourceId(), dto.getSourceDatabaseName());
        long start = System.currentTimeMillis();
        ToolUsageRecord record = new ToolUsageRecord();
        record.setToolType("DATA_SYNC");
        record.setDataSourceId(dto.getSourceDataSourceId());
        record.setDatabaseName(dto.getSourceDatabaseName());
        record.setTargetDataSourceId(dto.getTargetDataSourceId());
        record.setTargetDatabaseName(dto.getTargetDatabaseName());
        record.setParameters("{\"action\":\"compare\"}");
        try {
            SyncCompareResultVO result = syncService.compareStructure(dto);
            record.setStatus("success");
            int total = result.getSummary() != null ? result.getSummary().getTablesToAdd() + result.getSummary().getTablesToModify() + result.getSummary().getTablesToDrop() : 0;
            record.setResultSummary("{\"diffs\":" + total + "}");
            log.info("[sync] compare success diffs={}", total);
            return Result.success(result);
        } catch (Exception e) {
            record.setStatus("failed");
            record.setErrorMessage(e.getMessage());
            log.error("[sync] compare failed", e);
            throw e;
        } finally {
            record.setDuration(System.currentTimeMillis() - start);
            try { toolUsageRecordService.saveRecord(record); } catch (Exception ignored) {}
        }
    }

    @PostMapping("/scripts")
    public Result<SyncScriptResultVO> generateScripts(@Valid @RequestBody SyncScriptDTO dto) throws Exception {
        log.info("[sync] generateScripts");
        SyncScriptResultVO result = syncService.generateSyncScripts(dto);
        log.info("[sync] generateScripts success");
        return Result.success(result);
    }

    @PostMapping("/execute")
    public Result<SyncExecuteResultVO> execute(@Valid @RequestBody SyncExecuteDTO dto) {
        log.info("[sync] execute scriptCount={}", dto.getScripts() != null ? dto.getScripts().size() : 0);
        long start = System.currentTimeMillis();
        ToolUsageRecord record = new ToolUsageRecord();
        record.setToolType("DATA_SYNC");
        record.setParameters("{\"action\":\"execute\",\"scriptCount\":" + (dto.getScripts() != null ? dto.getScripts().size() : 0) + "}");
        try {
            SyncExecuteResultVO result = syncService.executeSyncScripts(dto);
            record.setStatus("success");
            record.setResultSummary("{\"success\":" + result.getSuccess() + ",\"failed\":" + result.getFailed() + "}");
            log.info("[sync] execute success success={} failed={}", result.getSuccess(), result.getFailed());
            return Result.success(result);
        } catch (Exception e) {
            record.setStatus("failed");
            record.setErrorMessage(e.getMessage());
            log.error("[sync] execute failed", e);
            throw e;
        } finally {
            record.setDuration(System.currentTimeMillis() - start);
            try { toolUsageRecordService.saveRecord(record); } catch (Exception ignored) {}
        }
    }
}
