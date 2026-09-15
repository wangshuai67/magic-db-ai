package com.magicsqlai.controller;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.Result;
import com.magicsqlai.dto.AiAnalyzeResultDTO;
import com.magicsqlai.dto.AiContextSnapshot;
import com.magicsqlai.dto.AiDesignTableDTO;
import com.magicsqlai.dto.AiExplainPlanDTO;
import com.magicsqlai.dto.AiExplainSqlDTO;
import com.magicsqlai.dto.AiFixSqlDTO;
import com.magicsqlai.dto.AiGenerateIndexDTO;
import com.magicsqlai.dto.AiGenerateNextQueryDTO;
import com.magicsqlai.dto.AiInferGeneratorRulesDTO;
import com.magicsqlai.dto.AiInlineCompleteDTO;
import com.magicsqlai.dto.AiOptimizeSqlDTO;
import com.magicsqlai.dto.AiRewriteSqlDTO;
import com.magicsqlai.dto.AiRiskCheckSqlDTO;
import com.magicsqlai.dto.AiSqlGenerateDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.LlmGatewayService;
import com.magicsqlai.service.AiOrchestratorService;
import com.magicsqlai.vo.AiAnalyzeResultVO;
import com.magicsqlai.vo.AiAskDataResultVO;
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
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.LinkedHashMap;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Slf4j
@RestController
@RequestMapping("/api/ai")
@RequiredArgsConstructor
public class AiController {

    private final AiOrchestratorService aiOrchestratorService;
    private final LlmGatewayService llmGatewayService;
    private final DataSourceService dataSourceService;

    @PostMapping("/generate-sql")
    public Result<AiSqlResultVO> generateSql(@Valid @RequestBody AiSqlGenerateDTO dto) {
        log.info("[ai] generateSql dataSourceId={}", dto.getDataSourceId());
        AiSqlResultVO result = aiOrchestratorService.generateSql(dto);
        log.info("[ai] generateSql success sqlLength={}", result.getSql() != null ? result.getSql().length() : 0);
        return Result.success(result);
    }

    @PostMapping("/explain-sql")
    public Result<String> explainSql(@Valid @RequestBody AiExplainSqlDTO request) {
        String sql = request.getSql();
        log.info("[ai] explainSql sqlLength={}", sql != null ? sql.length() : 0);
        String result = aiOrchestratorService.explainSql(sql, request.getModelProvider(), request.getSchemaContext());
        log.info("[ai] explainSql success resultLength={}", result != null ? result.length() : 0);
        return Result.success(result);
    }

    @PostMapping("/fix-sql")
    public Result<AiFixResultVO> fixSql(@Valid @RequestBody AiFixSqlDTO dto) {
        log.info("[ai] fixSql sqlLength={}", dto.getSql() != null ? dto.getSql().length() : 0);
        AiFixResultVO result = aiOrchestratorService.fixSql(dto);
        log.info("[ai] fixSql success fixed={}", result.getFixedSql() != null);
        return Result.success(result);
    }

    @PostMapping("/analyze-result")
    public Result<AiAnalyzeResultVO> analyzeResult(@Valid @RequestBody AiAnalyzeResultDTO dto) {
        log.info("[ai] analyzeResult sqlLength={}", dto.getSql() != null ? dto.getSql().length() : 0);
        AiAnalyzeResultVO result = aiOrchestratorService.analyzeResult(dto);
        log.info("[ai] analyzeResult success");
        return Result.success(result);
    }

    @PostMapping("/optimize-sql")
    public Result<AiOptimizeResultVO> optimizeSql(@Valid @RequestBody AiOptimizeSqlDTO dto) {
        log.info("[ai] optimizeSql sqlLength={}", dto.getSql() != null ? dto.getSql().length() : 0);
        AiOptimizeResultVO result = aiOrchestratorService.optimizeSql(dto);
        log.info("[ai] optimizeSql success hasOptimizedSql={}", result.getOptimizedSql() != null);
        return Result.success(result);
    }

    @PostMapping("/design-table")
    public Result<AiDesignTableResultVO> designTable(@Valid @RequestBody AiDesignTableDTO dto) {
        log.info("[ai] designTable descriptionLength={}", dto.getDescription() != null ? dto.getDescription().length() : 0);
        AiDesignTableResultVO result = aiOrchestratorService.designTable(dto);
        log.info("[ai] designTable success");
        return Result.success(result);
    }

