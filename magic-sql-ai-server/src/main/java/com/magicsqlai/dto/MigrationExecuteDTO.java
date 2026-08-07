package com.magicsqlai.dto;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

import java.util.List;

/**
 * 迁移执行请求 — 统一的迁移向导入口
 */
@Data
public class MigrationExecuteDTO {
    /** 源数据源ID */
    @NotNull(message = "sourceConnectionId 不能为空")
    private Long sourceConnectionId;
    /** 源数据库名 */
    private String sourceDatabase;
    /** 源Schema（PostgreSQL/Oracle等） */
    private String sourceSchema;

    /** 目标数据源ID */
    @NotNull(message = "targetConnectionId 不能为空")
    private Long targetConnectionId;
    /** 目标数据库名 */
    private String targetDatabase;
    /** 目标Schema */
    private String targetSchema;

    /** 目标数据库版本（影响 DDL 语法） */
    private String targetVersion;

    /** 迁移范围：要迁移的表名列表 */
    @NotEmpty(message = "tables 不能为空")
    private List<String> tables;

    /** 是否迁移结构（DDL） */
    private Boolean migrateStructure;
    /** 是否迁移数据 */
    private Boolean migrateData;
    /** 是否迁移索引 */
    private Boolean migrateIndexes;
    /** 是否迁移外键 */
    private Boolean migrateForeignKeys;

    /** 数据迁移批次大小（默认 1000） */
    private Integer batchSize;
    /** 断点续传：从中断的表继续（为空则从头开始） */
    private String resumeFromTable;
    /** 断点续传：从中断的行号继续（为空则从0开始） */
    private Long resumeFromOffset;

    /** 序列/自增处理策略：SKIP（跳过）/ AUTO（自动转换）/ MANUAL（手动指定） */
    private String sequenceStrategy;
    /** 手动序列映射：sourceColumn -> targetSequenceName */
    private java.util.Map<String, String> sequenceMappings;

    /** 冲突处理策略：FAIL（失败停止）/ SKIP（跳过冲突行）/ REPLACE（覆盖） */
    private String conflictStrategy;
}
