package com.magicsqlai.vo;

import lombok.Data;

/**
 * AI SQL 改写结果
 */
@Data
public class AiRewriteResultVO {

    /** 原始 SQL */
    private String originalSql;

    /** 改写后的 SQL */
    private String rewrittenSql;

    /** 改写说明 */
    private String explanation;

    /** 改写类型 */
    private String rewriteType;

    /** 原始 AI 响应 */
    private String rawResponse;

    /** Token 用量信息 */
    private TokenUsageVO tokenUsage;
}
