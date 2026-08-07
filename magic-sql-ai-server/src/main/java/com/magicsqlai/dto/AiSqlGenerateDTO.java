package com.magicsqlai.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import lombok.Data;

/**
 * AI SQL生成请求
 */
@Data
public class AiSqlGenerateDTO {

    @NotNull(message = "数据源ID不能为空")
    private Long dataSourceId;

    private String databaseName;

    @NotBlank(message = "自然语言描述不能为空")
    private String description;

    /**
     * 表结构上下文（可选，用于更精确的SQL生成）
     */
    private String schemaContext;

    /**
     * 数据库类型（可选），用于区分 SQL / MongoDB / Redis 等，决定 prompt 和提取策略。
     */
    private String dbType;

    /**
     * 模型提供商（可选），为空时使用默认提供商。
     */
    private String modelProvider;

    /**
     * Request-scoped sampling temperature. When null, provider configuration is used.
     */
    private Double temperature;
}
