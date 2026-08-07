package com.magicsqlai.vo;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/**
 * 迁移兼容性评估报告
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class MigrationAssessmentReportVO {
    /** 总体风险: LOW / MEDIUM / HIGH / CRITICAL */
    private String overallRisk;
    /** 预估工作量 (人天) */
    private String estimatedEffort;
    /** 扫描对象总数 */
    private Integer totalObjects;
    /** 类型兼容性问题 */
    private List<TypeIssue> typeIssues;
    /** 对象兼容性问题 */
    private List<ObjectIssue> objectIssues;
    /** 建议措施 */
    private List<Recommendation> recommendations;
    /** 评估上下文（导出报告的表头来源，前端不必自行拼装） */
    private Meta meta;
    /**
     * 扫描是否不完整。true 表示至少一次扫描被异常降级为空结果，
     * 此时空的问题列表不代表"没有兼容性问题"。
     */
    private Boolean partial;
    /** 降级原因，逐条可读；partial=false 时为空列表 */
    private List<String> scanWarnings;

    /**
     * 评估上下文元数据。报告导出后需要能独立回溯"谁、评什么、什么时候评的"，
     * 所以由后端一次性写入，而不是由前端表单在导出时补齐。
     */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Meta {
        /** 源数据源名称 */
        private String sourceName;
        /** 源数据库类型 */
        private String sourceDbType;
        /** 源库名/Schema，可能为空（Oracle 等按用户组织的库） */
        private String sourceDatabase;
        /** 源库版本，探测失败为 null */
        private String sourceVersion;
        /** 目标数据库类型 */
        private String targetDbType;
        /** 目标库版本，用户未选择为 null */
        private String targetVersion;
        /** 评估完成时间，ISO-8601 */
        private String assessedAt;
        /** 扫描到的表数量 */
        private Integer tableCount;
        /** 扫描到的列数量 */
        private Integer columnCount;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class TypeIssue {
        /** 源类型 */
        private String sourceType;
        /** 目标类型 */
        private String targetType;
        /** 风险等级 */
        private String risk;
        /** 警告说明 */
        private String warning;
        /** 影响列数 */
        private Integer affectedCount;
        /** 影响到的表数量 */
        private Integer affectedTableCount;
        /**
         * 受影响列明细，格式 table.column。
         * 仅保留前 {@code AFFECTED_COLUMN_SAMPLE_LIMIT} 条，用于让用户能真正定位到列；
         * 是否被截断看 {@link #truncated}。
         */
        private List<String> affectedColumns;
        /** affectedColumns 是否因超出上限而截断 */
        private Boolean truncated;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ObjectIssue {
        /** 对象类型: PROCEDURE / FUNCTION / TRIGGER / VIEW / SEQUENCE / VERSION_FEATURE */
        private String objectType;
        /** 对象名称 */
        private String objectName;
        /** 风险等级 */
        private String risk;
        /** 原因 */
        private String reason;
        /** 建议 */
        private String recommendation;
        /**
         * 归类: OBJECT 表示源库里真实存在的数据库对象；
         * VERSION_FEATURE 表示目标库版本能力差异，不对应某个具体对象。
         * 两者放在同一列表里会让"对象兼容性"计数失真，所以显式区分。
         */
        private String category;
    }

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Recommendation {
        /** 优先级: P0 / P1 / P2 */
        private String priority;
        /** 标题 */
        private String title;
        /** 详细说明 */
        private String detail;
        /** 关联的对象名或类型名，便于用户直接定位；无关联时为空列表 */
        private List<String> relatedItems;
        /** 建议指向的报告分区: types / objects / none */
        private String targetSection;
    }

    /** 单个类型问题最多保留的受影响列样本数 */
    public static final int AFFECTED_COLUMN_SAMPLE_LIMIT = 50;
}
