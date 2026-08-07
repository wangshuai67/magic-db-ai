package com.magicsqlai.vo;

import lombok.Builder;
import lombok.Data;

import java.util.List;

/**
 * 迁移一致性校验结果
 */
@Data
@Builder
public class MigrationValidationResultVO {
    /** 校验的表总数 */
    private Integer totalTables;
    /** 一致的表数 */
    private Integer consistentTables;
    /** 不一致的表数 */
    private Integer inconsistentTables;

    /** 每张表的校验结果 */
    private List<TableValidationResult> tableResults;

    @Data
    @Builder
    public static class TableValidationResult {
        private String tableName;
        /** 是否一致 */
        private Boolean consistent;
        /** 源表行数 */
        private Long sourceRowCount;
        /** 目标表行数 */
        private Long targetRowCount;
        /** 行数差异 */
        private Long rowCountDiff;
        /** 差异详情（仅当不一致时） */
        private String diffSummary;
        /** 样本不一致行数（如果使用了抽样） */
        private Long sampleInconsistentRows;
    }
}
