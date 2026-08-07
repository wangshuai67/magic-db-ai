package com.magicsqlai.service;

import com.magicsqlai.dto.MigrationValidationDTO;
import com.magicsqlai.vo.MigrationValidationResultVO;

/**
 * 迁移一致性校验服务 — 批量校验源和目标表是否一致
 */
public interface MigrationValidationService {
    /**
     * 批量校验多张表的一致性
     */
    MigrationValidationResultVO validate(MigrationValidationDTO dto);
}