    @PostMapping("/infer-generator-rules")
    public Result<AiInferGeneratorRulesResultVO> inferGeneratorRules(@Valid @RequestBody AiInferGeneratorRulesDTO dto) {
        log.info("[ai] inferGeneratorRules table={}", dto.getTableName());
        AiInferGeneratorRulesResultVO result = aiOrchestratorService.inferGeneratorRules(dto);
        log.info("[ai] inferGeneratorRules success rulesCount={}", result.getRules() != null ? result.getRules().size() : 0);
        return Result.success(result);
    }

    @PostMapping("/rewrite-sql")
    public Result<AiRewriteResultVO> rewriteSql(@Valid @RequestBody AiRewriteSqlDTO dto) {
        log.info("[ai] rewriteSql sqlLength={}", dto.getSql() != null ? dto.getSql().length() : 0);
        AiRewriteResultVO result = aiOrchestratorService.rewriteSql(dto);
        log.info("[ai] rewriteSql success");
        return Result.success(result);
    }

    /**
     * Monaco 编辑器内联补全。
     *
     * <p>响应中 completion 可能为空字符串，表示当前位置无补全建议；
     * 前端 Monaco provider 应将其转成 empty items，不影响用户输入。
     */
    @PostMapping("/inline-complete")
    public Result<AiInlineCompleteResultVO> inlineComplete(@RequestBody AiInlineCompleteDTO dto) {
        log.debug("[ai] inlineComplete");
        AiInlineCompleteResultVO result = aiOrchestratorService.inlineComplete(dto);
        log.debug("[ai] inlineComplete completionEmpty={}", result.getCompletion() == null || result.getCompletion().isEmpty());
        return Result.success(result);
    }

    /** 022 生成下一步 SQL（基于已执行 SQL + 结果集统计 + 用户意图）。 */
    @PostMapping("/generate-next-query")
    public Result<AiGenerateNextQueryResultVO> generateNextQuery(@Valid @RequestBody AiGenerateNextQueryDTO dto) {
        log.info("[ai] generateNextQuery intentLength={}", dto.getIntent() != null ? dto.getIntent().length() : 0);
        AiGenerateNextQueryResultVO result = aiOrchestratorService.generateNextQuery(dto);
        log.info("[ai] generateNextQuery success");
        return Result.success(result);
    }

    /** 040 SQL 风险解释（结构化）。AI 仅做解释，决策仍由 SqlSafetyGuardService 与用户确认决定。 */
    @PostMapping("/risk-check-sql")
    public Result<AiRiskCheckSqlResultVO> riskCheckSql(@Valid @RequestBody AiRiskCheckSqlDTO dto) {
        log.info("[ai] riskCheckSql sqlLength={}", dto.getSql() != null ? dto.getSql().length() : 0);
        AiRiskCheckSqlResultVO result = aiOrchestratorService.riskCheckSql(dto);
        log.info("[ai] riskCheckSql success riskLevel={}", result.getRiskLevel());
        return Result.success(result);
    }

    /** 041 执行计划 AI 解读（结构化）。 */
    @PostMapping("/explain-plan")
    public Result<AiExplainPlanResultVO> explainPlan(@Valid @RequestBody AiExplainPlanDTO dto) {
        log.info("[ai] explainPlan sqlLength={}", dto.getSql() != null ? dto.getSql().length() : 0);
        AiExplainPlanResultVO result = aiOrchestratorService.explainPlan(dto);
        log.info("[ai] explainPlan success");
        return Result.success(result);
    }

    /** 042 索引建议（结构化 DDL + 收益 + 写入成本）。 */
    @PostMapping("/generate-index")
    public Result<AiGenerateIndexResultVO> generateIndex(@Valid @RequestBody AiGenerateIndexDTO dto) {
        log.info("[ai] generateIndex sqlLength={}", dto.getSql() != null ? dto.getSql().length() : 0);
        AiGenerateIndexResultVO result = aiOrchestratorService.generateIndex(dto);
        log.info("[ai] generateIndex success suggestionsCount={}", result.getSuggestions() != null ? result.getSuggestions().size() : 0);
        return Result.success(result);
    }

