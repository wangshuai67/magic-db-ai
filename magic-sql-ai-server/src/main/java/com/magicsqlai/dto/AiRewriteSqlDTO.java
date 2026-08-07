package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/**
 * AI SQL 改写请求
 */
@Data
public class AiRewriteSqlDTO {

    @NotBlank(message = "SQL不能为空")
    private String sql;

    /**
     * 改写目标方向：
     * - JOIN_TO_SUBQUERY: JOIN 转子查询
     * - SUBQUERY_TO_JOIN: 子查询转 JOIN
     * - ADD_PAGINATION: 添加分页 (LIMIT/OFFSET)
     * - ADD_WHERE: 补充 WHERE 条件
     * - FORMAT: 格式化 SQL
     * - SIMPLIFY: 简化复杂 SQL
     * - CUSTOM: 自定义改写（使用 customPrompt）
     */
    @NotBlank(message = "改写方向不能为空")
    private String rewriteType;

    /**
     * 自定义改写提示（当 rewriteType 为 CUSTOM 时使用）
     */
    private String customPrompt;

    private String dbType;

    private String modelProvider;

    /** 表结构上下文（schema + 元数据），帮助 AI 精确改写 SQL */
    private String schemaContext;
}
