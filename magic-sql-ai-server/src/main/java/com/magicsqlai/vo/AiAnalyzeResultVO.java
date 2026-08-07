package com.magicsqlai.vo;

import lombok.Data;

@Data
public class AiAnalyzeResultVO {

    private String overview;

    private String findings;

    private String anomalies;

    private String visualizationSuggestions;

    private String rawResponse;
}
