package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/**
 * AI 执行计划解读请求。
 */
@Data
public class AiExplainPlanDTO {

    @NotBlank(message = "SQL不能为空")
    private String sql;

    /** EXPLAIN 结果（JSON 或文本，由数据库决定）。 */
    private String explainPlan;

    /** 数据库类型（影响 prompt 中对 plan 字段含义的指引）。 */
    private String dbType;

    /** 表结构上下文（可选）。 */
    private String schemaContext;

    /** 模型提供商（可选）。 */
    private String modelProvider;
}
