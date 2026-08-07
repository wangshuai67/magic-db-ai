package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

/**
 * AI 风险解释响应（结构化）。
 *
 * <p>注意：AI 仅做"解释"，最终是否放行仍由 SqlSafetyGuardService 与用户确认决定。
 */
@Data
public class AiRiskCheckSqlResultVO {

    /** 风险级别：LOW / MEDIUM / HIGH / CRITICAL。 */
    private String riskLevel;

    /** 风险原因（逐条短句）。 */
    private List<String> reasons;

    /** 影响范围预览（如"将更新 user 表全部行"）。 */
    private String preview;

    /** 操作建议（逐条）。 */
    private List<String> recommendations;

    /** 原始 LLM 响应，便于调试。 */
    private String rawResponse;
}
