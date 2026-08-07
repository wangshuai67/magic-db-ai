package com.magicsqlai.vo;

import lombok.Data;

/**
 * AI SQL生成结果
 */
@Data
public class AiSqlResultVO {

    /**
     * 生成的SQL
     */
    private String sql;

    /**
     * SQL解释说明
     */
    private String explanation;

    /**
     * 原始响应
     */
    private String rawResponse;

    /**
     * SQL 安全检查结果
     */
    private SqlSafetyCheckVO safetyCheck;

    /**
     * Token 用量信息
     */
    private TokenUsageVO tokenUsage;
}
