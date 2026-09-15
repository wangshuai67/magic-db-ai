package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.dto.AiSqlGenerateDTO;
import com.magicsqlai.service.AiChatHistoryService;
import com.magicsqlai.service.AiMetricsService;
import com.magicsqlai.service.LlmGatewayService;
import com.magicsqlai.service.PromptTemplateService;
import com.magicsqlai.service.SqlSafetyGuardService;
import com.magicsqlai.vo.AiDesignTableResultVO;
import com.magicsqlai.vo.AiSqlResultVO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.lang.reflect.Method;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AiOrchestratorServiceImplUnitTest {

    private final AiOrchestratorServiceImpl service = new AiOrchestratorServiceImpl(null, null, null, null, null, null);

    @ParameterizedTest
    @ValueSource(strings = {"MONGODB_NATIVE", "MONGODB", "MongoDB", "MongoDB Native", "MongoDBNative"})
    void generateSql_routesMongoAliasesToNativePrompt(String dbType) {
        LlmGatewayService llmGatewayService = mock(LlmGatewayService.class);
        PromptTemplateService promptTemplateService = mock(PromptTemplateService.class);
        SqlSafetyGuardService sqlSafetyGuardService = mock(SqlSafetyGuardService.class);
        AiMetricsService aiMetricsService = mock(AiMetricsService.class);
        AiChatHistoryService aiChatHistoryService = mock(AiChatHistoryService.class);
        AiOrchestratorServiceImpl orchestrator = new AiOrchestratorServiceImpl(
                llmGatewayService, promptTemplateService, sqlSafetyGuardService, new ObjectMapper(),
                aiMetricsService, aiChatHistoryService);
        AiSqlGenerateDTO dto = new AiSqlGenerateDTO();
        dto.setDbType(dbType);
        dto.setDescription("查询用户");

        when(promptTemplateService.buildGenerateMongoPrompt(dto)).thenReturn("mongo-user");
        when(promptTemplateService.getGenerateMongoSystemPrompt()).thenReturn("mongo-system");
        when(llmGatewayService.chatWithUsage("mongo-system", "mongo-user", null, -1, null))
                .thenReturn(new LlmGatewayService.ChatResult("```javascript\ndb.users.find({})\n```", null));

        AiSqlResultVO result = orchestrator.generateSql(dto);

        assertEquals("db.users.find({})", result.getSql());
        verify(promptTemplateService).buildGenerateMongoPrompt(dto);
        verify(promptTemplateService).getGenerateMongoSystemPrompt();
        verify(promptTemplateService, never()).buildGenerateSqlPrompt(dto);
        verify(promptTemplateService, never()).getGenerateSqlSystemPrompt();
        verifyNoInteractions(sqlSafetyGuardService);
    }

    @ParameterizedTest
    @ValueSource(strings = {"MONGODB_NATIVE", "MONGODB", "MongoDB", "MongoDB Native", "MongoDBNative"})
    void generateSqlStream_routesMongoAliasesToNativePrompt(String dbType) {
        LlmGatewayService llmGatewayService = mock(LlmGatewayService.class);
        PromptTemplateService promptTemplateService = mock(PromptTemplateService.class);
        AiOrchestratorServiceImpl orchestrator = new AiOrchestratorServiceImpl(
                llmGatewayService, promptTemplateService, mock(SqlSafetyGuardService.class), new ObjectMapper(),
                mock(AiMetricsService.class), mock(AiChatHistoryService.class));
        AiSqlGenerateDTO dto = new AiSqlGenerateDTO();
        dto.setDbType(dbType);
        dto.setDescription("查询用户");
        when(promptTemplateService.buildGenerateMongoPrompt(dto)).thenReturn("mongo-user");
        when(promptTemplateService.getGenerateMongoSystemPrompt()).thenReturn("mongo-system");

        orchestrator.generateSqlStream(dto);

        verify(promptTemplateService).buildGenerateMongoPrompt(dto);
        verify(promptTemplateService).getGenerateMongoSystemPrompt();
        verify(promptTemplateService, never()).buildGenerateSqlPrompt(dto);
        verify(promptTemplateService, never()).getGenerateSqlSystemPrompt();
        verify(llmGatewayService).chatStream(
                eq("mongo-system"), eq("mongo-user"), isNull(), isNull(), any(), any(), any());
    }

    @Test
    void extractSql_fromSqlCodeBlock() throws Exception {
        String response = "Here is the SQL:\n```sql\nSELECT * FROM users\n```\nDone.";
        assertEquals("SELECT * FROM users", invokeExtractSql(response));
    }

    @Test
    void extractSql_fromGenericCodeBlock() throws Exception {
        String response = "Result:\n```\nSELECT 1\n```";
        assertEquals("SELECT 1", invokeExtractSql(response));
    }

    @Test
    void extractSql_noCodeBlock() throws Exception {
        String response = "SELECT id FROM orders WHERE status = 'PAID'";
        assertEquals("SELECT id FROM orders WHERE status = 'PAID'", invokeExtractSql(response));
    }

    @Test
    void extractSql_multilineSqlBlock() throws Exception {
        String response = "```sql\nSELECT *\nFROM users\nWHERE id = 1\n```";
        String result = invokeExtractSql(response);
        assertTrue(result.contains("SELECT *"));
        assertTrue(result.contains("WHERE id = 1"));
    }

    private String invokeExtractSql(String response) throws Exception {
        Method m = AiOrchestratorServiceImpl.class.getDeclaredMethod("extractCode", String.class, boolean.class, boolean.class);
        m.setAccessible(true);
        return (String) m.invoke(service, response, false, false);
    }

    // ===== 设计表 DDL 解析（complete 事件结构化字段的来源，回归守护）=====

    @Test
    void parseDdlTables_singleTable_extractsColumnsAndPk() throws Exception {
        String ddl = "CREATE TABLE `user` (\n"
                + "  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '主键',\n"
                + "  `username` VARCHAR(50) NOT NULL COMMENT '用户名',\n"
                + "  PRIMARY KEY (`id`)\n"
                + ");";
        List<?> tables = invokeParseDdlTables(ddl);
        assertEquals(1, tables.size());
        AiDesignTableResultVO.Table t = (AiDesignTableResultVO.Table) tables.get(0);
        assertEquals("user", t.getTableName());
        assertEquals(2, t.getColumns().size());
        AiDesignTableResultVO.Column id = t.getColumns().get(0);
        assertEquals("id", id.getName());
        assertTrue(id.isPrimaryKey());
        assertFalse(id.isNullable());
    }

    @Test
    void parseDdlTables_multipleTables() throws Exception {
        String ddl = "CREATE TABLE a (id INT PRIMARY KEY);\n"
                + "CREATE TABLE b (id INT PRIMARY KEY, a_id INT);";
        List<?> tables = invokeParseDdlTables(ddl);
        assertEquals(2, tables.size());
    }

    @Test
    void parseDdlTables_emptyOrMalformed_doesNotThrow() throws Exception {
        // 加固关键点：解析对空/异常输入必须返回空列表而非抛错，
        // 否则会连锁触发 complete 回调异常导致前端 tableDesignResult 保持 null。
        assertTrue(invokeParseDdlTables("").isEmpty());
        assertTrue(invokeParseDdlTables("这不是 DDL，只是模型的一段说明文字").isEmpty());
        assertTrue(invokeParseDdlTables("CREATE TABLE broken (").isEmpty());
    }

    @Test
    void populateDesignTables_setsTableNameAndColumns() throws Exception {
        AiDesignTableResultVO result = new AiDesignTableResultVO();
        String ddl = "CREATE TABLE orders (id INT PRIMARY KEY, amount DECIMAL(10,2) NOT NULL);";
        invokePopulateDesignTables(result, ddl);
        assertEquals("orders", result.getTableName());
        assertEquals(2, result.getColumns().size());
        assertNotNull(result.getTables());
        assertEquals(1, result.getTables().size());
    }

    @SuppressWarnings("unchecked")
    private List<Object> invokeParseDdlTables(String ddl) throws Exception {
        Method m = AiOrchestratorServiceImpl.class.getDeclaredMethod("parseDdlTables", String.class);
        m.setAccessible(true);
        return (List<Object>) m.invoke(service, ddl);
    }

    private void invokePopulateDesignTables(AiDesignTableResultVO result, String ddl) throws Exception {
        Method m = AiOrchestratorServiceImpl.class.getDeclaredMethod(
                "populateDesignTables", AiDesignTableResultVO.class, String.class);
        m.setAccessible(true);
        m.invoke(service, result, ddl);
    }

    /** 构造带 mock 依赖的 orchestrator：executeWithSnapshot 各分支的 schemaContext 传递测试共用。 */
    private AiOrchestratorServiceImpl orchestratorWithMocks(
            LlmGatewayService llmGatewayService, PromptTemplateService promptTemplateService) {
        return new AiOrchestratorServiceImpl(
                llmGatewayService, promptTemplateService, mock(SqlSafetyGuardService.class), new ObjectMapper(),
                mock(AiMetricsService.class), mock(AiChatHistoryService.class));
    }

    @Test
    void executeWithSnapshot_fixBranch_passesSchemaContextToPrompt() {
        LlmGatewayService llmGatewayService = mock(LlmGatewayService.class);
        PromptTemplateService promptTemplateService = mock(PromptTemplateService.class);
        AiOrchestratorServiceImpl orchestrator = orchestratorWithMocks(llmGatewayService, promptTemplateService);
        when(promptTemplateService.getFixSqlSystemPrompt()).thenReturn("fix-system");
        when(promptTemplateService.buildFixSqlPrompt(any(), any(), any(), any())).thenReturn("fix-user");
        when(llmGatewayService.chatWithUsage(eq("fix-system"), eq("fix-user"), isNull()))
                .thenReturn(new LlmGatewayService.ChatResult("```sql\nSELECT 1\n```", null));

        com.magicsqlai.dto.AiContextSnapshot snapshot = new com.magicsqlai.dto.AiContextSnapshot();
        snapshot.setSelectedSql("SELECT 1 ,");
        snapshot.setErrorMessage("syntax error");
        snapshot.setSchemaContext("CREATE TABLE t (id INT)");
        orchestrator.executeWithSnapshot(snapshot);

        verify(promptTemplateService).buildFixSqlPrompt(
                "SELECT 1 ,", "syntax error", null, "CREATE TABLE t (id INT)");
    }

    @Test
    void executeWithSnapshot_optimizeBranch_passesSchemaContextToPrompt() {
        LlmGatewayService llmGatewayService = mock(LlmGatewayService.class);
        PromptTemplateService promptTemplateService = mock(PromptTemplateService.class);
        AiOrchestratorServiceImpl orchestrator = orchestratorWithMocks(llmGatewayService, promptTemplateService);
        when(promptTemplateService.getOptimizeSqlSystemPrompt()).thenReturn("opt-system");
        when(promptTemplateService.buildOptimizeSqlPrompt(any(), any(), any(), any())).thenReturn("opt-user");
        when(llmGatewayService.chatWithUsage(eq("opt-system"), eq("opt-user"), isNull()))
                .thenReturn(new LlmGatewayService.ChatResult("```sql\nSELECT id FROM t\n```", null));

        com.magicsqlai.dto.AiContextSnapshot snapshot = new com.magicsqlai.dto.AiContextSnapshot();
        snapshot.setSelectedSql("SELECT * FROM t");
        snapshot.setExplainPlan("全表扫描");
        snapshot.setSchemaContext("CREATE TABLE t (id INT)");
        orchestrator.executeWithSnapshot(snapshot);

        verify(promptTemplateService).buildOptimizeSqlPrompt(
                "SELECT * FROM t", null, "全表扫描", "CREATE TABLE t (id INT)");
    }

    @Test
    void executeWithSnapshot_explainFallbackBranch_passesSchemaContextToPrompt() {
        LlmGatewayService llmGatewayService = mock(LlmGatewayService.class);
        PromptTemplateService promptTemplateService = mock(PromptTemplateService.class);
        AiOrchestratorServiceImpl orchestrator = orchestratorWithMocks(llmGatewayService, promptTemplateService);
        when(promptTemplateService.getExplainSqlSystemPrompt()).thenReturn("explain-system");
        when(promptTemplateService.buildExplainSqlPrompt(any(), any())).thenReturn("explain-user");
        when(llmGatewayService.chat(eq("explain-system"), eq("explain-user"), isNull())).thenReturn("解释文本");

        com.magicsqlai.dto.AiContextSnapshot snapshot = new com.magicsqlai.dto.AiContextSnapshot();
        snapshot.setSelectedSql("SELECT 1");
        snapshot.setSchemaContext("CREATE TABLE t (id INT)");
        orchestrator.executeWithSnapshot(snapshot);

        verify(promptTemplateService).buildExplainSqlPrompt("SELECT 1", "CREATE TABLE t (id INT)");
    }
}
