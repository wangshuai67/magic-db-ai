package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DataGeneratorDTO;
import com.magicsqlai.entity.ToolUsageRecord;
import com.magicsqlai.service.DataGeneratorService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.DataGeneratorTaskVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

import java.sql.SQLException;
import java.util.List;
import java.util.Map;

@Slf4j
@RestController
@RequestMapping("/api/data-generator")
@RequiredArgsConstructor
public class DataGeneratorController {

    private final DataGeneratorService dataGeneratorService;
    private final ToolUsageRecordService toolUsageRecordService;

    @GetMapping("/infer-rules")
    public Result<List<DataGeneratorDTO.ColumnRule>> inferRules(
            @RequestParam Long dataSourceId,
            @RequestParam String tableName,
            @RequestParam(required = false) String databaseName,
            @RequestParam(required = false) String schemaName) throws SQLException {
        log.info("[data-generator] inferRules dataSourceId={} tableName={}", dataSourceId, tableName);
        List<DataGeneratorDTO.ColumnRule> result = dataGeneratorService.inferRules(dataSourceId, databaseName, schemaName, tableName);
        log.info("[data-generator] inferRules success rulesCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping("/preview")
    public Result<List<Map<String, Object>>> preview(@RequestBody DataGeneratorDTO dto) throws SQLException {
        log.info("[data-generator] preview table={} rowCount={}", dto.getTableName(), dto.getRowCount());
        dto.setPreview(true);
        List<Map<String, Object>> result = dataGeneratorService.preview(dto);
        log.info("[data-generator] preview success resultCount={}", result != null ? result.size() : 0);
        return Result.success(result);
    }

    @PostMapping("/execute")
    public Result<Integer> execute(@RequestBody DataGeneratorDTO dto) throws SQLException {
        log.info("[data-generator] execute table={} rowCount={}", dto.getTableName(), dto.getRowCount());
        long start = System.currentTimeMillis();
        ToolUsageRecord record = new ToolUsageRecord();
        record.setToolType("DATA_GENERATOR");
        record.setDataSourceId(dto.getDataSourceId());
        record.setDatabaseName(dto.getDatabaseName());
        record.setParameters("{\"table\":\"" + dto.getTableName() + "\",\"rowCount\":" + dto.getRowCount() + "}");
        try {
            Integer inserted = dataGeneratorService.execute(dto);
            record.setStatus("success");
            record.setResultSummary("{\"rowsInserted\":" + inserted + "}");
            log.info("[data-generator] execute success rowsInserted={}", inserted);
            return Result.success(inserted);
        } catch (Exception e) {
            record.setStatus("failed");
            record.setErrorMessage(e.getMessage());
            log.error("[data-generator] execute failed", e);
            throw e;
        } finally {
            record.setDuration(System.currentTimeMillis() - start);
            try { toolUsageRecordService.saveRecord(record); } catch (Exception ignored) {}
        }
    }

    @PostMapping("/tasks")
    public Result<DataGeneratorTaskVO> createTask(@RequestBody DataGeneratorDTO dto) {
        log.info("[data-generator] createTask table={} rowCount={}", dto.getTableName(), dto.getRowCount());
        return Result.success(dataGeneratorService.createTask(dto));
    }

    @GetMapping("/tasks")
    public Result<List<DataGeneratorTaskVO>> listTasks() {
        return Result.success(dataGeneratorService.listTasks());
    }

    @GetMapping("/tasks/{taskId}")
    public Result<DataGeneratorTaskVO> getTask(@PathVariable String taskId) {
        return Result.success(dataGeneratorService.getTask(taskId));
    }

    @PostMapping("/tasks/{taskId}/cancel")
    public Result<DataGeneratorTaskVO> cancelTask(@PathVariable String taskId) {
        log.info("[data-generator] cancelTask taskId={}", taskId);
        return Result.success(dataGeneratorService.cancelTask(taskId));
    }

    @DeleteMapping("/tasks/{taskId}")
    public Result<Void> deleteTask(@PathVariable String taskId) {
        log.info("[data-generator] deleteTask taskId={}", taskId);
        dataGeneratorService.deleteTask(taskId);
        return Result.success();
    }
}
