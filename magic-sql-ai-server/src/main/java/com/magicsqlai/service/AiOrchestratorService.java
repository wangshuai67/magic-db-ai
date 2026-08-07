package com.magicsqlai.service;

import com.magicsqlai.dto.AiAnalyzeResultDTO;
import com.magicsqlai.dto.AiContextSnapshot;
import com.magicsqlai.dto.AiDesignTableDTO;
import com.magicsqlai.dto.AiExplainPlanDTO;
import com.magicsqlai.dto.AiFixSqlDTO;
import com.magicsqlai.dto.AiGenerateIndexDTO;
import com.magicsqlai.dto.AiGenerateNextQueryDTO;
import com.magicsqlai.dto.AiInferGeneratorRulesDTO;
import com.magicsqlai.dto.AiInlineCompleteDTO;
import com.magicsqlai.dto.AiOptimizeSqlDTO;
import com.magicsqlai.dto.AiRewriteSqlDTO;
import com.magicsqlai.dto.AiRiskCheckSqlDTO;
import com.magicsqlai.dto.AiSqlGenerateDTO;
import com.magicsqlai.vo.AiAnalyzeResultVO;
import com.magicsqlai.vo.AiDesignTableResultVO;
import com.magicsqlai.vo.AiExplainPlanResultVO;
import com.magicsqlai.vo.AiFixResultVO;
import com.magicsqlai.vo.AiGenerateIndexResultVO;
import com.magicsqlai.vo.AiGenerateNextQueryResultVO;
import com.magicsqlai.vo.AiInferGeneratorRulesResultVO;
import com.magicsqlai.vo.AiInlineCompleteResultVO;
import com.magicsqlai.vo.AiOptimizeResultVO;
import com.magicsqlai.vo.AiRewriteResultVO;
import com.magicsqlai.vo.AiRiskCheckSqlResultVO;
import com.magicsqlai.vo.AiSqlResultVO;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

public interface AiOrchestratorService {

    AiSqlResultVO generateSql(AiSqlGenerateDTO dto);

    String explainSql(String sql, String provider);

    /** 解释 SQL（含表结构上下文重载）。schemaContext 由前端精准抽表得到，喂给 LLM 提升准确度。 */
    String explainSql(String sql, String provider, String schemaContext);

    AiFixResultVO fixSql(AiFixSqlDTO dto);

    AiAnalyzeResultVO analyzeResult(AiAnalyzeResultDTO dto);

    AiOptimizeResultVO optimizeSql(AiOptimizeSqlDTO dto);

    AiDesignTableResultVO designTable(AiDesignTableDTO dto);

    AiInferGeneratorRulesResultVO inferGeneratorRules(AiInferGeneratorRulesDTO dto);

    /**
     * 改写 SQL。
     */
    AiRewriteResultVO rewriteSql(AiRewriteSqlDTO dto);

    /**
     * Monaco 编辑器内联补全。
     *
     * <p>实现要点：
     * <ul>
     *   <li>使用专用的极简 system prompt，避免生成解释/代码块/分号</li>
     *   <li>prompt 层硬截断 prefix/suffix/schemaContext，控制 input 体积</li>
     *   <li>调用方应自带 AbortController + 超时控制，前端 useAiInlineCompletion 已实现</li>
     * </ul>
     *
     * @return 完成文本（可能为空字符串，表示当前位置无建议）
     */
    AiInlineCompleteResultVO inlineComplete(AiInlineCompleteDTO dto);

    /** 022 生成下一步 SQL（基于已执行 SQL + 结果集统计 + 用户意图）。 */
    AiGenerateNextQueryResultVO generateNextQuery(AiGenerateNextQueryDTO dto);

    /** 040 SQL 风险解释（结构化输出 riskLevel/reasons/preview/recommendations）。 */
    AiRiskCheckSqlResultVO riskCheckSql(AiRiskCheckSqlDTO dto);

    /** 041 执行计划 AI 解读（结构化输出 bottlenecks/joinCost/indexSuggestions/rewriteSuggestions）。 */
    AiExplainPlanResultVO explainPlan(AiExplainPlanDTO dto);

    /** 042 索引建议（结构化输出 ddl/applicableSql/expectedBenefit/writeCost 列表）。 */
    AiGenerateIndexResultVO generateIndex(AiGenerateIndexDTO dto);

    /**
     * 流式生成 SQL。先逐 token 输出原始响应，流结束后发送包含 sql + safetyCheck 的 complete 事件。
     */
    SseEmitter generateSqlStream(AiSqlGenerateDTO dto);

    /**
     * 流式解释 SQL。逐 token 输出解释文本。
     */
    SseEmitter explainSqlStream(String sql, String provider);

    /** 流式解释 SQL（含表结构上下文重载）。 */
    SseEmitter explainSqlStream(String sql, String provider, String schemaContext);

    /**
     * 流式设计表。先逐 token 输出原始响应（DDL），流结束后发送包含
     * ddl + tables（多表结构化列）的 complete 事件。
     */
    SseEmitter designTableStream(AiDesignTableDTO dto);

    /**
     * 基于统一的 AI 上下文快照执行任务。
     *
     * <p>根据快照中的任务类型和可用字段，自动路由到对应的 AI 任务：
     * <ul>
     *   <li>有 description + dataSourceId → generateSql</li>
     *   <li>有 selectedSql，无 errorMessage → explainSql</li>
     *   <li>有 selectedSql + errorMessage → fixSql</li>
     *   <li>有 selectedSql + explainPlan → optimizeSql</li>
     *   <li>有 executedSql + columns → analyzeResult</li>
     *   <li>有 description，无 dataSourceId → designTable</li>
     *   <li>有 tableName + tableColumns → inferGeneratorRules</li>
     * </ul>
     *
     * @param snapshot AI 上下文快照
     * @return 任务执行结果（类型根据任务不同）
     */
    Object executeWithSnapshot(AiContextSnapshot snapshot);
}
