package com.magicsqlai.vo;

import lombok.Data;

/**
 * AI Token 用量信息
 */
@Data
public class TokenUsageVO {

    /** 提示 token 数 */
    private Integer promptTokens;

    /** 生成 token 数 */
    private Integer completionTokens;

    /** 总 token 数 */
    private Integer totalTokens;
}
