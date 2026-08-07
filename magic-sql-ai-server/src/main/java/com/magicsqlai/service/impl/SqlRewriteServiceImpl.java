package com.magicsqlai.service.impl;

import com.magicsqlai.common.SqlRewriteRules;
import com.magicsqlai.dto.SqlRewriteDTO;
import com.magicsqlai.service.AiOrchestratorService;
import com.magicsqlai.service.SqlRewriteService;
import com.magicsqlai.vo.SqlRewriteResultVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * SQL 兼容性改写服务。
 * 先走确定性规则引擎（SqlRewriteRules），对规则未覆盖的部分可选调用 AI 辅助。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class SqlRewriteServiceImpl implements SqlRewriteService {

    private final AiOrchestratorService aiOrchestratorService;

    @Override
    public SqlRewriteResultVO rewrite(SqlRewriteDTO dto) {
        String sourceSql = dto.getSourceSql();
        if (sourceSql == null || sourceSql.isBlank()) {
            return SqlRewriteResultVO.builder()
                    .rewrittenSql("")
                    .explanation("输入 SQL 为空")
                    .issues(java.util.List.of())
                    .requiresManualReview(false)
                    .build();
        }

        String sourceDbType = dto.getSourceDbType();
        String targetDbType = dto.getTargetDbType();
        String objectType = dto.getObjectType() != null ? dto.getObjectType().toUpperCase() : "QUERY";

        log.info("SQL 改写请求: {} -> {}, objectType={}, useAi={}, sqlLength={}",
                sourceDbType, targetDbType, objectType, dto.getUseAi(), sourceSql.length());

        // 1. 规则引擎改写
        SqlRewriteRules.RewriteResult rulesResult = SqlRewriteRules.applyRules(
                sourceSql, sourceDbType, targetDbType);

        String rewrittenSql = rulesResult.sql();
        var issues = rulesResult.issues();
        boolean requiresReview = rulesResult.requiresManualReview();
        int ruleCount = rulesResult.rewrittenRuleCount();

        log.info("规则引擎改写完成: 命中 {} 条规则, 机械改写 {} 处, requiresReview={}",
                issues.size(), ruleCount, requiresReview);

        StringBuilder explanation = new StringBuilder();
        explanation.append(String.format("规则引擎检测到 %d 个兼容性问题，已机械改写 %d 处。\n",
                issues.size(), ruleCount));

        // 2. 可选 AI 辅助（仅当 useAi=true 且存在需人工审查的项或 PL/SQL 类型对象时）
        boolean shouldCallAi = Boolean.TRUE.equals(dto.getUseAi())
                && (requiresReview || isProcedural(objectType));

        if (shouldCallAi) {
            log.info("规则未覆盖全部场景，调用 AI 辅助改写（objectType={}）", objectType);
            try {
                String aiResult = callAiRewrite(rewrittenSql, sourceDbType, targetDbType,
                        objectType, dto.getModelProvider(), issues);
                if (aiResult != null && !aiResult.isBlank() && !aiResult.equals(rewrittenSql)) {
                    rewrittenSql = aiResult;
                    explanation.append("\nAI 已对规则引擎改写后的 SQL 作进一步处理（过程体/复杂语法）。");
                } else {
                    explanation.append("\nAI 未返回有效改写结果，保留规则引擎输出。");
                }
            } catch (Exception e) {
                log.warn("AI 改写失败: {}", e.getMessage());
                explanation.append(String.format("\nAI 改写失败: %s，保留规则引擎输出。", e.getMessage()));
            }
        } else if (isProcedural(objectType) && !Boolean.TRUE.equals(dto.getUseAi())) {
            explanation.append("\n检测到过程/函数/触发器类型对象，建议启用 AI 改写以处理过程体语法。");
            requiresReview = true;
        }

        return SqlRewriteResultVO.builder()
                .rewrittenSql(rewrittenSql)
                .explanation(explanation.toString().trim())
                .issues(issues)
                .requiresManualReview(requiresReview)
                .build();
    }

    /**
     * 判断对象类型是否为过程体类型（需 AI 处理）
     */
    private boolean isProcedural(String objectType) {
        return objectType.equals("PROCEDURE")
                || objectType.equals("FUNCTION")
                || objectType.equals("TRIGGER")
                || objectType.equals("PACKAGE");
    }

    /**
     * 调用 AI 改写。
     * 使用 AiOrchestratorService.rewriteSql，传入规则引擎已检测到的问题作为上下文。
     */
    private String callAiRewrite(String sqlAfterRules, String sourceDbType, String targetDbType,
                                 String objectType, String modelProvider,
                                 java.util.List<SqlRewriteResultVO.CompatibilityIssue> detectedIssues) {
        // 构造自定义 prompt，告知 AI：规则引擎已机械改写部分问题，现需处理剩余部分
        StringBuilder prompt = new StringBuilder();
        prompt.append(String.format("以下是一段 %s 对象（%s），需从 %s 语法迁移至 %s 语法。\n",
                objectType, objectType, sourceDbType, targetDbType));
        prompt.append("规则引擎已作初步机械改写，并检测到以下兼容性问题：\n");
        for (var issue : detectedIssues) {
            prompt.append(String.format("- %s (置信度: %s)\n", issue.getDescription(), issue.getConfidence()));
        }
        prompt.append("\n请对下面的 SQL 作进一步改写，确保在目标数据库上可执行。");
        prompt.append("若无需进一步改动，返回原 SQL 即可。\n\n");
        prompt.append("```sql\n").append(sqlAfterRules).append("\n```");

        // 使用同步调用，禁止流式（前端需立即拿到完整结果）
        com.magicsqlai.dto.AiRewriteSqlDTO aiDto = new com.magicsqlai.dto.AiRewriteSqlDTO();
        aiDto.setSql(sqlAfterRules);
        aiDto.setDbType(targetDbType);  // AiRewriteSqlDTO 只有 dbType，没有 sourceDatabase/targetDatabase
        aiDto.setRewriteType("CUSTOM");
        aiDto.setCustomPrompt(prompt.toString());
        aiDto.setModelProvider(modelProvider);

        com.magicsqlai.vo.AiRewriteResultVO result = aiOrchestratorService.rewriteSql(aiDto);
        return extractSqlFromMarkdown(result.getRewrittenSql());
    }

    /**
     * 从 AI 返回的 markdown 格式文本中提取 SQL 代码块
     */
    private String extractSqlFromMarkdown(String aiResponse) {
        if (aiResponse == null || aiResponse.isBlank()) return aiResponse;
        // 尝试提取 ```sql ... ``` 或 ``` ... ``` 代码块
        String[] lines = aiResponse.split("\n");
        StringBuilder extracted = new StringBuilder();
        boolean inCodeBlock = false;
        for (String line : lines) {
            if (line.trim().startsWith("```")) {
                inCodeBlock = !inCodeBlock;
                continue;
            }
            if (inCodeBlock) {
                extracted.append(line).append("\n");
            }
        }
        String result = extracted.toString().trim();
        return result.isEmpty() ? aiResponse : result;
    }
}