    @GetMapping("/providers")
    public Result<Map<String, Object>> providers() {
        log.info("[ai] providers");
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("defaultProvider", llmGatewayService.defaultProvider());
        data.put("providers", llmGatewayService.listProviders());
        log.info("[ai] providers result providerCount={}", data.get("providers") != null ? ((String[]) data.get("providers")).length : 0);
        return Result.success(data);
    }

    @PostMapping(value = "/generate-sql/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter generateSqlStream(@Valid @RequestBody AiSqlGenerateDTO dto) {
        log.info("[ai] generateSqlStream dataSourceId={}", dto.getDataSourceId());
        return aiOrchestratorService.generateSqlStream(dto);
    }

    @PostMapping(value = "/explain-sql/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter explainSqlStream(@Valid @RequestBody AiExplainSqlDTO request) {
        log.info("[ai] explainSqlStream sqlLength={}", request.getSql() != null ? request.getSql().length() : 0);
        return aiOrchestratorService.explainSqlStream(request.getSql(), request.getModelProvider(), request.getSchemaContext());
    }

    @PostMapping(value = "/design-table/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter designTableStream(@Valid @RequestBody AiDesignTableDTO dto) {
        log.info("[ai] designTableStream descriptionLength={}", dto.getDescription() != null ? dto.getDescription().length() : 0);
        return aiOrchestratorService.designTableStream(dto);
    }

    /**
     * 基于统一的 AI 上下文快照执行 AI 任务。
     *
     * <p>根据快照中的字段自动路由到对应的 AI 任务：
     * <ul>
     *   <li>description + dataSourceId → 生成 SQL</li>
     *   <li>selectedSql + errorMessage → 修复 SQL</li>
     *   <li>selectedSql + explainPlan → 优化 SQL</li>
     *   <li>executedSql + columns → 分析结果</li>
     *   <li>tableName + tableColumns → 推断生成规则</li>
     *   <li>description（无 dataSourceId）→ 设计表</li>
     *   <li>selectedSql（兜底）→ 解释 SQL</li>
     * </ul>
     */
    @PostMapping("/execute")
    public Result<?> executeWithSnapshot(@RequestBody AiContextSnapshot snapshot) {
        log.info("[ai] executeWithSnapshot descriptionLength={}", snapshot.getDescription() != null ? snapshot.getDescription().length() : 0);
        Object result = aiOrchestratorService.executeWithSnapshot(snapshot);
        log.info("[ai] executeWithSnapshot success");
        return Result.success(result);
    }

    /**
     * 专用 AI 问数接口。
     *
     * <p>SQL 执行仍由 SQL 模块完成；本接口只基于已执行 SQL、列信息和样例数据生成回答，
     * 并返回前端可展示的证据链元信息，避免前端继续直接消费通用 execute 路由。
     */
    @PostMapping("/ask-data")
    public Result<AiAskDataResultVO> askData(@RequestBody AiContextSnapshot snapshot) {
        log.info("[ai] askData questionLength={}", snapshot.getQuestion() != null ? snapshot.getQuestion().length() : 0);
        assertAskDataSqlSource(snapshot.getDataSourceId(), snapshot.getDbType());
        long startedAt = System.currentTimeMillis();
        Object result = aiOrchestratorService.executeWithSnapshot(snapshot);
        AiAnalyzeResultVO analyzed = result instanceof AiAnalyzeResultVO vo ? vo : null;

        AiAskDataResultVO vo = new AiAskDataResultVO();
        vo.setAnswer(buildAskDataAnswer(analyzed));
        vo.setRawResponse(analyzed != null ? analyzed.getRawResponse() : String.valueOf(result));
        vo.setUsedTables(extractTables(snapshot));
        vo.setUsedColumns(extractColumns(snapshot));
        vo.setRowCount(snapshot.getRowCount() != null ? snapshot.getRowCount() : 0);
        int sampleRows = snapshot.getSampleRows() != null ? snapshot.getSampleRows().size() : 0;
        vo.setSampleRowCount(sampleRows);
        vo.setSampleRange(sampleRows > 0 ? "前 " + sampleRows + " 行样例" : "仅结构信息");
        vo.setElapsedMs(System.currentTimeMillis() - startedAt);
        vo.setConfidence(sampleRows > 0 ? "基于当前查询结果和样例数据" : "仅基于字段结构，置信度有限");
        vo.setChartSuggestion(analyzed != null ? analyzed.getVisualizationSuggestions() : "");
        vo.setFollowUps(buildFollowUps(snapshot));
        log.info("[ai] askData success rowCount={} sampleRows={}", vo.getRowCount(), vo.getSampleRowCount());
        return Result.success(vo);
    }

