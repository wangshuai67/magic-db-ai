package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

/**
 * AI 执行计划解读响应（结构化）。
 */
@Data
public class AiExplainPlanResultVO {

    /** 性能瓶颈（如"全表扫描 user 表 1.2M 行"）。 */
    private List<String> bottlenecks;

    /** JOIN 成本说明。 */
    private String joinCost;

    /** 索引建议（自然语言，DDL 由 generateIndex 接口产出）。 */
    private List<String> indexSuggestions;

    /** SQL 改写建议。 */
    private List<String> rewriteSuggestions;

    /** 原始 LLM 响应。 */
    private String rawResponse;
}
