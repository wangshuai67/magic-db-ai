package com.magicsqlai.vo;

import lombok.Data;

@Data
public class AiOptimizeResultVO {

    private String originalSql;

    private String optimizedSql;

    private String indexSuggestions;

    private String explanation;

    private String rawResponse;

    private TokenUsageVO tokenUsage;
}
