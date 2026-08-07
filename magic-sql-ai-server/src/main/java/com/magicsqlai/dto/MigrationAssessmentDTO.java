package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

/**
 * 迁移兼容性评估请求
 */
@Data
public class MigrationAssessmentDTO {
    /** 源数据源 ID */
    @NotNull(message = "sourceConnectionId 不能为空")
    private Long sourceConnectionId;
    /** 源数据库名 */
    private String sourceDatabase;
    /**
     * 目标数据库类型 (DbTypeEnum name)。
     * 必填：为空会一路走到 TypeMappingHelper.getFamily(null) 抛 NPE，只能靠这里拦成 400。
     */
    @NotBlank(message = "targetDbType 不能为空")
    private String targetDbType;
    /** 目标数据库版本，如 "4.2.1" / "V8R6" / "8" (DM8)。为空则按目标类型的默认主流版本判定 */
    private String targetVersion;
    /** 源数据库版本覆盖值；为空时自动探测 */
    private String sourceVersion;
}