    private void assertAskDataSqlSource(Long dataSourceId, String requestDbType) {
        String dbType = requestDbType;
        if (dataSourceId != null) {
            DataSource dataSource = dataSourceService.getById(dataSourceId);
            if (dataSource != null) {
                dbType = dataSource.getDbType();
            }
        }
        if (!isAskDataSqlType(dbType)) {
            throw new BusinessException(400, "AI 问数当前只支持 SQL 数据源，Redis/Kafka/MongoDB 请在对应工具中使用");
        }
    }

    private boolean isAskDataSqlType(String dbType) {
        String normalized = dbType == null ? "" : dbType.trim().toUpperCase(Locale.ROOT).replaceAll("[\\s_-]+", "");
        Set<String> sqlTypes = Set.of(
                "MYSQL", "MARIADB", "POSTGRESQL", "POSTGRES", "SQLITE", "H2", "ORACLE", "SQLSERVER", "MSSQL",
                "DB2", "CLICKHOUSE", "HIVE", "DORIS", "STARROCKS", "DUCKDB", "OCEANBASE", "OPENGAUSS",
                "GAUSSDB", "KINGBASE", "DM", "DAMENG", "GBASE", "TIDB", "REDSHIFT", "PRESTO", "TRINO",
                "BIGQUERY", "KYLIN", "TDENGINE", "INFORMIX", "COCKROACH",
                // MySQL 家族变体：清单严格身份匹配要求存储显示名（如 Percona Server for MySQL），
                // 规范化后与规范码（PERCONA）都放行
                "PERCONA", "PERCONASERVERFORMYSQL"
        );
        return sqlTypes.contains(normalized);
    }

    private String buildAskDataAnswer(AiAnalyzeResultVO analyzed) {
        if (analyzed == null) {
            return "";
        }
        List<String> parts = new ArrayList<>();
        if (hasText(analyzed.getOverview())) parts.add(analyzed.getOverview());
        if (hasText(analyzed.getFindings())) parts.add(analyzed.getFindings());
        if (hasText(analyzed.getAnomalies())) parts.add(analyzed.getAnomalies());
        if (parts.isEmpty() && hasText(analyzed.getRawResponse())) parts.add(analyzed.getRawResponse());
        return String.join("\n\n", parts);
    }

    private List<String> extractColumns(AiContextSnapshot snapshot) {
        if (snapshot.getColumns() == null) {
            return List.of();
        }
        return snapshot.getColumns().stream()
                .map(AiContextSnapshot.ColumnStats::getName)
                .filter(this::hasText)
                .distinct()
                .toList();
    }

    private List<String> extractTables(AiContextSnapshot snapshot) {
        List<String> tables = new ArrayList<>();
        if (hasText(snapshot.getTableName())) {
            tables.add(snapshot.getTableName());
        }
        String sql = snapshot.getExecutedSql();
        if (hasText(sql)) {
            Matcher matcher = Pattern.compile("(?i)\\b(?:from|join)\\s+([`\"\\[]?[\\w.]+[`\"\\]]?)").matcher(sql);
            while (matcher.find()) {
                String table = matcher.group(1).replaceAll("[`\"\\[\\]]", "");
                if (hasText(table) && !tables.contains(table)) {
                    tables.add(table);
                }
            }
        }
        return tables;
    }

    private List<String> buildFollowUps(AiContextSnapshot snapshot) {
        List<String> columns = extractColumns(snapshot);
        List<String> followUps = new ArrayList<>();
        columns.stream().filter(c -> c.matches("(?i).*(date|time|day|month|created|updated|日期|时间).*"))
                .findFirst().ifPresent(c -> followUps.add("只看最近 7 天，并按 " + c + " 汇总"));
        columns.stream().filter(c -> c.matches("(?i).*(city|region|province|area|地区|区域|城市).*"))
                .findFirst().ifPresent(c -> followUps.add("再按 " + c + " 拆分"));
        followUps.add("把异常记录展开");
        followUps.add("生成下一步筛选 SQL");
        return followUps.stream().distinct().limit(4).toList();
    }

    private boolean hasText(String value) {
        return value != null && !value.trim().isEmpty();
    }
}
