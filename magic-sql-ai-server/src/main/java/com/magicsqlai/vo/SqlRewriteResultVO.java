package com.magicsqlai.vo;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

/**
 * SQL 兼容性改写响应
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SqlRewriteResultVO {
    /** 改写后的 SQL */
    private String rewrittenSql;
    /** 改写说明 */
    private String explanation;
    /** 检测到的兼容性问题 */
    private List<CompatibilityIssue> issues;
    /** 是否需要人工审查 */
    private Boolean requiresManualReview;

    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class CompatibilityIssue {
        /** 问题描述 */
        private String description;
        /** 原始语法 */
        private String originalSyntax;
        /** 改写后语法 */
        private String rewrittenSyntax;
        /** 置信度: HIGH / MEDIUM / LOW */
        private String confidence;
    }
}
