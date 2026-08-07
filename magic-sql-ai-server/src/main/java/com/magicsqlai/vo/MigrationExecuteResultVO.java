package com.magicsqlai.vo;

import lombok.Builder;
import lombok.Data;

import java.util.List;

/**
 * 迁移执行进度报告
 */
@Data
@Builder
public class MigrationExecuteResultVO {
    /** 当前阶段：STRUCTURE / DATA / INDEX / FOREIGN_KEY / COMPLETED / FAILED */
    private String phase;

    /** 总表数 */
    private Integer totalTables;
    /** 已完成表数 */
    private Integer completedTables;
    /** 当前正在处理的表 */
    private String currentTable;

    /** 当前表总行数 */
    private Long currentTableTotalRows;
    /** 当前表已迁移行数 */
    private Long currentTableMigratedRows;

    /** 整体进度百分比（0-100） */
    private Integer overallProgress;

    /** 成功的表 */
    private List<String> successTables;
    /** 失败的表及原因 */
    private List<FailedTable> failedTables;

    /** 断点续传信息：可以从哪张表、哪个偏移量继续 */
    private String resumeTable;
    private Long resumeOffset;

    /** 详细日志 */
    private List<String> logs;

    @Data
    @Builder
    public static class FailedTable {
        private String tableName;
        private String reason;
        private String phase; // STRUCTURE / DATA / INDEX / FOREIGN_KEY
    }
}
