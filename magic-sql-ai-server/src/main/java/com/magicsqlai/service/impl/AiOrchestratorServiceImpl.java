package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.core.type.TypeReference;
import com.magicsqlai.dto.AiAnalyzeResultDTO;
import com.magicsqlai.dto.AiContextSnapshot;
import com.magicsqlai.dto.AiContextSnapshotBuilder;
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
import com.magicsqlai.service.AiChatHistoryService;
import com.magicsqlai.service.AiOrchestratorService;
import com.magicsqlai.service.AiMetricsService;
import com.magicsqlai.service.LlmGatewayService;
import com.magicsqlai.service.PromptTemplateService;
import com.magicsqlai.service.SqlSafetyGuardService;
import com.magicsqlai.utils.AiResponseParser;
import com.magicsqlai.utils.AiDdlValidator;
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
import com.magicsqlai.vo.SqlSafetyCheckVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Slf4j
@Service
@RequiredArgsConstructor
public class AiOrchestratorServiceImpl implements AiOrchestratorService {

    private final LlmGatewayService llmGatewayService;
    private final PromptTemplateService promptTemplateService;
    private final SqlSafetyGuardService sqlSafetyGuardService;
    private final ObjectMapper objectMapper;
    private final AiMetricsService aiMetricsService;
    private final AiChatHistoryService aiChatHistoryService;

    private <T> T recordMetric(String function, String provider, String dbType, java.util.function.Supplier<T> action) {
        long start = System.currentTimeMillis();
        try {
            T result = action.get();
            aiMetricsService.record(function, provider, dbType, System.currentTimeMillis() - start, true, null, null);
            return result;
        } catch (Exception e) {
            String errorType = e.getClass().getSimpleName();
            aiMetricsService.record(function, provider, dbType, System.currentTimeMillis() - start, false, errorType, e.getMessage());
            throw e;
        }
    }

    private void saveAiChatHistory(String scene, String question, String answer, Object contextSnapshot,
                                   String modelProvider, String status, String errorMsg, long durationMs) {
        try {
            com.magicsqlai.entity.AiChatHistory record = new com.magicsqlai.entity.AiChatHistory();
            record.setUserId(0L); // 当前未登录系统，默认0
            record.setSessionId(java.util.UUID.randomUUID().toString().replace("-", "").substring(0, 16));
            record.setScene(scene);
            record.setQuestion(question);
            record.setAnswer(answer);
            if (contextSnapshot != null) {
                try {
                    record.setContextSnapshot(objectMapper.writeValueAsString(contextSnapshot));
                } catch (Exception e) {
                    record.setContextSnapshot(null);
                }
            }
            record.setModelProvider(modelProvider);
            record.setStatus(status);
            record.setErrorMsg(errorMsg);
            record.setDurationMs((int) durationMs);
            aiChatHistoryService.save(record);
        } catch (Exception e) {
            log.warn("Save ai chat history failed: {}", e.getMessage());
        }
    }

    @Override
    public AiSqlResultVO generateSql(AiSqlGenerateDTO dto) {
        long start = System.currentTimeMillis();
        return recordMetric("generateSql", dto.getModelProvider(), dto.getDbType(), () -> {
        String dbType = dto.getDbType();
        boolean isMongo = isMongo(dbType);
        boolean isRedis = "REDIS".equalsIgnoreCase(dbType) || "Redis".equals(dbType);

        String userPrompt;
        String systemPrompt;
        if (isMongo) {
            userPrompt = promptTemplateService.buildGenerateMongoPrompt(dto);
            systemPrompt = promptTemplateService.getGenerateMongoSystemPrompt();
        } else if (isRedis) {
            userPrompt = promptTemplateService.buildGenerateRedisPrompt(dto);
            systemPrompt = promptTemplateService.getGenerateRedisSystemPrompt();
        } else {
            userPrompt = promptTemplateService.buildGenerateSqlPrompt(dto);
            systemPrompt = promptTemplateService.getGenerateSqlSystemPrompt();
        }

        // 生成 SQL 任务通常需要较长的输出（如多表建表语句），不限制 maxTokens（由模型自行决定）
        // 传 -1 表示不限制 max_tokens
        LlmGatewayService.ChatResult chatResult = llmGatewayService.chatWithUsage(
                systemPrompt, userPrompt, dto.getModelProvider(), -1, dto.getTemperature());

        AiSqlResultVO result = new AiSqlResultVO();
        result.setRawResponse(chatResult.content());
        result.setSql(extractCode(chatResult.content(), isMongo, isRedis));
        result.setTokenUsage(chatResult.usage());
        if (!isMongo && !isRedis) {
            result.setSafetyCheck(sqlSafetyGuardService.inspect(result.getSql(), dto.getDbType()));
        }

        // 保存 AI 对话历史
        long duration = System.currentTimeMillis() - start;
        String answer = result.getSql();
        if (answer == null || answer.isEmpty()) {
            answer = result.getRawResponse();
        }
        saveAiChatHistory("sql-generate", dto.getDescription(), answer, dto,
                dto.getModelProvider(), "SUCCESS", null, duration);

        return result;
        });
    }

    @Override
    public String explainSql(String sql, String provider) {
        return explainSql(sql, provider, null);
    }

    @Override
    public String explainSql(String sql, String provider, String schemaContext) {
        return recordMetric("explainSql", provider, null, () -> {
            String userPrompt = promptTemplateService.buildExplainSqlPrompt(sql, schemaContext);
            return llmGatewayService.chat(
                    promptTemplateService.getExplainSqlSystemPrompt(),
                    userPrompt,
                    provider
            );
        });
    }

    @Override
    public AiFixResultVO fixSql(AiFixSqlDTO dto) {
        return recordMetric("fixSql", dto.getModelProvider(), dto.getDbType(), () -> {
            String userPrompt = promptTemplateService.buildFixSqlPrompt(
                    dto.getSql(), dto.getErrorMessage(), dto.getDbType(), dto.getSchemaContext());
            LlmGatewayService.ChatResult chatResult = llmGatewayService.chatWithUsage(
                    promptTemplateService.getFixSqlSystemPrompt(),
                    userPrompt,
                    dto.getModelProvider()
            );

            AiFixResultVO result = new AiFixResultVO();
            result.setOriginalSql(dto.getSql());
            result.setRawResponse(chatResult.content());
            result.setTokenUsage(chatResult.usage());
            boolean isMongo = isMongo(dto.getDbType());
            boolean isRedis = isRedis(dto.getDbType());
            result.setFixedSql(extractCode(chatResult.content(), isMongo, isRedis));
            result.setReason(extractExplanation(chatResult.content()));
            return result;
        });
    }

