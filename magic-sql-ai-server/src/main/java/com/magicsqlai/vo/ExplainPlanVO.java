package com.magicsqlai.vo;

import lombok.Data;
import java.util.List;
import java.util.Map;

@Data
public class ExplainPlanVO {
    private List<PlanNode> nodes;
    private String rawText;

    @Data
    public static class PlanNode {
        private String id;
        private String operation;
        private String table;
        private String type;
        private Long rows;
        private Double cost;
        private Double percent;
        private String extra;
        private boolean warn;
        private int depth;
        private List<PlanNode> children;
        private Map<String, String> attributes;
    }
}