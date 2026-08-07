package com.magicsqlai.controller;

import com.magicsqlai.common.Result;
import com.magicsqlai.vo.MigrationAssessmentReportVO;
import com.magicsqlai.dto.MigrationAssessmentDTO;
import com.magicsqlai.service.MigrationAssessmentService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 迁移兼容性评估 API
 */
@Slf4j
@RestController
@RequestMapping("/api/migration")
@RequiredArgsConstructor
public class MigrationAssessmentController {

    private final MigrationAssessmentService migrationAssessmentService;

    /**
     * 评估源数据库迁移到目标数据库的兼容性
     */
    @PostMapping("/assess")
    public Result<MigrationAssessmentReportVO> assess(@Valid @RequestBody MigrationAssessmentDTO request) {
        log.info("收到迁移评估请求: sourceConnectionId={}, sourceDatabase={}, targetDbType={}",
                request.getSourceConnectionId(), request.getSourceDatabase(), request.getTargetDbType());

        MigrationAssessmentReportVO report = migrationAssessmentService.assess(request);

        log.info("评估完成: overallRisk={}, estimatedEffort={}, totalObjects={}",
                report.getOverallRisk(), report.getEstimatedEffort(), report.getTotalObjects());

        return Result.success(report);
    }
}
