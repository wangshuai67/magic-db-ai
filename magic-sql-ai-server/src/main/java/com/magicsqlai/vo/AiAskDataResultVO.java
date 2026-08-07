package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

/**
 * AI 问数结构化结果。
 */
@Data
public class AiAskDataResultVO {

    private String answer;

    private String rawResponse;

    private List<String> usedTables;

    private List<String> usedColumns;

    private Integer rowCount;

    private Integer sampleRowCount;

    private String sampleRange;

    private Long elapsedMs;

    private String confidence;

    private List<String> followUps;

    private String chartSuggestion;
}
