package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.DataTransferDTO;
import com.magicsqlai.entity.ToolUsageRecord;
import com.magicsqlai.service.DataTransferService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.DataMigrationPrecheckVO;
import com.magicsqlai.vo.DataTransferPreviewVO;
import com.magicsqlai.vo.DataTransferProgressVO;
import com.magicsqlai.vo.DataTransferResultVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

@Slf4j
@RestController
@RequestMapping("/api/data-transfer")
@RequiredArgsConstructor
public class DataTransferController {

    private final DataTransferService dataTransferService;
    private final ToolUsageRecordService toolUsageRecordService;

    @PostMapping("/migration-precheck")
    public Result<DataMigrationPrecheckVO> migrationPrecheck(@RequestBody DataTransferDTO dto) {
        log.info("[data-transfer] migrationPrecheck sourceDs={} targetDs={}", dto.getSourceDataSourceId(), dto.getTargetDataSourceId());
        DataMigrationPrecheckVO result = dataTransferService.precheckMigration(dto);
        log.info("[data-transfer] migrationPrecheck success status={} blocked={}", result.getStatus(), result.isBlocked());
        return Result.success(result);
    }

    @PostMapping("/preview")
    public Result<DataTransferPreviewVO> preview(@RequestBody DataTransferDTO dto) {
        log.info("[data-transfer] preview sourceDs={} sourceDb={} tableCount={}", dto.getSourceDataSourceId(), dto.getSourceDatabaseName(), dto.getTables() != null ? dto.getTables().size() : 0);
        DataTransferPreviewVO result = dataTransferService.previewTransfer(dto);
        log.info("[data-transfer] preview success");
        return Result.success(result);
    }

    @PostMapping("/execute")
    public Result<DataTransferResultVO> execute(@RequestBody DataTransferDTO dto) {
        log.info("[data-transfer] execute sourceDs={} tableCount={}", dto.getSourceDataSourceId(), dto.getTables() != null ? dto.getTables().size() : 0);
        String taskId = dataTransferService.executeTransferAsync(dto);
        DataTransferResultVO result = new DataTransferResultVO();
        result.setTaskId(taskId);
        result.setTotalTables(dto.getTables() != null ? dto.getTables().size() : 0);
        log.info("[data-transfer] execute success taskId={}", taskId);
        return Result.success(result);
    }

    @GetMapping("/progress/{taskId}")
    public Result<DataTransferProgressVO> getProgress(@PathVariable String taskId) {
        log.info("[data-transfer] getProgress taskId={}", taskId);
        DataTransferProgressVO result = dataTransferService.getProgress(taskId);
        log.info("[data-transfer] getProgress success status={}", result != null ? result.getStatus() : null);
        return Result.success(result);
    }
}
