package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import lombok.Data;

@Data
public class AiFixSqlDTO {

    @NotBlank(message = "SQL不能为空")
    private String sql;

    @NotBlank(message = "错误信息不能为空")
    private String errorMessage;

    private String dbType;

    private String modelProvider;

    /** 表结构上下文（schema + 元数据），帮助 AI 精确修复 SQL */
    private String schemaContext;
}
