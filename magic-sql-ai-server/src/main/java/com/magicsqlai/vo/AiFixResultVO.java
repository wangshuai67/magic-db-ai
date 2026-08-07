package com.magicsqlai.vo;

import lombok.Data;

/**
 * AI SQL 修复结果
 */
@Data
public class AiFixResultVO {

    /**
     * 原始 SQL
     */
    private String originalSql;

    /**
     * 修复后的 SQL
     */
    private String fixedSql;

    /**
     * 修复原因说明
     */
    private String reason;

    /**
     * 原始响应
     */
    private String rawResponse;

    /**
     * Token 用量信息
     */
    private TokenUsageVO tokenUsage;
}
