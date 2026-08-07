package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class AiOptimizeSqlDTO {

    @NotBlank(message = "SQL不能为空")
    private String sql;

    private String dbType;

    private String explainPlan;

    private String modelProvider;

    /** 表结构上下文（schema + 元数据），帮助 AI 精确优化 SQL */
    private String schemaContext;
}
