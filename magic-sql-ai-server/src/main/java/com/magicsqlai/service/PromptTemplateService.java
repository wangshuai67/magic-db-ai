package com.magicsqlai.service;

import com.magicsqlai.dto.AiSqlGenerateDTO;

/**
 * Prompt 模板服务。
 * 用于集中管理提示词版本和拼装逻辑。
 */
public interface PromptTemplateService {

    String buildGenerateSqlPrompt(AiSqlGenerateDTO dto);

    String buildExplainSqlPrompt(String sql);

    /**
     * 解释 SQL prompt（含表结构上下文重载）。schemaContext 非空时把相关表结构喂给 LLM，提升解释准确度。
     */
    String buildExplainSqlPrompt(String sql, String schemaContext);

    String getGenerateSqlSystemPrompt();

    String getExplainSqlSystemPrompt();

    /* ========= Fix SQL ========= */

    String buildFixSqlPrompt(String sql, String errorMessage, String dbType, String schemaContext);

    String getFixSqlSystemPrompt();

    /* ========= Analyze Result ========= */

    String buildAnalyzeResultPrompt(String sql, String dbType, int rowCount, String columnsJson);

    /**
     * 结果集分析 prompt 的"问数"重载：当 question 非空时，引导 LLM 回答用户的具体问题，
     * 而非生成泛化的"概况/发现/异常/可视化建议"四段式。
     */
    String buildAnalyzeResultPrompt(String sql, String dbType, int rowCount, String columnsJson, String question);

    /**
     * 结果集分析 prompt（含样例数据）
     */
    String buildAnalyzeResultPrompt(String sql, String dbType, int rowCount, String columnsJson, String question, String sampleRowsJson);

    String getAnalyzeResultSystemPrompt();

    /* ========= Optimize SQL ========= */

    String buildOptimizeSqlPrompt(String sql, String dbType, String explainPlan, String schemaContext);

    String getOptimizeSqlSystemPrompt();

    /* ========= Design Table ========= */

    String buildDesignTablePrompt(String description, String dbType);

    String getDesignTableSystemPrompt();

    /* ========= Infer Generator Rules ========= */

    String buildInferGeneratorRulesPrompt(String tableName, String dbType, String columnsJson);

    String getInferGeneratorRulesSystemPrompt();

    /* ========= Rewrite SQL ========= */

    String buildRewriteSqlPrompt(String sql, String rewriteType, String customPrompt, String dbType, String schemaContext);

    String getRewriteSqlSystemPrompt();

    /* ========= Inline Completion (Monaco) ========= */

    /**
     * 构造内联补全 user prompt。
     * @param sqlPrefix 光标前 SQL（必填）
     * @param sqlSuffix 光标后 SQL（可空）
     * @param dbType    方言
     * @param schemaContext 表结构上下文（已由前端裁剪，此处再做一次硬截断兜底）
     */
    String buildInlineCompletePrompt(String sqlPrefix, String sqlSuffix, String dbType, String schemaContext);

    String getInlineCompleteSystemPrompt();

    /* ========= 022 生成下一步 SQL ========= */

    String buildGenerateNextQueryPrompt(String executedSql, String intent, String dbType, String columnsJson, Integer rowCount);

    String getGenerateNextQuerySystemPrompt();

    /* ========= 040 风险解释 ========= */

    String buildRiskCheckSqlPrompt(String sql, String dbType, String safetyRiskLevel);

    /**
     * 风险解释 prompt（含表结构上下文重载）。schemaContext 非空时把相关表结构喂给 LLM，提升影响范围判断准确度。
     */
    String buildRiskCheckSqlPrompt(String sql, String dbType, String safetyRiskLevel, String schemaContext);

    String getRiskCheckSqlSystemPrompt();

    /* ========= 041 执行计划 AI 解读 ========= */

    String buildExplainPlanPrompt(String sql, String explainPlan, String dbType, String schemaContext);

    String getExplainPlanSystemPrompt();

    /* ========= 042 索引建议生成 ========= */

    String buildGenerateIndexPrompt(String sql, String explainPlan, String dbType, String schemaContext);

    String getGenerateIndexSystemPrompt();

    /* ========= NoSQL 扩展 ========= */

    String buildGenerateMongoPrompt(AiSqlGenerateDTO dto);

    String buildGenerateRedisPrompt(AiSqlGenerateDTO dto);

    String getGenerateMongoSystemPrompt();

    String getGenerateRedisSystemPrompt();
}
