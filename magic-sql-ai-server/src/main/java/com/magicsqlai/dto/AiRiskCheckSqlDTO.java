package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

/**
 * AI 风险解释请求（SQL 执行前对高危 SQL 做结构化解读）。
 */
@Data
public class AiRiskCheckSqlDTO {

    @NotBlank(message = "SQL不能为空")
    private String sql;

    /** 数据库类型（可选）。 */
    private String dbType;

    /** 模型提供商（可选）。 */
    private String modelProvider;

    /** 由 SqlSafetyGuardService 给出的静态风险级别（可选，作为 LLM 的 hint）。 */
    private String safetyRiskLevel;

    /** 表结构上下文（可选）。前端用 Druid AST 精准抽出 SQL 引用的物理表 schema，喂给 AI 提升风险判断准确度。 */
    private String schemaContext;
}
