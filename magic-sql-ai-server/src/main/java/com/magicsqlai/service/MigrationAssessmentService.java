package com.magicsqlai.service;

import com.magicsqlai.vo.MigrationAssessmentReportVO;
import com.magicsqlai.dto.MigrationAssessmentDTO;

/**
 * 迁移兼容性评估服务
 */
public interface MigrationAssessmentService {
    /**
     * 评估源数据库迁移到目标数据库的兼容性
     *
     * @param request 评估请求
     * @return 评估报告
     */
    MigrationAssessmentReportVO assess(MigrationAssessmentDTO request);
}
