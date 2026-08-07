package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DataCompareDTO;
import com.magicsqlai.dto.DataCompareRowsDTO;
import com.magicsqlai.dto.DataCompareScriptDTO;
import com.magicsqlai.dto.SyncExecuteDTO;
import com.magicsqlai.entity.ToolUsageRecord;
import com.magicsqlai.service.DataCompareService;
import com.magicsqlai.service.SyncService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.CompareProgressVO;
import com.magicsqlai.vo.DataCompareResultVO;
import com.magicsqlai.vo.MultiTableDataCompareResultVO;
import com.magicsqlai.vo.SyncExecuteResultVO;
import com.magicsqlai.vo.SyncScriptResultVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

@Slf4j
@RestController
@RequestMapping("/api/data-compare")
@RequiredArgsConstructor
public class DataCompareController {

    private final DataCompareService dataCompareService;
    private final SyncService syncService;
    private final ToolUsageRecordService toolUsageRecordService;

    @PostMapping("/compare")
    public Result<DataCompareResultVO> compare(@Valid @RequestBody DataCompareDTO dto) throws Exception {
        log.info("[data-compare] compare sourceDs={} sourceDb={} table={}", dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getTableName());
        long start = System.currentTimeMillis();
        ToolUsageRecord record = new ToolUsageRecord();
        record.setToolType("DATA_COMPARE");
        record.setDataSourceId(dto.getSourceDataSourceId());
        record.setDatabaseName(dto.getSourceDatabaseName());
        record.setTargetDataSourceId(dto.getTargetDataSourceId());
        record.setTargetDatabaseName(dto.getTargetDatabaseName());
        record.setParameters("{\"action\":\"compare\",\"table\":\"" + dto.getTableName() + "\"}");
        try {
            DataCompareResultVO result = dataCompareService.compareData(dto);
            record.setStatus("success");
            int matched = result.getSummary() != null ? result.getSummary().getUnchangedRows() : 0;
            int mismatched = result.getSummary() != null ? result.getSummary().getModifiedRows() : 0;
            record.setResultSummary("{\"matched\":" + matched + ",\"mismatched\":" + mismatched + "}");
            log.info("[data-compare] compare success matched={} mismatched={}", matched, mismatched);
            return Result.success(result);
        } catch (Exception e) {
            record.setStatus("failed");
            record.setErrorMessage(e.getMessage());
            log.error("[data-compare] compare failed", e);
            throw e;
        } finally {
            record.setDuration(System.currentTimeMillis() - start);
            try { toolUsageRecordService.saveRecord(record); } catch (Exception ignored) {}
        }
    }

    @PostMapping("/compare-rows")
    public Result<DataCompareResultVO> compareRows(@Valid @RequestBody DataCompareRowsDTO dto) throws Exception {
        log.info("[data-compare] compareRows sourceDs={} sourceDb={} table={} keys={}",
                dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getTableName(),
                dto.getKeys() != null ? dto.getKeys().size() : 0);
        long start = System.currentTimeMillis();
        ToolUsageRecord record = new ToolUsageRecord();
        record.setToolType("DATA_COMPARE");
        record.setDataSourceId(dto.getSourceDataSourceId());
        record.setDatabaseName(dto.getSourceDatabaseName());
        record.setTargetDataSourceId(dto.getTargetDataSourceId());
        record.setTargetDatabaseName(dto.getTargetDatabaseName());
        record.setParameters("{\"action\":\"compare-rows\",\"table\":\"" + dto.getTableName() + "\",\"keys\":" +
                (dto.getKeys() != null ? dto.getKeys().size() : 0) + "}");
        try {
            DataCompareResultVO result = dataCompareService.compareRows(dto);
            record.setStatus("success");
            int matched = result.getSummary() != null ? result.getSummary().getUnchangedRows() : 0;
            int mismatched = result.getSummary() != null ? result.getSummary().getModifiedRows() : 0;
            record.setResultSummary("{\"matched\":" + matched + ",\"mismatched\":" + mismatched + "}");
            log.info("[data-compare] compareRows success matched={} mismatched={}", matched, mismatched);
            return Result.success(result);
        } catch (Exception e) {
            record.setStatus("failed");
            record.setErrorMessage(e.getMessage());
            log.error("[data-compare] compareRows failed", e);
            throw e;
        } finally {
            record.setDuration(System.currentTimeMillis() - start);
            try { toolUsageRecordService.saveRecord(record); } catch (Exception ignored) {}
        }
    }

    @PostMapping("/compare-batch")
    public Result<MultiTableDataCompareResultVO> compareBatch(@RequestBody DataCompareDTO dto) throws Exception {
        log.info("[data-compare] compareBatch sourceDs={} tablesCount={}", dto.getSourceDataSourceId(), dto.getTableNames() != null ? dto.getTableNames().size() : 0);
        long start = System.currentTimeMillis();
        ToolUsageRecord record = new ToolUsageRecord();
        record.setToolType("DATA_COMPARE");
        record.setDataSourceId(dto.getSourceDataSourceId());
        record.setDatabaseName(dto.getSourceDatabaseName());
        record.setTargetDataSourceId(dto.getTargetDataSourceId());
        record.setTargetDatabaseName(dto.getTargetDatabaseName());
        record.setParameters("{\"action\":\"compare-batch\",\"tables\":" + (dto.getTableNames() != null ? dto.getTableNames().size() : 0) + "}");
        try {
            MultiTableDataCompareResultVO result = dataCompareService.compareMultipleTables(dto);
            record.setStatus("success");
            record.setResultSummary("{\"tables\":" + (result.getResults() != null ? result.getResults().size() : 0) + "}");
            log.info("[data-compare] compareBatch success tableResults={}", result.getResults() != null ? result.getResults().size() : 0);
            return Result.success(result);
        } catch (Exception e) {
            record.setStatus("failed");
            record.setErrorMessage(e.getMessage());
            log.error("[data-compare] compareBatch failed", e);
            throw e;
        } finally {
            record.setDuration(System.currentTimeMillis() - start);
            try { toolUsageRecordService.saveRecord(record); } catch (Exception ignored) {}
        }
    }

    @GetMapping("/progress/{taskId}")
    public Result<CompareProgressVO> getProgress(@PathVariable String taskId) {
        log.info("[data-compare] getProgress taskId={}", taskId);
        CompareProgressVO result = dataCompareService.getProgress(taskId);
        log.info("[data-compare] getProgress success status={} processedRows={}", result != null ? result.getStatus() : null, result != null ? result.getProcessedRows() : 0);
        return Result.success(result);
    }

    @PostMapping("/scripts")
    public Result<SyncScriptResultVO> generateScripts(@Valid @RequestBody DataCompareScriptDTO dto) throws Exception {
        log.info("[data-compare] generateScripts");
        SyncScriptResultVO result = dataCompareService.generateDataSyncScripts(dto);
        log.info("[data-compare] generateScripts success");
        return Result.success(result);
    }

    @PostMapping("/execute")
    public Result<SyncExecuteResultVO> execute(@Valid @RequestBody SyncExecuteDTO dto) {
        log.info("[data-compare] execute scriptCount={}", dto.getScripts() != null ? dto.getScripts().size() : 0);
        SyncExecuteResultVO result = syncService.executeSyncScripts(dto);
        log.info("[data-compare] execute success success={} failed={}", result.getSuccess(), result.getFailed());
        return Result.success(result);
    }
}
