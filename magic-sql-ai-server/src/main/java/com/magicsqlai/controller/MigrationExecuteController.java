package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.dto.MigrationExecuteDTO;
import com.magicsqlai.dto.MigrationValidationDTO;
import com.magicsqlai.service.MigrationExecuteService;
import com.magicsqlai.service.MigrationValidationService;
import com.magicsqlai.vo.MigrationExecuteResultVO;
import com.magicsqlai.vo.MigrationValidationResultVO;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

/**
 * 迁移执行与校验 API
 */
@Slf4j
@RestController
@RequestMapping("/api/migration")
@RequiredArgsConstructor
public class MigrationExecuteController {

    private final MigrationExecuteService migrationExecuteService;
    private final MigrationValidationService migrationValidationService;

    /**
     * 执行迁移任务（同步执行，适合小数据量）。
     * 大数据量场景应走异步任务。
     */
    @PostMapping("/execute")
    public Result<MigrationExecuteResultVO> execute(@Valid @RequestBody MigrationExecuteDTO dto) {
        log.info("收到迁移执行请求: {} 表, 源={}, 目标={}",
                dto.getTables() != null ? dto.getTables().size() : 0,
                dto.getSourceConnectionId(), dto.getTargetConnectionId());

        // 参数校验
        if (dto.getSourceConnectionId() == null) {
            return Result.error("sourceConnectionId 不能为空");
        }
        if (dto.getTargetConnectionId() == null) {
            return Result.error("targetConnectionId 不能为空");
        }
        if (dto.getTables() == null || dto.getTables().isEmpty()) {
            return Result.error("tables 不能为空");
        }
        if (!Boolean.TRUE.equals(dto.getMigrateStructure()) && !Boolean.TRUE.equals(dto.getMigrateData())) {
            return Result.error("至少选择迁移结构或数据");
        }

        try {
            MigrationExecuteResultVO result = migrationExecuteService.execute(dto);
            return Result.success(result);
        } catch (IllegalArgumentException e) {
            log.warn("迁移执行请求无效: {}", e.getMessage());
            return Result.error(400, e.getMessage());
        } catch (Exception e) {
            log.error("迁移执行失败", e);
            return Result.error("迁移执行失败: " + e.getMessage());
        }
    }

    /**
     * 迁移一致性校验 — 批量校验多张表的行数和数据一致性
     */
    @PostMapping("/validate")
    public Result<MigrationValidationResultVO> validate(@Valid @RequestBody MigrationValidationDTO dto) {
        log.info("收到迁移校验请求: {} 张表", dto.getTables() != null ? dto.getTables().size() : 0);

        // 参数校验
        if (dto.getSourceConnectionId() == null) {
            return Result.error("sourceConnectionId 不能为空");
        }
        if (dto.getTargetConnectionId() == null) {
            return Result.error("targetConnectionId 不能为空");
        }
        if (dto.getTables() == null || dto.getTables().isEmpty()) {
            return Result.error("tables 不能为空");
        }

        try {
            MigrationValidationResultVO result = migrationValidationService.validate(dto);
            return Result.success(result);
        } catch (IllegalArgumentException e) {
            log.warn("迁移校验请求无效: {}", e.getMessage());
            return Result.error(400, e.getMessage());
        } catch (Exception e) {
            log.error("迁移校验失败", e);
            return Result.error("迁移校验失败: " + e.getMessage());
        }
    }
}
