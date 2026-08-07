package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/**
 * AI 索引建议请求（生成 DDL + 收益/写入成本说明）。
 */
@Data
public class AiGenerateIndexDTO {

    @NotBlank(message = "SQL不能为空")
    private String sql;

    /** EXPLAIN 结果（可选，用于辅助判断当前缺失的索引）。 */
    private String explainPlan;

    /** 数据库类型。 */
    private String dbType;

    /** 表结构上下文（CREATE TABLE 或 schema-hint 文本，可选）。 */
    private String schemaContext;

    /** 模型提供商（可选）。 */
    private String modelProvider;
}