    private String extractExplanation(String response) {
        return AiResponseParser.extractExplanation(response);
    }

    @Override
    public AiAnalyzeResultVO analyzeResult(AiAnalyzeResultDTO dto) {
        long start = System.currentTimeMillis();
        String scene = dto.getQuestion() != null ? "result-question" : "analyze-result";
        try {
            AiAnalyzeResultVO result = recordMetric("analyzeResult", dto.getModelProvider(), dto.getDbType(), () -> {
                String columnsJson;
                try {
                    columnsJson = objectMapper.writeValueAsString(dto.getColumns());
                } catch (Exception e) {
                    columnsJson = "[]";
                }
                String sampleRowsJson = null;
                if (dto.getSampleRows() != null && !dto.getSampleRows().isEmpty()) {
                    try {
                        List<Map<String, Object>> limitedRows = dto.getSampleRows().size() > 100
                            ? dto.getSampleRows().subList(0, 100)
                            : dto.getSampleRows();
                        sampleRowsJson = objectMapper.writeValueAsString(limitedRows);
                    } catch (Exception e) {
                        sampleRowsJson = null;
                    }
                }
                String userPrompt = promptTemplateService.buildAnalyzeResultPrompt(
                        dto.getSql(), dto.getDbType(), dto.getRowCount(), columnsJson, dto.getQuestion(), sampleRowsJson);
                String response = llmGatewayService.chat(
                        promptTemplateService.getAnalyzeResultSystemPrompt(),
                        userPrompt,
                        dto.getModelProvider()
                );

                AiAnalyzeResultVO r = new AiAnalyzeResultVO();
                r.setRawResponse(response);
                r.setOverview(extractSection(response, "数据概况", "overview"));
                r.setFindings(extractSection(response, "关键发现", "findings"));
                r.setAnomalies(extractSection(response, "异常值", "anomalies", "异常"));
                r.setVisualizationSuggestions(extractSection(response, "可视化建议", "visualization", "图表"));
                return r;
            });
            // 记录 AI 历史
            long duration = System.currentTimeMillis() - start;
            String answer = result.getRawResponse();
            if (answer == null || answer.isEmpty()) {
                java.util.List<String> parts = java.util.Arrays.asList(
                    result.getOverview(), result.getFindings(), result.getAnomalies(), result.getVisualizationSuggestions()
                );
                answer = parts.stream().filter(s -> s != null && !s.isEmpty()).reduce((a, b) -> a + "\n\n" + b).orElse("");
            }
            saveAiChatHistory(scene, dto.getQuestion(), answer, dto, dto.getModelProvider(), "SUCCESS", null, duration);
            return result;
        } catch (Exception e) {
            long duration = System.currentTimeMillis() - start;
            saveAiChatHistory(scene, dto.getQuestion(), null, dto, dto.getModelProvider(), "ERROR", e.getMessage(), duration);
            throw e;
        }
    }

    private String extractSection(String response, String... keywords) {
        String lower = response.toLowerCase();
        for (String kw : keywords) {
            int idx = lower.indexOf(kw.toLowerCase());
            if (idx >= 0) {
                // Find from this keyword to next ## or ** heading
                int start = idx;
                int end = response.length();
                int nextHeading = response.indexOf("##", start + kw.length());
                if (nextHeading < 0) nextHeading = response.indexOf("**", start + kw.length());
                if (nextHeading >= 0) end = nextHeading;
                String section = response.substring(start, end).trim();
                // Remove markdown heading markers
                section = section.replaceAll("^#+\\s*", "").replaceAll("^\\*\\*", "").replaceAll("\\*\\*$", "").trim();
                return section;
            }
        }
        return "";
    }

    @Override
    public AiOptimizeResultVO optimizeSql(AiOptimizeSqlDTO dto) {
        return recordMetric("optimizeSql", dto.getModelProvider(), dto.getDbType(), () -> {
            String userPrompt = promptTemplateService.buildOptimizeSqlPrompt(
                    dto.getSql(), dto.getDbType(), dto.getExplainPlan(), dto.getSchemaContext());
            LlmGatewayService.ChatResult chatResult = llmGatewayService.chatWithUsage(
                    promptTemplateService.getOptimizeSqlSystemPrompt(),
                    userPrompt,
                    dto.getModelProvider()
            );

            AiOptimizeResultVO result = new AiOptimizeResultVO();
            result.setOriginalSql(dto.getSql());
            result.setRawResponse(chatResult.content());
            result.setTokenUsage(chatResult.usage());
            boolean isMongo = isMongo(dto.getDbType());
            boolean isRedis = isRedis(dto.getDbType());
            result.setOptimizedSql(extractCode(chatResult.content(), isMongo, isRedis));
            if (!isRedis) {
                result.setIndexSuggestions(extractIndexSuggestions(chatResult.content()));
            }
            result.setExplanation(extractExplanation(chatResult.content()));
            return result;
        });
    }

    private String extractIndexSuggestions(String response) {
        // Find content between ```sql and ``` that contains CREATE INDEX
        Matcher m = Pattern.compile("```sql\\s*(.*?)\\s*```", Pattern.DOTALL | Pattern.CASE_INSENSITIVE).matcher(response);
        StringBuilder sb = new StringBuilder();
        while (m.find()) {
            String code = m.group(1);
            if (code.toUpperCase().contains("CREATE INDEX") || code.toUpperCase().contains("INDEX")) {
                if (sb.length() > 0) sb.append("\n");
                sb.append(code.trim());
            }
        }
        return sb.toString();
    }

    @Override
    public AiDesignTableResultVO designTable(AiDesignTableDTO dto) {
        return recordMetric("designTable", dto.getModelProvider(), dto.getDbType(), () -> {
            String userPrompt = promptTemplateService.buildDesignTablePrompt(
                    dto.getDescription(), dto.getDbType());
            LlmGatewayService.ChatResult chatResult = llmGatewayService.chatWithUsage(
                    promptTemplateService.getDesignTableSystemPrompt(),
                    userPrompt,
                    dto.getModelProvider()
            );

            AiDesignTableResultVO result = new AiDesignTableResultVO();
            result.setRawResponse(chatResult.content());
            result.setTokenUsage(chatResult.usage());
            String ddl = extractCode(chatResult.content(), false, false);
            validateDesignTableDdl(ddl);
            result.setDdl(ddl);
            result.setExplanation(extractExplanation(chatResult.content()));
            log.info("[designTable] rawResponse length={}, ddl length={}, explanation length={}",
                    chatResult.content().length(), ddl.length(), result.getExplanation().length());
            log.debug("[designTable] rawResponse=\n{}\n----\nddl=\n{}\n----\nexplanation=\n{}",
                    chatResult.content(), ddl, result.getExplanation());
            populateDesignTables(result, ddl);
            return result;
        });
    }

