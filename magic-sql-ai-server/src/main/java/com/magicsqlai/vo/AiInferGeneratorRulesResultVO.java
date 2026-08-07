package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class AiInferGeneratorRulesResultVO {

    private List<ColumnRule> rules;

    private String rawResponse;

    @Data
    public static class ColumnRule {
        private String columnName;
        private String ruleType;
        private String params;
        private String reason;
    }
}
