package com.magicsqlai.controller;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.dto.AiContextSnapshot;
import com.magicsqlai.dto.AiExplainPlanDTO;
import com.magicsqlai.dto.AiExplainSqlDTO;
import com.magicsqlai.dto.AiFixSqlDTO;
import com.magicsqlai.dto.AiGenerateIndexDTO;
import com.magicsqlai.dto.AiOptimizeSqlDTO;
import com.magicsqlai.dto.AiSqlGenerateDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.service.AiOrchestratorService;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.LlmGatewayService;
import com.magicsqlai.vo.AiAnalyzeResultVO;
import com.magicsqlai.vo.AiAskDataResultVO;
import com.magicsqlai.vo.AiExplainPlanResultVO;
import com.magicsqlai.vo.AiFixResultVO;
import com.magicsqlai.vo.AiGenerateIndexResultVO;
import com.magicsqlai.vo.AiOptimizeResultVO;
import com.magicsqlai.vo.AiRiskCheckSqlResultVO;
import com.magicsqlai.vo.AiSqlResultVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 传统 AI HTTP 入口（AI-P0-001 / AI-P0-002）的协议层契约测试。
 *
 * <p>只断言 HTTP 层行为：统一 Result 结构、@Valid 校验错误、Provider 异常透传、
 * 流式端点 Content-Type 与 ask-data 的 SQL 数据源门禁；LLM 与数据源全部用替身，
 * 不起 Spring 上下文、不发起真实调用。
 */
@DisplayName("传统 AI 控制器 HTTP 契约")
class AiControllerTest {

    private AiOrchestratorService orchestrator;
    private LlmGatewayService llmGateway;
    private DataSourceService dataSourceService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        orchestrator = mock(AiOrchestratorService.class);
        llmGateway = mock(LlmGatewayService.class);
        dataSourceService = mock(DataSourceService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new AiController(orchestrator, llmGateway, dataSourceService))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    // ---------------------------------------------------------------- generate-sql

