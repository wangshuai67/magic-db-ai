package com.magicsqlai.dto;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.util.List;

/**
 * 迁移一致性校验请求 — 批量校验多张表
 */
@Data
public class MigrationValidationDTO {
    /** 源数据源ID */
    @NotNull(message = "sourceConnectionId 不能为空")
    private Long sourceConnectionId;
    /** 源数据库名 */
    private String sourceDatabase;
    /** 源Schema */
    private String sourceSchema;

    /** 目标数据源ID */
    @NotNull(message = "targetConnectionId 不能为空")
    private Long targetConnectionId;
    /** 目标数据库名 */
    private String targetDatabase;
    /** 目标Schema */
    private String targetSchema;

    /** 要校验的表列表 */
    @NotEmpty(message = "tables 不能为空")
    private List<String> tables;

    /** 主键列（用于排序和比对，为空则自动检测） */
    private List<String> primaryKeyColumns;

    /** 是否忽略列顺序差异 */
    private Boolean ignoreColumnOrder;

    /** 抽样比例（0.1 = 10%，1.0 = 100%），大表可用抽样加速 */
    private Double samplingRate;
}