    /**
     * 解析 DDL 填充 result 的 tables / 首表 tableName / 首表 columns。
     * 同步与流式 complete 共用，保证两条路径结构一致。
     */
    private void populateDesignTables(AiDesignTableResultVO result, String ddl) {
        List<AiDesignTableResultVO.Table> tables = parseDdlTables(ddl);
        result.setTables(tables);
        if (!tables.isEmpty()) {
            result.setTableName(tables.get(0).getTableName());
            result.setColumns(tables.get(0).getColumns());
        } else {
            result.setColumns(java.util.Collections.emptyList());
        }
    }

    private static final Pattern DDL_CREATE_TABLE = Pattern.compile(
            "CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?[`\"\\[]?([\\w$.]+)[`\"\\]]?", Pattern.CASE_INSENSITIVE);
    private static final Pattern DDL_COL_NAME = Pattern.compile("^([`\"\\[]?[\\w$]+[`\"\\]]?)\\s+(.+)$", Pattern.DOTALL);
    private static final Pattern DDL_COL_TYPE = Pattern.compile("^([\\w]+(\\s*\\([^)]*\\))?(\\s+unsigned)?(\\s+zerofill)?)", Pattern.CASE_INSENSITIVE);
    private static final Pattern DDL_DEFAULT = Pattern.compile("\\bDEFAULT\\s+('(?:[^']|'')*'|\"[^\"]*\"|[^\\s,]+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern DDL_COMMENT = Pattern.compile("\\bCOMMENT\\s+'((?:[^']|'')*)'", Pattern.CASE_INSENSITIVE);
    private static final Pattern DDL_CONSTRAINT = Pattern.compile("^(PRIMARY\\s+KEY|UNIQUE|KEY|INDEX|CONSTRAINT|FOREIGN\\s+KEY|CHECK)\\b", Pattern.CASE_INSENSITIVE);

    /**
     * 解析 DDL 中所有 CREATE TABLE 语句，支持一次设计多张表。
     * 对每张表定位括号配平的表体，提取表名、该表 DDL 片段与列定义。
     */
    private List<AiDesignTableResultVO.Table> parseDdlTables(String ddl) {
        List<AiDesignTableResultVO.Table> tables = new java.util.ArrayList<>();
        if (ddl == null || ddl.isEmpty()) {
            return tables;
        }
        Matcher m = DDL_CREATE_TABLE.matcher(ddl);
        while (m.find()) {
            String tableName = stripQuote(m.group(1));
            // 从表名后第一个 '(' 开始，找括号配平的右括号
            int open = ddl.indexOf('(', m.end());
            if (open < 0) continue;
            int close = matchParen(ddl, open);
            if (close < 0) continue;

            String body = ddl.substring(open + 1, close);
            // 单表 DDL 片段：到该语句结尾（分号或下一个 CREATE 前）
            int stmtEnd = ddl.indexOf(';', close);
            String tableDdl = (stmtEnd >= 0 ? ddl.substring(m.start(), stmtEnd + 1) : ddl.substring(m.start(), nextCreateOr(ddl, close))).trim();

            AiDesignTableResultVO.Table table = new AiDesignTableResultVO.Table();
            table.setTableName(tableName);
            table.setDdl(tableDdl);
            table.setColumns(parseColumnsFromBody(body));
            tables.add(table);
        }
        return tables;
    }

    /** 返回与 open 处 '(' 配平的 ')' 下标，找不到返回 -1。 */
    private int matchParen(String text, int open) {
        int depth = 0;
        boolean inStr = false;
        char quote = 0;
        for (int i = open; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (inStr) {
                if (ch == quote) inStr = false;
                continue;
            }
            if (ch == '\'' || ch == '"' || ch == '`') { inStr = true; quote = ch; continue; }
            if (ch == '(') depth++;
            else if (ch == ')') {
                depth--;
                if (depth == 0) return i;
            }
        }
        return -1;
    }

    private int nextCreateOr(String text, int from) {
        Matcher m = DDL_CREATE_TABLE.matcher(text);
        if (m.find(from)) return m.start();
        return text.length();
    }

    /**
     * 从表体（括号内内容）解析列定义，生成数据字典。
     * 处理顶层逗号切分（忽略 decimal(10,2) 内的逗号）、PRIMARY KEY 约束行、
     * NOT NULL / DEFAULT / AUTO_INCREMENT / COMMENT 与多方言引号。
     */
    private List<AiDesignTableResultVO.Column> parseColumnsFromBody(String body) {
        List<AiDesignTableResultVO.Column> columns = new java.util.ArrayList<>();
        if (body == null || body.isEmpty()) {
            return columns;
        }

        // 按顶层逗号切分（忽略括号内的逗号）
        List<String> lines = new java.util.ArrayList<>();
        int depth = 0;
        StringBuilder buf = new StringBuilder();
        for (int i = 0; i < body.length(); i++) {
            char ch = body.charAt(i);
            if (ch == '(') depth++;
            else if (ch == ')') depth--;
            if (ch == ',' && depth == 0) {
                if (buf.toString().trim().length() > 0) lines.add(buf.toString().trim());
                buf.setLength(0);
            } else {
                buf.append(ch);
            }
        }
        if (buf.toString().trim().length() > 0) lines.add(buf.toString().trim());

        java.util.Set<String> pkColumns = new java.util.HashSet<>();

        for (String raw : lines) {
            String line = raw.trim();
            if (line.isEmpty()) continue;

            // PRIMARY KEY (a, b) 约束行
            if (Pattern.compile("^PRIMARY\\s+KEY", Pattern.CASE_INSENSITIVE).matcher(line).find()) {
                Matcher pm = Pattern.compile("\\(([^)]*)\\)").matcher(line);
                if (pm.find()) {
                    for (String c : pm.group(1).split(",")) {
                        pkColumns.add(stripQuote(c.trim()).toLowerCase(Locale.ROOT));
                    }
                }
                continue;
            }
            // 其它约束行跳过
            if (DDL_CONSTRAINT.matcher(line).find()) continue;

            Matcher nameMatcher = DDL_COL_NAME.matcher(line);
            if (!nameMatcher.find()) continue;
            String name = stripQuote(nameMatcher.group(1));
            String rest = nameMatcher.group(2);

            Matcher typeMatcher = DDL_COL_TYPE.matcher(rest);
            String type = typeMatcher.find() ? typeMatcher.group(1).replaceAll("\\s+", " ").trim() : "";

            String upper = rest.toUpperCase(Locale.ROOT);
            boolean isPk = upper.matches("(?s).*\\bPRIMARY\\s+KEY\\b.*");
            if (isPk) pkColumns.add(name.toLowerCase(Locale.ROOT));
            boolean nullable = !upper.matches("(?s).*\\bNOT\\s+NULL\\b.*") && !isPk;

            String defaultValue = "";
            Matcher dm = DDL_DEFAULT.matcher(rest);
            if (dm.find()) {
                defaultValue = dm.group(1).replaceAll("^'|'$", "").replaceAll("^\"|\"$", "");
                // 字面量 NULL 默认值无展示意义，归一为空
                if ("NULL".equalsIgnoreCase(defaultValue)) {
                    defaultValue = "";
                }
            }
            if (upper.contains("AUTO_INCREMENT") && defaultValue.isEmpty()) {
                defaultValue = "AUTO_INCREMENT";
            }

            String comment = "";
            Matcher cm = DDL_COMMENT.matcher(rest);
            if (cm.find()) comment = cm.group(1).replace("''", "'");

            AiDesignTableResultVO.Column col = new AiDesignTableResultVO.Column();
            col.setName(name);
            col.setType(type);
            col.setNullable(nullable);
            col.setPrimaryKey(isPk);
            col.setDefaultValue(defaultValue);
            col.setComment(comment);
            columns.add(col);
        }

        // 应用约束行收集到的主键
        for (AiDesignTableResultVO.Column col : columns) {
            if (pkColumns.contains(col.getName().toLowerCase(Locale.ROOT))) {
                col.setPrimaryKey(true);
                col.setNullable(false);
            }
        }
        return columns;
    }

    private static String stripQuote(String s) {
        return s.replaceAll("^[`\"\\[]", "").replaceAll("[`\"\\]]$", "");
    }

    @Override
    public AiInferGeneratorRulesResultVO inferGeneratorRules(AiInferGeneratorRulesDTO dto) {
        return recordMetric("inferGeneratorRules", dto.getModelProvider(), dto.getDbType(), () -> {
            String columnsJson;
            try {
                columnsJson = objectMapper.writeValueAsString(dto.getColumns());
            } catch (Exception e) {
                columnsJson = "[]";
            }
            String userPrompt = promptTemplateService.buildInferGeneratorRulesPrompt(
                    dto.getTableName(), dto.getDbType(), columnsJson);
            String response = llmGatewayService.chat(
                    promptTemplateService.getInferGeneratorRulesSystemPrompt(),
                    userPrompt,
                    dto.getModelProvider()
            );

            AiInferGeneratorRulesResultVO result = new AiInferGeneratorRulesResultVO();
            result.setRawResponse(response);
            try {
                // Try to extract JSON array from response
                String json = extractJsonArray(response);
                List<AiInferGeneratorRulesResultVO.ColumnRule> rules =
                        objectMapper.readValue(json, new TypeReference<List<AiInferGeneratorRulesResultVO.ColumnRule>>() {});
                result.setRules(rules);
            } catch (Exception e) {
                log.warn("Failed to parse generator rules from AI response: {}", e.getMessage());
                result.setRules(List.of());
            }
            return result;
        });
    }

    private String extractJsonArray(String response) {
        return AiResponseParser.extractJsonArray(response);
    }

    @Override
    public SseEmitter generateSqlStream(AiSqlGenerateDTO dto) {
        SseEmitter emitter = new SseEmitter(120_000L);

        String dbType = dto.getDbType();
        boolean isMongo = isMongo(dbType);
        boolean isRedis = "REDIS".equalsIgnoreCase(dbType) || "Redis".equals(dbType);

        String userPrompt;
        String systemPrompt;
        if (isMongo) {
            userPrompt = promptTemplateService.buildGenerateMongoPrompt(dto);
            systemPrompt = promptTemplateService.getGenerateMongoSystemPrompt();
        } else if (isRedis) {
            userPrompt = promptTemplateService.buildGenerateRedisPrompt(dto);
            systemPrompt = promptTemplateService.getGenerateRedisSystemPrompt();
        } else {
            userPrompt = promptTemplateService.buildGenerateSqlPrompt(dto);
            systemPrompt = promptTemplateService.getGenerateSqlSystemPrompt();
        }

        AtomicReference<StringBuilder> fullResponse = new AtomicReference<>(new StringBuilder());
        long startTime = System.currentTimeMillis();
        AtomicBoolean completed = new AtomicBoolean(false);

        llmGatewayService.chatStream(
                systemPrompt,
                userPrompt,
                dto.getModelProvider(),
                dto.getTemperature(),
                token -> {
                    fullResponse.get().append(token);
                    try {
                        // 对 token 做 JSON 编码：保证单行传输，完整保留换行与空格，避免 SSE 多行 data 丢失续行
                        emitter.send(SseEmitter.event().name("token").data(objectMapper.writeValueAsString(token)));
                    } catch (Exception e) {
                        log.warn("Failed to send token event: {}", e.getMessage());
                    }
                },
                () -> {
                    if (!completed.compareAndSet(false, true)) return;
                    long elapsed = System.currentTimeMillis() - startTime;
                    aiMetricsService.record("generateSqlStream", dto.getModelProvider(), dbType, elapsed, true, null, null);
                    try {
                        String raw = fullResponse.get().toString();
                        String code = extractCode(raw, isMongo, isRedis);

                        AiSqlResultVO result = new AiSqlResultVO();
                        result.setSql(code);
                        result.setRawResponse(raw);
                        if (!isMongo && !isRedis) {
                            result.setSafetyCheck(sqlSafetyGuardService.inspect(code, dbType));
                        }

                        // 保存 AI 对话历史
                        String answer = code != null && !code.isEmpty() ? code : raw;
                        saveAiChatHistory("sql-generate", dto.getDescription(), answer, dto,
                                dto.getModelProvider(), "SUCCESS", null, elapsed);

                        emitter.send(SseEmitter.event().name("complete").data(objectMapper.writeValueAsString(result)));
                        emitter.complete();
                    } catch (Throwable e) {
                        // 捕获 Throwable 而非 Exception：Error（如 NoClassDefFoundError）也要给前端发 error 事件，
                        // 否则前端 complete/error 都收不到，只能干等到超时。
                        log.error("Failed to send complete event: {}", e.getMessage(), e);
                        emitter.completeWithError(e);
                    }
                },
                error -> {
                    if (!completed.compareAndSet(false, true)) return;
                    long elapsed = System.currentTimeMillis() - startTime;
                    String errorType = error != null ? error.getClass().getSimpleName() : "Unknown";
                    String errorMsg = error != null && error.getMessage() != null ? error.getMessage() : "未知错误";
                    aiMetricsService.record("generateSqlStream", dto.getModelProvider(), dbType, elapsed, false, errorType, errorMsg);
                    // 保存 AI 对话历史（失败状态）
                    saveAiChatHistory("sql-generate", dto.getDescription(), null, dto,
                            dto.getModelProvider(), "ERROR", errorMsg, elapsed);
                    try {
                        emitter.send(SseEmitter.event().name("error").data(errorMsg));
                    } catch (Exception ignored) {}
                    emitter.completeWithError(new RuntimeException(error));
                }
        );

        emitter.onCompletion(() -> {
            if (!completed.get()) {
                long elapsed = System.currentTimeMillis() - startTime;
                aiMetricsService.record("generateSqlStream", dto.getModelProvider(), dbType, elapsed, false, "CANCELLED", "客户端取消或连接断开");
                // 保存 AI 对话历史（取消状态）
                saveAiChatHistory("sql-generate", dto.getDescription(), null, dto,
                        dto.getModelProvider(), "ERROR", "客户端取消或连接断开", elapsed);
            }
        });

        return emitter;
    }

    @Override
    public SseEmitter explainSqlStream(String sql, String provider) {
        return explainSqlStream(sql, provider, null);
    }

    @Override
    public SseEmitter explainSqlStream(String sql, String provider, String schemaContext) {
        SseEmitter emitter = new SseEmitter(120_000L);
        String userPrompt = promptTemplateService.buildExplainSqlPrompt(sql, schemaContext);

        long startTime = System.currentTimeMillis();
        AtomicBoolean completed = new AtomicBoolean(false);

        llmGatewayService.chatStream(
                promptTemplateService.getExplainSqlSystemPrompt(),
                userPrompt,
                provider,
                token -> {
                    try {
                        // 对 token 做 JSON 编码：保证单行传输，完整保留换行与空格，避免 SSE 多行 data 丢失续行
                        emitter.send(SseEmitter.event().name("token").data(objectMapper.writeValueAsString(token)));
                    } catch (Exception e) {
                        log.warn("Failed to send token event: {}", e.getMessage());
                    }
                },
                () -> {
                    if (!completed.compareAndSet(false, true)) return;
                    long elapsed = System.currentTimeMillis() - startTime;
                    aiMetricsService.record("explainSqlStream", provider, null, elapsed, true, null, null);
                    try {
                        emitter.send(SseEmitter.event().name("done").data(""));
                        emitter.complete();
                    } catch (Throwable e) {
                        // 捕获 Throwable 而非 Exception：Error 也要触发 error 事件，避免前端干等超时。
                        emitter.completeWithError(e);
                    }
                },
                error -> {
                    if (!completed.compareAndSet(false, true)) return;
                    long elapsed = System.currentTimeMillis() - startTime;
                    String errorType = error != null ? error.getClass().getSimpleName() : "Unknown";
                    String errorMsg = error != null && error.getMessage() != null ? error.getMessage() : "未知错误";
                    aiMetricsService.record("explainSqlStream", provider, null, elapsed, false, errorType, errorMsg);
                    try {
                        emitter.send(SseEmitter.event().name("error").data(errorMsg));
                    } catch (Exception ignored) {}
                    emitter.completeWithError(new RuntimeException(error));
                }
        );

        emitter.onCompletion(() -> {
            if (!completed.get()) {
                long elapsed = System.currentTimeMillis() - startTime;
                aiMetricsService.record("explainSqlStream", provider, null, elapsed, false, "CANCELLED", "客户端取消或连接断开");
            }
        });

        return emitter;
    }

    @Override
    public SseEmitter designTableStream(AiDesignTableDTO dto) {
        SseEmitter emitter = new SseEmitter(120_000L);
        String userPrompt = promptTemplateService.buildDesignTablePrompt(dto.getDescription(), dto.getDbType());
        String systemPrompt = promptTemplateService.getDesignTableSystemPrompt();

        StringBuilder fullResponse = new StringBuilder();
        long startTime = System.currentTimeMillis();
        AtomicBoolean completed = new AtomicBoolean(false);

        llmGatewayService.chatStream(
                systemPrompt,
                userPrompt,
                dto.getModelProvider(),
                token -> {
                    fullResponse.append(token);
                    try {
                        emitter.send(SseEmitter.event().name("token").data(objectMapper.writeValueAsString(token)));
                    } catch (Exception e) {
                        log.warn("Failed to send token event: {}", e.getMessage());
                    }
                },
                () -> {
                    if (!completed.compareAndSet(false, true)) return;
                    long elapsed = System.currentTimeMillis() - startTime;
                    try {
                        String raw = fullResponse.toString();
                        String ddl = extractCode(raw, false, false);
                        validateDesignTableDdl(ddl);

                        AiDesignTableResultVO result = new AiDesignTableResultVO();
                        result.setRawResponse(raw);
                        result.setDdl(ddl);
                        result.setExplanation(extractExplanation(raw));
                        log.info("[designTableStream] rawResponse length={}, ddl length={}, explanation length={}",
                                raw.length(), ddl.length(), result.getExplanation().length());
                        log.debug("[designTableStream] rawResponse=\n{}\n----\nddl=\n{}\n----\nexplanation=\n{}",
                                raw, ddl, result.getExplanation());
                        // DDL 结构化解析失败不应阻断 complete 事件：前端已有基于 DDL 文本的兜底解析，
                        // 至少要把 ddl/explanation/rawResponse 送达，避免前端 tableDesignResult 保持 null。
                        try {
                            populateDesignTables(result, ddl);
                        } catch (Throwable t) {
                            log.error("populateDesignTables failed, sending complete without structured tables: {}", t.getMessage(), t);
                        }

                        emitter.send(SseEmitter.event().name("complete").data(objectMapper.writeValueAsString(result)));
                        aiMetricsService.record("designTableStream", dto.getModelProvider(), dto.getDbType(),
                                System.currentTimeMillis() - startTime, true, null, null);
                        emitter.complete();
                    } catch (Throwable e) {
                        // 捕获 Throwable 而非 Exception：NoClassDefFoundError 等 Error 也要给前端发 error 事件，
                        // 否则 complete/error 都不发，前端只能干等到超时。
                        log.error("Failed to send complete event: {}", e.getMessage(), e);
                        aiMetricsService.record("designTableStream", dto.getModelProvider(), dto.getDbType(),
                                System.currentTimeMillis() - startTime, false, e.getClass().getSimpleName(), e.getMessage());
                        try {
                            emitter.send(SseEmitter.event().name("error").data(e.getMessage()));
                        } catch (Exception ignored) {
                            // The emitter may already be closed by the client.
                        }
                        emitter.completeWithError(e);
                    }
                },
                error -> {
                    if (!completed.compareAndSet(false, true)) return;
                    long elapsed = System.currentTimeMillis() - startTime;
                    String errorType = error != null ? error.getClass().getSimpleName() : "Unknown";
                    String errorMsg = error != null && error.getMessage() != null ? error.getMessage() : "未知错误";
                    aiMetricsService.record("designTableStream", dto.getModelProvider(), dto.getDbType(), elapsed, false, errorType, errorMsg);
                    try {
                        emitter.send(SseEmitter.event().name("error").data(errorMsg));
                    } catch (Exception ignored) {}
                    emitter.completeWithError(new RuntimeException(error));
                }
        );

        emitter.onCompletion(() -> {
            if (!completed.get()) {
                long elapsed = System.currentTimeMillis() - startTime;
                aiMetricsService.record("designTableStream", dto.getModelProvider(), dto.getDbType(), elapsed, false, "CANCELLED", "客户端取消或连接断开");
            }
        });

        return emitter;
    }

    private void validateDesignTableDdl(String ddl) {
        try {
            AiDdlValidator.requireCompleteCreateTable(ddl);
        } catch (IllegalArgumentException e) {
            throw new com.magicsqlai.common.BusinessException(e.getMessage(), e);
        }
    }
    private String extractCode(String response, boolean isMongo, boolean isRedis) {
        return AiResponseParser.extractCode(response, isMongo, isRedis);
    }

    private boolean isMongo(String dbType) {
        try {
            return com.magicsqlai.enums.DbTypeEnum.fromName(dbType)
                    == com.magicsqlai.enums.DbTypeEnum.MONGODB_NATIVE;
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }

    private boolean isRedis(String dbType) {
        return "REDIS".equalsIgnoreCase(dbType) || "Redis".equals(dbType);
    }

    @Override
    public AiRewriteResultVO rewriteSql(AiRewriteSqlDTO dto) {
        return recordMetric("rewriteSql", dto.getModelProvider(), dto.getDbType(), () -> {
            String userPrompt = promptTemplateService.buildRewriteSqlPrompt(
                    dto.getSql(), dto.getRewriteType(), dto.getCustomPrompt(), dto.getDbType(), dto.getSchemaContext());
            LlmGatewayService.ChatResult chatResult = llmGatewayService.chatWithUsage(
                    promptTemplateService.getRewriteSqlSystemPrompt(),
                    userPrompt,
                    dto.getModelProvider()
            );

            AiRewriteResultVO result = new AiRewriteResultVO();
            result.setOriginalSql(dto.getSql());
            result.setRewriteType(dto.getRewriteType());
            result.setRawResponse(chatResult.content());
            result.setTokenUsage(chatResult.usage());
            boolean isMongo = isMongo(dto.getDbType());
            boolean isRedis = isRedis(dto.getDbType());
            result.setRewrittenSql(extractCode(chatResult.content(), isMongo, isRedis));
            result.setExplanation(extractExplanation(chatResult.content()));
            return result;
        });
    }

    @Override
    public AiInlineCompleteResultVO inlineComplete(AiInlineCompleteDTO dto) {
        return recordMetric("inlineComplete", dto.getModelProvider(), dto.getDbType(), () -> {
            String userPrompt = promptTemplateService.buildInlineCompletePrompt(
                    dto.getSqlPrefix(), dto.getSqlSuffix(), dto.getDbType(), dto.getSchemaContext());
            String response = llmGatewayService.chat(
                    promptTemplateService.getInlineCompleteSystemPrompt(),
                    userPrompt,
                    dto.getModelProvider()
            );

            AiInlineCompleteResultVO result = new AiInlineCompleteResultVO();
            result.setCompletion(sanitizeInlineCompletion(response));
            result.setModelProvider(dto.getModelProvider());
            return result;
        });
    }

    /**
     * 内联补全的响应清洗：
     * - 去掉 markdown 代码块（```sql ... ```）
     * - 去掉 LLM 偶尔出现的"补全："/"建议："等前缀
     * - 截断到最多 100 字符（与 system prompt 中的约束保持一致）
     * - 去掉末尾的多余换行/分号
     */
    private String sanitizeInlineCompletion(String response) {
        if (response == null) return "";
        String s = response.trim();
        // 去掉 ```sql ... ``` 或 ``` ... ```
        if (s.startsWith("```")) {
            int firstNewline = s.indexOf('\n');
            if (firstNewline > 0) s = s.substring(firstNewline + 1);
            if (s.endsWith("```")) s = s.substring(0, s.length() - 3);
            s = s.trim();
        }
        // 去掉常见前缀
        for (String prefix : new String[]{"补全：", "补全:", "建议：", "建议:", "Completion:", "completion:"}) {
            if (s.startsWith(prefix)) {
                s = s.substring(prefix.length()).trim();
                break;
            }
        }
        // 不允许末尾 ; 单语句结束（避免 ghost text 把后续 SQL 顶出去）
        while (s.endsWith(";") || s.endsWith("\n") || s.endsWith("\r")) {
            s = s.substring(0, s.length() - 1);
        }
        // 截断到 100 字符
        if (s.length() > 100) s = s.substring(0, 100);
        return s;
    }

    /* ========= 022 生成下一步 SQL ========= */

    @Override
    public AiGenerateNextQueryResultVO generateNextQuery(AiGenerateNextQueryDTO dto) {
        return recordMetric("generateNextQuery", dto.getModelProvider(), dto.getDbType(), () -> {
            String columnsJson = "[]";
            try {
                if (dto.getColumns() != null) columnsJson = objectMapper.writeValueAsString(dto.getColumns());
            } catch (Exception ignore) { /* 静默：列统计是辅助信息 */ }

            String userPrompt = promptTemplateService.buildGenerateNextQueryPrompt(
                    dto.getExecutedSql(), dto.getIntent(), dto.getDbType(), columnsJson, dto.getRowCount());
            String response = llmGatewayService.chat(
                    promptTemplateService.getGenerateNextQuerySystemPrompt(),
                    userPrompt,
                    dto.getModelProvider());

            AiGenerateNextQueryResultVO vo = new AiGenerateNextQueryResultVO();
            vo.setRawResponse(response);
            vo.setCandidates(parseNextQueryCandidates(response));
            return vo;
        });
    }

    /**
     * 解析 generateNextQuery 的响应：按 ```sql ... ``` 块切分，每块后面紧跟"说明：xxx"。
     * 解析失败时返回单条候选，sql 为整个响应文本，让前端兜底显示。
     */
    private List<AiGenerateNextQueryResultVO.Candidate> parseNextQueryCandidates(String response) {
        List<AiGenerateNextQueryResultVO.Candidate> list = new java.util.ArrayList<>();
        if (response == null || response.isEmpty()) return list;
        Pattern blockPattern = Pattern.compile("```sql\\s*\\n?([\\s\\S]*?)```\\s*(?:说明[:：]\\s*([^\\n]*))?", Pattern.CASE_INSENSITIVE);
        Matcher m = blockPattern.matcher(response);
        while (m.find()) {
            AiGenerateNextQueryResultVO.Candidate c = new AiGenerateNextQueryResultVO.Candidate();
            c.setSql(m.group(1) == null ? "" : m.group(1).trim());
            c.setExplanation(m.group(2) == null ? "" : m.group(2).trim());
            list.add(c);
        }
        if (list.isEmpty()) {
            AiGenerateNextQueryResultVO.Candidate c = new AiGenerateNextQueryResultVO.Candidate();
            c.setSql(response.trim());
            c.setExplanation("");
            list.add(c);
        }
        return list;
    }

    /* ========= 040 风险解释 ========= */

    @Override
    public AiRiskCheckSqlResultVO riskCheckSql(AiRiskCheckSqlDTO dto) {
        return recordMetric("riskCheckSql", dto.getModelProvider(), dto.getDbType(), () -> {
            String userPrompt = promptTemplateService.buildRiskCheckSqlPrompt(
                    dto.getSql(), dto.getDbType(), dto.getSafetyRiskLevel(), dto.getSchemaContext());
            String response = llmGatewayService.chat(
                    promptTemplateService.getRiskCheckSqlSystemPrompt(),
                    userPrompt,
                    dto.getModelProvider());

            AiRiskCheckSqlResultVO vo = new AiRiskCheckSqlResultVO();
            vo.setRawResponse(response);
            try {
                String json = stripJsonFence(response);
                AiRiskCheckSqlResultVO parsed = objectMapper.readValue(json, AiRiskCheckSqlResultVO.class);
                if (parsed != null) {
                    vo.setRiskLevel(parsed.getRiskLevel());
                    vo.setReasons(parsed.getReasons());
                    vo.setPreview(parsed.getPreview());
                    vo.setRecommendations(parsed.getRecommendations());
                }
            } catch (Exception e) {
                // JSON 解析失败：兜底使用 safetyRiskLevel 作为级别，把整段 response 当 preview，
                // 不报错给前端（让用户至少看到 LLM 文本）。
                vo.setRiskLevel(dto.getSafetyRiskLevel());
                vo.setPreview(response);
                log.warn("riskCheckSql JSON 解析失败，已退化为文本展示: {}", e.getMessage());
            }
            return vo;
        });
    }

    /* ========= 041 执行计划 AI 解读 ========= */

    @Override
    public AiExplainPlanResultVO explainPlan(AiExplainPlanDTO dto) {
        return recordMetric("explainPlan", dto.getModelProvider(), dto.getDbType(), () -> {
            String userPrompt = promptTemplateService.buildExplainPlanPrompt(
                    dto.getSql(), dto.getExplainPlan(), dto.getDbType(), dto.getSchemaContext());
            String response = llmGatewayService.chat(
                    promptTemplateService.getExplainPlanSystemPrompt(),
                    userPrompt,
                    dto.getModelProvider());

            AiExplainPlanResultVO vo = new AiExplainPlanResultVO();
            vo.setRawResponse(response);
            try {
                String json = stripJsonFence(response);
                AiExplainPlanResultVO parsed = objectMapper.readValue(json, AiExplainPlanResultVO.class);
                if (parsed != null) {
                    vo.setBottlenecks(parsed.getBottlenecks());
                    vo.setJoinCost(parsed.getJoinCost());
                    vo.setIndexSuggestions(parsed.getIndexSuggestions());
                    vo.setRewriteSuggestions(parsed.getRewriteSuggestions());
                }
            } catch (Exception e) {
                log.warn("explainPlan JSON 解析失败，前端可读 rawResponse 兜底: {}", e.getMessage());
            }
            return vo;
        });
    }

    /* ========= 042 索引建议 ========= */

    @Override
    public AiGenerateIndexResultVO generateIndex(AiGenerateIndexDTO dto) {
        return recordMetric("generateIndex", dto.getModelProvider(), dto.getDbType(), () -> {
            String userPrompt = promptTemplateService.buildGenerateIndexPrompt(
                    dto.getSql(), dto.getExplainPlan(), dto.getDbType(), dto.getSchemaContext());
            String response = llmGatewayService.chat(
                    promptTemplateService.getGenerateIndexSystemPrompt(),
                    userPrompt,
                    dto.getModelProvider());

            AiGenerateIndexResultVO vo = new AiGenerateIndexResultVO();
            vo.setRawResponse(response);
            try {
                String json = stripJsonFence(response);
                List<AiGenerateIndexResultVO.IndexSuggestion> list = objectMapper.readValue(
                        json, new TypeReference<List<AiGenerateIndexResultVO.IndexSuggestion>>() {});
                vo.setSuggestions(list);
            } catch (Exception e) {
                log.warn("generateIndex JSON 解析失败，前端可读 rawResponse 兜底: {}", e.getMessage());
            }
            return vo;
        });
    }

    /**
     * 从 LLM 响应中剥离可能的 markdown 围栏（```json ... ``` 或 ``` ... ```），
     * 让 ObjectMapper 能直接解析。失败时返回原文。
     */
    private String stripJsonFence(String response) {
        if (response == null) return "";
        String s = response.trim();
        if (s.startsWith("```")) {
            int firstNl = s.indexOf('\n');
            if (firstNl > 0) s = s.substring(firstNl + 1);
            if (s.endsWith("```")) s = s.substring(0, s.length() - 3);
            s = s.trim();
        }
        return s;
    }

    @Override
    public Object executeWithSnapshot(AiContextSnapshot snapshot) {
        // 根据快照字段自动路由到对应的 AI 任务

        // 0. 结果集 AI 问数（必须在"生成 SQL"之前匹配，避免 question 被当成 description 误走 generateSql）
        //    触发条件：有 question + columns + executedSql（前端 OutputPanel 已经构建好上下文）
        if (snapshot.getQuestion() != null && !snapshot.getQuestion().trim().isEmpty()
                && snapshot.getColumns() != null && snapshot.getExecutedSql() != null) {
            AiAnalyzeResultDTO dto = new AiAnalyzeResultDTO();
            dto.setSql(snapshot.getExecutedSql());
            dto.setDbType(snapshot.getDbType());
            dto.setRowCount(snapshot.getRowCount() != null ? snapshot.getRowCount() : 0);
            dto.setModelProvider(snapshot.getModelProvider());
            dto.setQuestion(snapshot.getQuestion());
            dto.setColumns(snapshot.getColumns().stream().map(c -> {
                AiAnalyzeResultDTO.ColumnStats stats = new AiAnalyzeResultDTO.ColumnStats();
                stats.setName(c.getName());
                stats.setDataType(c.getDataType());
                stats.setMin(c.getMin());
                stats.setMax(c.getMax());
                stats.setAvg(c.getAvg());
                stats.setNullCount(c.getNullCount());
                stats.setDistinctCount(c.getDistinctCount());
                stats.setTopValues(c.getTopValues());
                return stats;
            }).toList());
            // 传递样例数据
            dto.setSampleRows(snapshot.getSampleRows());
            return analyzeResult(dto);
        }

        // 1. 生成 SQL：有 description + dataSourceId
        if (snapshot.getDescription() != null && snapshot.getDataSourceId() != null) {
            AiSqlGenerateDTO dto = new AiSqlGenerateDTO();
            dto.setDataSourceId(snapshot.getDataSourceId());
            dto.setDatabaseName(snapshot.getDatabaseName());
            dto.setDescription(snapshot.getDescription());
            dto.setSchemaContext(snapshot.getSchemaContext());
            dto.setDbType(snapshot.getDbType());
            dto.setModelProvider(snapshot.getModelProvider());
            return generateSql(dto);
        }

        // 2. 修复 SQL：有 errorMessage
        if (snapshot.getErrorMessage() != null && snapshot.getSelectedSql() != null) {
            AiFixSqlDTO dto = new AiFixSqlDTO();
            dto.setSql(snapshot.getSelectedSql());
            dto.setErrorMessage(snapshot.getErrorMessage());
            dto.setDbType(snapshot.getDbType());
            dto.setModelProvider(snapshot.getModelProvider());
            dto.setSchemaContext(snapshot.getSchemaContext());
            return fixSql(dto);
        }

        // 3. 优化 SQL：有 explainPlan
        if (snapshot.getExplainPlan() != null && snapshot.getSelectedSql() != null) {
            AiOptimizeSqlDTO dto = new AiOptimizeSqlDTO();
            dto.setSql(snapshot.getSelectedSql());
            dto.setDbType(snapshot.getDbType());
            dto.setExplainPlan(snapshot.getExplainPlan());
            dto.setModelProvider(snapshot.getModelProvider());
            dto.setSchemaContext(snapshot.getSchemaContext());
            return optimizeSql(dto);
        }

        // 4. 分析结果：有 columns
        if (snapshot.getColumns() != null && snapshot.getExecutedSql() != null) {
            AiAnalyzeResultDTO dto = new AiAnalyzeResultDTO();
            dto.setSql(snapshot.getExecutedSql());
            dto.setDbType(snapshot.getDbType());
            dto.setRowCount(snapshot.getRowCount() != null ? snapshot.getRowCount() : 0);
            dto.setModelProvider(snapshot.getModelProvider());
            // 转换 ColumnStats
            if (snapshot.getColumns() != null) {
                dto.setColumns(snapshot.getColumns().stream().map(c -> {
                    AiAnalyzeResultDTO.ColumnStats stats = new AiAnalyzeResultDTO.ColumnStats();
                    stats.setName(c.getName());
                    stats.setDataType(c.getDataType());
                    stats.setMin(c.getMin());
                    stats.setMax(c.getMax());
                    stats.setAvg(c.getAvg());
                    stats.setNullCount(c.getNullCount());
                    stats.setDistinctCount(c.getDistinctCount());
                    stats.setTopValues(c.getTopValues());
                    return stats;
                }).toList());
            }
            return analyzeResult(dto);
        }

        // 5. 推断生成规则：有 tableName + tableColumns
        if (snapshot.getTableName() != null && snapshot.getTableColumns() != null) {
            AiInferGeneratorRulesDTO dto = new AiInferGeneratorRulesDTO();
            dto.setTableName(snapshot.getTableName());
            dto.setDbType(snapshot.getDbType());
            dto.setModelProvider(snapshot.getModelProvider());
            dto.setColumns(snapshot.getTableColumns().stream().map(c -> {
                AiInferGeneratorRulesDTO.ColumnInfo col = new AiInferGeneratorRulesDTO.ColumnInfo();
                col.setName(c.getName());
                col.setDataType(c.getDataType());
                col.setComment(c.getComment());
                col.setNullable(c.getNullable());
                return col;
            }).toList());
            return inferGeneratorRules(dto);
        }

        // 6. 设计表：有 description，无 dataSourceId
        if (snapshot.getDescription() != null) {
            AiDesignTableDTO dto = new AiDesignTableDTO();
            dto.setDescription(snapshot.getDescription());
            dto.setDbType(snapshot.getDbType());
            dto.setModelProvider(snapshot.getModelProvider());
            return designTable(dto);
        }

        // 7. 解释 SQL：有 selectedSql（兜底）
        if (snapshot.getSelectedSql() != null) {
            return explainSql(snapshot.getSelectedSql(), snapshot.getModelProvider(), snapshot.getSchemaContext());
        }

        throw new IllegalArgumentException("无法从 AiContextSnapshot 中推断 AI 任务类型，请至少提供 description、selectedSql、executedSql+columns 或 tableName+tableColumns 之一");
    }
}