    @Test
    @DisplayName("generate-sql 正常路径返回 SQL 且 DTO 字段完整传递")
    void generateSqlHappyPath() throws Exception {
        AiSqlResultVO vo = new AiSqlResultVO();
        vo.setSql("SELECT id FROM orders");
        vo.setExplanation("按订单号查询");
        when(orchestrator.generateSql(any(AiSqlGenerateDTO.class))).thenReturn(vo);

        mockMvc.perform(post("/api/ai/generate-sql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":1,\"databaseName\":\"shop\",\"description\":\"查订单\",\"dbType\":\"MYSQL\",\"modelProvider\":\"openai\",\"schemaContext\":\"CREATE TABLE orders\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value("success"))
                .andExpect(jsonPath("$.data.sql").value("SELECT id FROM orders"))
                .andExpect(jsonPath("$.data.explanation").value("按订单号查询"));

        ArgumentCaptor<AiSqlGenerateDTO> captor = ArgumentCaptor.forClass(AiSqlGenerateDTO.class);
        verify(orchestrator).generateSql(captor.capture());
        AiSqlGenerateDTO dto = captor.getValue();
        assertThat(dto.getDataSourceId()).isEqualTo(1L);
        assertThat(dto.getDatabaseName()).isEqualTo("shop");
        assertThat(dto.getDescription()).isEqualTo("查订单");
        assertThat(dto.getDbType()).isEqualTo("MYSQL");
        assertThat(dto.getModelProvider()).isEqualTo("openai");
        assertThat(dto.getSchemaContext()).isEqualTo("CREATE TABLE orders");
    }

    @Test
    @DisplayName("generate-sql 缺 dataSourceId 或缺 description 返回统一 400 结构")
    void generateSqlValidationErrors() throws Exception {
        // 校验器只回报“第一个”字段错误且字段顺序不保证稳定，因此两侧分别只违反一个字段
        mockMvc.perform(post("/api/ai/generate-sql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"description\":\"查订单\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("数据源ID不能为空"));

        mockMvc.perform(post("/api/ai/generate-sql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":1}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("自然语言描述不能为空"));

        verify(orchestrator, never()).generateSql(any(AiSqlGenerateDTO.class));
    }

    @Test
    @DisplayName("generate-sql 请求体非法 JSON 返回 400 格式错误")
    void generateSqlMalformedJson() throws Exception {
        mockMvc.perform(post("/api/ai/generate-sql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":1,"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("请求体格式错误，请检查 JSON 格式"));
    }

    // ---------------------------------------------------------------- explain / fix / optimize 的 schemaContext 传递

    @Test
    @DisplayName("explain-sql 把 sql、provider、schemaContext 原样传给 orchestrator")
    void explainSqlPassesSchemaContext() throws Exception {
        when(orchestrator.explainSql(anyString(), anyString(), anyString())).thenReturn("该语句查询订单表");

        mockMvc.perform(post("/api/ai/explain-sql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sql\":\"SELECT 1\",\"modelProvider\":\"deepseek\",\"schemaContext\":\"表结构上下文\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data").value("该语句查询订单表"));

        verify(orchestrator).explainSql("SELECT 1", "deepseek", "表结构上下文");
    }

    @Test
    @DisplayName("explain-sql 缺少 sql 返回校验错误")
    void explainSqlValidation() throws Exception {
        mockMvc.perform(post("/api/ai/explain-sql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("SQL不能为空"));
    }

    @Test
    @DisplayName("fix-sql 正常路径 DTO 透传")
    void fixSqlHappyPath() throws Exception {
        AiFixResultVO vo = new AiFixResultVO();
        vo.setFixedSql("SELECT 1");
        vo.setReason("去掉多余逗号");
        when(orchestrator.fixSql(any(AiFixSqlDTO.class))).thenReturn(vo);

        mockMvc.perform(post("/api/ai/fix-sql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sql\":\"SELECT 1,\",\"errorMessage\":\"syntax error\",\"schemaContext\":\"ctx\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.fixedSql").value("SELECT 1"));

        ArgumentCaptor<AiFixSqlDTO> captor = ArgumentCaptor.forClass(AiFixSqlDTO.class);
        verify(orchestrator).fixSql(captor.capture());
        assertThat(captor.getValue().getSql()).isEqualTo("SELECT 1,");
        assertThat(captor.getValue().getErrorMessage()).isEqualTo("syntax error");
        assertThat(captor.getValue().getSchemaContext()).isEqualTo("ctx");
    }

    @Test
    @DisplayName("optimize-sql 的 schemaContext 不丢失")
    void optimizeSqlPassesSchemaContext() throws Exception {
        AiOptimizeResultVO vo = new AiOptimizeResultVO();
        vo.setOptimizedSql("SELECT id");
        when(orchestrator.optimizeSql(any(AiOptimizeSqlDTO.class))).thenReturn(vo);

        mockMvc.perform(post("/api/ai/optimize-sql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sql\":\"SELECT * FROM t\",\"explainPlan\":\"全表扫描\",\"schemaContext\":\"表结构\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.optimizedSql").value("SELECT id"));

        ArgumentCaptor<AiOptimizeSqlDTO> captor = ArgumentCaptor.forClass(AiOptimizeSqlDTO.class);
        verify(orchestrator).optimizeSql(captor.capture());
        assertThat(captor.getValue().getSchemaContext()).isEqualTo("表结构");
        assertThat(captor.getValue().getExplainPlan()).isEqualTo("全表扫描");
    }

    @Test
    @DisplayName("explain-plan 与 generate-index 的 schemaContext 均透传")
    void explainPlanAndGenerateIndexPassSchemaContext() throws Exception {
        when(orchestrator.explainPlan(any(AiExplainPlanDTO.class))).thenReturn(new AiExplainPlanResultVO());
        when(orchestrator.generateIndex(any(AiGenerateIndexDTO.class))).thenReturn(new AiGenerateIndexResultVO());

        mockMvc.perform(post("/api/ai/explain-plan")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sql\":\"SELECT 1\",\"schemaContext\":\"ctx-plan\"}"))
                .andExpect(jsonPath("$.code").value(200));
        mockMvc.perform(post("/api/ai/generate-index")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sql\":\"SELECT 1\",\"schemaContext\":\"ctx-index\"}"))
                .andExpect(jsonPath("$.code").value(200));

        ArgumentCaptor<AiExplainPlanDTO> planCaptor = ArgumentCaptor.forClass(AiExplainPlanDTO.class);
        verify(orchestrator).explainPlan(planCaptor.capture());
        assertThat(planCaptor.getValue().getSchemaContext()).isEqualTo("ctx-plan");

        ArgumentCaptor<AiGenerateIndexDTO> indexCaptor = ArgumentCaptor.forClass(AiGenerateIndexDTO.class);
        verify(orchestrator).generateIndex(indexCaptor.capture());
        assertThat(indexCaptor.getValue().getSchemaContext()).isEqualTo("ctx-index");
    }

    // ---------------------------------------------------------------- 结构化端点

    @Test
    @DisplayName("risk-check-sql 返回结构化风险字段")
    void riskCheckSqlReturnsStructuredBody() throws Exception {
        AiRiskCheckSqlResultVO vo = new AiRiskCheckSqlResultVO();
        vo.setRiskLevel("HIGH");
        vo.setReasons(List.of("无 WHERE 条件"));
        vo.setRecommendations(List.of("补充过滤条件"));
        when(orchestrator.riskCheckSql(any())).thenReturn(vo);

        mockMvc.perform(post("/api/ai/risk-check-sql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sql\":\"DELETE FROM orders\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.riskLevel").value("HIGH"))
                .andExpect(jsonPath("$.data.reasons[0]").value("无 WHERE 条件"))
                .andExpect(jsonPath("$.data.recommendations[0]").value("补充过滤条件"));
    }

    @Test
    @DisplayName("design-table 空描述被拒绝")
    void designTableValidation() throws Exception {
        mockMvc.perform(post("/api/ai/design-table")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"description\":\" \"}"))
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("描述不能为空"));

        verify(orchestrator, never()).designTable(any());
    }

    @Test
    @DisplayName("rewrite-sql 缺少改写方向被拒绝")
    void rewriteSqlValidation() throws Exception {
        mockMvc.perform(post("/api/ai/rewrite-sql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sql\":\"SELECT 1\"}"))
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("改写方向不能为空"));
    }

    @Test
    @DisplayName("generate-next-query 缺少 intent 被拒绝")
    void generateNextQueryValidation() throws Exception {
        mockMvc.perform(post("/api/ai/generate-next-query")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"executedSql\":\"SELECT 1\"}"))
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("intent 不能为空"));
    }

    @Test
    @DisplayName("inline-complete 无校验注解，空请求体也走 orchestrator")
    void inlineCompleteAcceptsEmptyBody() throws Exception {
        com.magicsqlai.vo.AiInlineCompleteResultVO vo = new com.magicsqlai.vo.AiInlineCompleteResultVO();
        vo.setCompletion("");
        when(orchestrator.inlineComplete(any())).thenReturn(vo);

        mockMvc.perform(post("/api/ai/inline-complete")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.completion").value(""));

        verify(orchestrator).inlineComplete(any());
    }

    // ---------------------------------------------------------------- providers

    @Test
    @DisplayName("providers 返回默认 Provider 与列表")
    void providersReturnsGatewayData() throws Exception {
        when(llmGateway.defaultProvider()).thenReturn("openai");
        when(llmGateway.listProviders()).thenReturn(new String[]{"openai", "deepseek"});

        mockMvc.perform(get("/api/ai/providers"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.defaultProvider").value("openai"))
                .andExpect(jsonPath("$.data.providers.length()").value(2))
                .andExpect(jsonPath("$.data.providers[0]").value("openai"));
    }

    // ---------------------------------------------------------------- 流式端点

    @Test
    @DisplayName("generate-sql/stream 返回 SSE 且 DTO 透传")
    void generateSqlStreamWiresOrchestratorEmitter() throws Exception {
        SseEmitter emitter = new SseEmitter();
        when(orchestrator.generateSqlStream(any(AiSqlGenerateDTO.class))).thenReturn(emitter);

        MvcResult result = mockMvc.perform(post("/api/ai/generate-sql/stream")
                        .contentType(MediaType.APPLICATION_JSON)
                        .accept(MediaType.TEXT_EVENT_STREAM)
                        .content("{\"dataSourceId\":1,\"description\":\"查订单\"}"))
                .andExpect(request().asyncStarted())
                .andReturn();

        assertThat(result.getResponse().getStatus()).isEqualTo(200);
        verify(orchestrator).generateSqlStream(any(AiSqlGenerateDTO.class));
    }

    @Test
    @DisplayName("explain-sql/stream 走三参重载，schemaContext 不丢失")
    void explainSqlStreamUsesThreeArgOverload() throws Exception {
        when(orchestrator.explainSqlStream(anyString(), anyString(), anyString())).thenReturn(new SseEmitter());

        mockMvc.perform(post("/api/ai/explain-sql/stream")
                        .contentType(MediaType.APPLICATION_JSON)
                        .accept(MediaType.TEXT_EVENT_STREAM)
                        .content("{\"sql\":\"SELECT 1\",\"modelProvider\":\"openai\",\"schemaContext\":\"ctx\"}"))
                .andExpect(request().asyncStarted());

        verify(orchestrator).explainSqlStream("SELECT 1", "openai", "ctx");
    }

    @Test
    @DisplayName("design-table/stream 透传 DTO 并返回 SSE")
    void designTableStreamWiresOrchestratorEmitter() throws Exception {
        when(orchestrator.designTableStream(any())).thenReturn(new SseEmitter());

        mockMvc.perform(post("/api/ai/design-table/stream")
                        .contentType(MediaType.APPLICATION_JSON)
                        .accept(MediaType.TEXT_EVENT_STREAM)
                        .content("{\"description\":\"订单表\"}"))
                .andExpect(request().asyncStarted());

        ArgumentCaptor<com.magicsqlai.dto.AiDesignTableDTO> captor =
                ArgumentCaptor.forClass(com.magicsqlai.dto.AiDesignTableDTO.class);
        verify(orchestrator).designTableStream(captor.capture());
        assertThat(captor.getValue().getDescription()).isEqualTo("订单表");
    }

    // ---------------------------------------------------------------- execute 快照路由

    @Test
    @DisplayName("execute 把上下文快照原样交给 orchestrator 路由")
    void executeWithSnapshotRoutesOrchestrator() throws Exception {
        when(orchestrator.executeWithSnapshot(any(AiContextSnapshot.class))).thenReturn("ok");

        mockMvc.perform(post("/api/ai/execute")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"description\":\"查订单\",\"dataSourceId\":1}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data").value("ok"));

        ArgumentCaptor<AiContextSnapshot> captor = ArgumentCaptor.forClass(AiContextSnapshot.class);
        verify(orchestrator).executeWithSnapshot(captor.capture());
        assertThat(captor.getValue().getDescription()).isEqualTo("查订单");
        assertThat(captor.getValue().getDataSourceId()).isEqualTo(1L);
    }

    // ---------------------------------------------------------------- ask-data

    @Test
    @DisplayName("ask-data SQL 数据源正常返回组装后的答案、表、列与追问")
    void askDataSqlSourceHappyPath() throws Exception {
        DataSource ds = new DataSource();
        ds.setId(9L);
        ds.setDbType("MYSQL");
        when(dataSourceService.getById(9L)).thenReturn(ds);

        AiAnalyzeResultVO analyzed = new AiAnalyzeResultVO();
        analyzed.setOverview("共 120 条订单");
        analyzed.setFindings("北京订单占比最高");
        analyzed.setAnomalies("存在 3 条异常金额");
        analyzed.setVisualizationSuggestions("按城市柱状图");
        when(orchestrator.executeWithSnapshot(any(AiContextSnapshot.class))).thenReturn(analyzed);

        mockMvc.perform(post("/api/ai/ask-data")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":9,\"executedSql\":\"SELECT * FROM `orders` o JOIN shop.customers c ON o.cid = c.id\","
                                + "\"rowCount\":120,"
                                + "\"columns\":[{\"name\":\"created_at\"},{\"name\":\"city\"},{\"name\":\"amount\"}],"
                                + "\"sampleRows\":[{\"city\":\"北京\"},{\"city\":\"上海\"}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.answer").value("共 120 条订单\n\n北京订单占比最高\n\n存在 3 条异常金额"))
                .andExpect(jsonPath("$.data.usedTables[0]").value("orders"))
                .andExpect(jsonPath("$.data.usedTables").value(org.hamcrest.Matchers.hasItem("shop.customers")))
                .andExpect(jsonPath("$.data.usedColumns.length()").value(3))
                .andExpect(jsonPath("$.data.rowCount").value(120))
                .andExpect(jsonPath("$.data.sampleRowCount").value(2))
                .andExpect(jsonPath("$.data.confidence").value("基于当前查询结果和样例数据"))
                .andExpect(jsonPath("$.data.chartSuggestion").value("按城市柱状图"))
                .andExpect(jsonPath("$.data.followUps").value(org.hamcrest.Matchers.hasItem("只看最近 7 天，并按 created_at 汇总")))
                .andExpect(jsonPath("$.data.followUps").value(org.hamcrest.Matchers.hasItem("再按 city 拆分")))
                .andExpect(jsonPath("$.data.followUps").value(org.hamcrest.Matchers.hasItem("把异常记录展开")))
                .andExpect(jsonPath("$.data.elapsedMs").exists());
    }

    @Test
    @DisplayName("ask-data 非 SQL 数据源（MongoDB）被 400 拒绝且不触达 orchestrator")
    void askDataRejectsNonSqlDataSource() throws Exception {
        DataSource ds = new DataSource();
        ds.setId(7L);
        ds.setDbType("MONGODB");
        when(dataSourceService.getById(7L)).thenReturn(ds);

        mockMvc.perform(post("/api/ai/ask-data")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":7,\"question\":\"多少订单\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("AI 问数当前只支持 SQL 数据源，Redis/Kafka/MongoDB 请在对应工具中使用"));

        verify(orchestrator, never()).executeWithSnapshot(any());
    }

    @Test
    @DisplayName("ask-data 无 dataSourceId 时按请求 dbType 判定，Redis 被拒绝")
    void askDataUsesRequestDbTypeWhenNoDataSource() throws Exception {
        mockMvc.perform(post("/api/ai/ask-data")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dbType\":\"redis\",\"question\":\"多少 key\"}"))
                .andExpect(jsonPath("$.code").value(400));

        verify(orchestrator, never()).executeWithSnapshot(any());
    }

    @Test
    @DisplayName("ask-data 接受 Percona Server for MySQL（MySQL 家族显示名与规范码）")
    void askDataAcceptsPerconaFamilyTypes() throws Exception {
        DataSource percona = new DataSource();
        percona.setId(21L);
        percona.setDbType("Percona Server for MySQL");
        when(dataSourceService.getById(21L)).thenReturn(percona);
        when(orchestrator.executeWithSnapshot(any(AiContextSnapshot.class))).thenReturn("ok");

        mockMvc.perform(post("/api/ai/ask-data")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":21,\"question\":\"q\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        mockMvc.perform(post("/api/ai/ask-data")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dbType\":\"PERCONA\",\"question\":\"q\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        verify(orchestrator, org.mockito.Mockito.times(2)).executeWithSnapshot(any());
    }

    @Test
    @DisplayName("ask-data 结果非分析 VO 时答案为空、rawResponse 取字符串形式")
    void askDataNonAnalyzedResultFallsBack() throws Exception {
        DataSource ds = new DataSource();
        ds.setId(3L);
        ds.setDbType("POSTGRESQL");
        when(dataSourceService.getById(3L)).thenReturn(ds);
        when(orchestrator.executeWithSnapshot(any(AiContextSnapshot.class))).thenReturn("raw-string");

        mockMvc.perform(post("/api/ai/ask-data")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":3,\"question\":\"q\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.answer").value(""))
                .andExpect(jsonPath("$.data.rawResponse").value("raw-string"))
                .andExpect(jsonPath("$.data.confidence").value("仅基于字段结构，置信度有限"))
                .andExpect(jsonPath("$.data.sampleRange").value("仅结构信息"));
    }

    // ---------------------------------------------------------------- Provider 异常透传

    @Test
    @DisplayName("orchestrator 抛出的业务异常码与消息透传，不吞成 500")
    void providerBusinessExceptionPropagates() throws Exception {
        when(orchestrator.generateSql(any(AiSqlGenerateDTO.class)))
                .thenThrow(new BusinessException(429, "Provider 限流，请稍后重试"));

        mockMvc.perform(post("/api/ai/generate-sql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"dataSourceId\":1,\"description\":\"查订单\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(429))
                .andExpect(jsonPath("$.message").value("Provider 限流，请稍后重试"));
    }

    @Test
    @DisplayName("未知运行时异常兜底为 500 统一结构")
    void unknownExceptionMapsTo500() throws Exception {
        when(orchestrator.explainSql(anyString(), anyString(), anyString()))
                .thenThrow(new IllegalStateException("boom"));

        mockMvc.perform(post("/api/ai/explain-sql")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sql\":\"SELECT 1\",\"modelProvider\":\"openai\",\"schemaContext\":\"\"}"))
                .andExpect(jsonPath("$.code").value(500));
    }
}
