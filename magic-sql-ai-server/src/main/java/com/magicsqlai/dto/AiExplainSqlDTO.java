package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class AiExplainSqlDTO {

    @NotBlank(message = "SQL不能为空")
    private String sql;

    /**
     * 模型提供商（可选）。
     */
    private String modelProvider;

    /**
     * 表结构上下文（可选）。前端用 Druid AST 精准抽出 SQL 引用的物理表 schema，喂给 AI 提升解释准确度。
     */
    private String schemaContext;
}
