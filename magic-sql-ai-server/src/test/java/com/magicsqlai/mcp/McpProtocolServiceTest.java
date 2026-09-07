package com.magicsqlai.mcp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.service.AiOrchestratorService;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.DdlExportService;
import com.magicsqlai.service.ExplainPlanService;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.service.SqlExecutorService;
import com.magicsqlai.service.SqlSafetyGuardService;
import com.magicsqlai.dto.SqlExecuteDTO;
import com.magicsqlai.vo.DataSourceVO;
import com.magicsqlai.vo.SqlSafetyCheckVO;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class McpProtocolServiceTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final DataSourceService dataSourceService = mock(DataSourceService.class);
    private final MetadataService metadataService = mock(MetadataService.class);
    private final SqlExecutorService sqlExecutorService = mock(SqlExecutorService.class);
    private final SqlSafetyGuardService sqlSafetyGuardService = mock(SqlSafetyGuardService.class);
    private final AiOrchestratorService aiOrchestratorService = mock(AiOrchestratorService.class);
    private final DdlExportService ddlExportService = mock(DdlExportService.class);
    private final ExplainPlanService explainPlanService = mock(ExplainPlanService.class);

    // === 版本协商 ===

    @Test
    void initializeEchoesSupportedProtocolVersion() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}
                """));

        assertThat(response.path("jsonrpc").asText()).isEqualTo("2.0");
        assertThat(response.path("id").asInt()).isEqualTo(1);
        assertThat(response.path("result").path("protocolVersion").asText()).isEqualTo("2025-06-18");
        assertThat(response.path("result").path("serverInfo").path("name").asText()).isEqualTo("magic-sql-ai-mcp");
        assertThat(response.path("result").path("serverInfo").path("version").asText()).isEqualTo("1.0.0");
    }

    @Test
    void initializeAcceptsAllSupportedVersions() throws Exception {
        McpProtocolService service = protocolService();

        for (String version : McpProtocolVersions.SUPPORTED) {
            JsonNode response = service.handle(objectMapper.readTree(
                    "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\"," +
                            "\"params\":{\"protocolVersion\":\"" + version + "\"}}"));
            assertThat(response.path("result").path("protocolVersion").asText())
                    .as("version %s should be echoed back", version)
                    .isEqualTo(version);
        }
    }

    @Test
    void initializeWithUnsupportedVersionFallsBackToLatestInsteadOfEchoing() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"1999-01-01"}}
                """));

        // 旧实现原样回显，会让客户端以为服务端支持一个不存在的版本。
        assertThat(response.path("result").path("protocolVersion").asText())
                .isEqualTo(McpProtocolVersions.LATEST);
    }

    @Test
    void initializeWithoutProtocolVersionReturnsLatest() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":1,"method":"initialize"}
                """));

        assertThat(response.path("result").path("protocolVersion").asText())
                .isEqualTo(McpProtocolVersions.LATEST);
    }

    @Test
    void initializeDeclaresOnlyToolsCapability() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}
                """));

        JsonNode capabilities = response.path("result").path("capabilities");
        assertThat(capabilities.path("tools").path("listChanged").asBoolean()).isFalse();
        // 没有实现 resources / prompts，声明了客户端就会去调对应方法。
        assertThat(capabilities.has("resources")).isFalse();
        assertThat(capabilities.has("prompts")).isFalse();
        assertThat(capabilities.fieldNames()).toIterable().containsExactly("tools");
    }

    // === tools/list ===

    @Test
    void toolsListExposesFullToolSet() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":"tools","method":"tools/list"}
                """));

        JsonNode tools = response.path("result").path("tools");
        assertThat(tools).hasSize(26);

        assertThat(toolNames(tools)).containsExactly(
                "datasource.list",
                "metadata.databases", "metadata.schemas", "metadata.tables", "metadata.views",
                "metadata.functions", "metadata.procedures", "metadata.triggers",
                "metadata.table_detail", "metadata.schema_hint",
                "ddl.export_table", "ddl.export_object", "ddl.export_database",
                "sql.validate", "sql.execute_select", "sql.execute_update", "sql.explain", "sql.history",
                "ai.text_to_sql", "ai.explain_sql", "ai.optimize_sql", "ai.fix_sql", "ai.rewrite_sql",
                "ai.design_table", "ai.explain_plan", "ai.generate_index");
        assertThat(toolNames(tools)).doesNotContain("sql.execute");
    }

    @Test
    void toolsListCarriesReadOnlyAnnotationsMatchingDeclaredAccess() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode tools = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":1,"method":"tools/list"}
                """)).path("result").path("tools");

        JsonNode select = toolNamed(tools, "sql.execute_select");
        assertThat(select.path("annotations").path("readOnlyHint").asBoolean()).isTrue();
        assertThat(select.path("annotations").path("destructiveHint").asBoolean()).isFalse();

        JsonNode update = toolNamed(tools, "sql.execute_update");
        assertThat(update.path("annotations").path("readOnlyHint").asBoolean()).isFalse();
        assertThat(update.path("annotations").path("destructiveHint").asBoolean()).isTrue();
    }

    @Test
    void everyToolDeclaresInputSchemaAndAnnotations() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode tools = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":1,"method":"tools/list"}
                """)).path("result").path("tools");

        for (JsonNode tool : tools) {
            String name = tool.path("name").asText();
            assertThat(tool.path("description").asText()).as("%s description", name).isNotBlank();
            assertThat(tool.path("inputSchema").path("type").asText()).as("%s schema type", name)
                    .isEqualTo("object");
            assertThat(tool.path("annotations").has("readOnlyHint")).as("%s readOnlyHint", name).isTrue();
        }
    }

    @Test
    void writeDisabledHidesWriteToolsFromList() throws Exception {
        McpProperties properties = new McpProperties();
        properties.setWriteEnabled(false);
        McpProtocolService service = protocolService(properties);

        JsonNode tools = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":1,"method":"tools/list"}
                """)).path("result").path("tools");

        assertThat(tools).hasSize(25);
        assertThat(toolNames(tools)).doesNotContain("sql.execute_update");
        assertThat(toolNames(tools)).contains("sql.execute_select");
    }

    // === 写入总开关 ===

    @Test
    void writeDisabledBlocksWriteToolBeforeExecution() throws Exception {
        McpProperties properties = new McpProperties();
        properties.setWriteEnabled(false);
        McpProtocolService service = protocolService(properties);

        JsonNode response = service.handle(objectMapper.readTree("""
                {
                  "jsonrpc":"2.0",
                  "id":9,
                  "method":"tools/call",
                  "params":{"name":"sql.execute_update",
                            "arguments":{"dataSourceId":1,"sql":"delete from t","readOnly":false}}
                }
                """));

        JsonNode result = response.path("result");
        assertThat(response.has("error")).isFalse();
        assertThat(result.path("isError").asBoolean()).isTrue();
        assertThat(result.path("content").get(0).path("text").asText())
                .startsWith("[" + McpToolExecutionException.WRITE_DISABLED + "]")
                .contains("MCP 写入工具已关闭");
        // 第二层拦截：即使客户端缓存了旧的 tools/list，也不能真的执行。
        verifyNoInteractions(sqlExecutorService);
    }

    @Test
    void writeEnabledStillAllowsWriteTool() throws Exception {
        McpProtocolService service = protocolService();

        service.handle(objectMapper.readTree("""
                {
                  "jsonrpc":"2.0",
                  "id":10,
                  "method":"tools/call",
                  "params":{"name":"sql.execute_update",
                            "arguments":{"dataSourceId":1,"sql":"delete from t","readOnly":false}}
                }
                """));

        verify(sqlExecutorService).execute(any(SqlExecuteDTO.class));
    }

    @Test
    void writeDisabledDoesNotAffectReadTools() throws Exception {
        McpProperties properties = new McpProperties();
        properties.setWriteEnabled(false);
        McpProtocolService service = protocolService(properties);

        service.handle(objectMapper.readTree("""
                {
                  "jsonrpc":"2.0",
                  "id":11,
                  "method":"tools/call",
                  "params":{"name":"sql.execute_select","arguments":{"dataSourceId":1,"sql":"select 1"}}
                }
                """));

        verify(sqlExecutorService).executeSelect(any(SqlExecuteDTO.class));
    }

    // === readOnly 参数（既有行为，不回归） ===

    @Test
    void executeUpdateDefaultsToReadOnlyPath() throws Exception {
        McpProtocolService service = protocolService();

        service.handle(objectMapper.readTree("""
                {
                  "jsonrpc":"2.0",
                  "id":3,
                  "method":"tools/call",
                  "params":{"name":"sql.execute_update","arguments":{"dataSourceId":1,"sql":"delete from t"}}
                }
                """));

        // readOnly defaults to true, so the guarded read-only path is used unless caller opts out
        verify(sqlExecutorService).executeSelect(any(SqlExecuteDTO.class));
        verify(sqlExecutorService, never()).execute(any(SqlExecuteDTO.class));
    }

    @Test
    void executeUpdateWithReadOnlyFalseUsesWritePath() throws Exception {
        McpProtocolService service = protocolService();

        service.handle(objectMapper.readTree("""
                {
                  "jsonrpc":"2.0",
                  "id":4,
                  "method":"tools/call",
                  "params":{"name":"sql.execute_update","arguments":{"dataSourceId":1,"sql":"delete from t","readOnly":false}}
                }
                """));

        verify(sqlExecutorService).execute(any(SqlExecuteDTO.class));
        verify(sqlExecutorService, never()).executeSelect(any(SqlExecuteDTO.class));
    }

    // === tools/call 结果结构 ===

    @Test
    void toolsCallReturnsStructuredContentAndTextContent() throws Exception {
        SqlSafetyCheckVO safety = new SqlSafetyCheckVO();
        safety.setSafe(true);
        safety.setReadOnly(true);
        safety.setRiskLevel("LOW");
        when(sqlSafetyGuardService.inspect("select 1", null)).thenReturn(safety);

        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {
                  "jsonrpc":"2.0",
                  "id":2,
                  "method":"tools/call",
                  "params":{"name":"sql.validate","arguments":{"sql":"select 1"}}
                }
                """));

        JsonNode result = response.path("result");
        assertThat(result.path("isError").asBoolean()).isFalse();
        JsonNode structuredContent = result.path("structuredContent");
        assertThat(structuredContent.isObject()).isTrue();
        assertThat(structuredContent.path("safe").asBoolean()).isTrue();
        assertThat(structuredContent.has("result")).isFalse();
        assertThat(result.path("content").get(0).path("type").asText()).isEqualTo("text");
        assertThat(result.path("content").get(0).path("text").asText()).contains("\"riskLevel\" : \"LOW\"");
    }

    @Test
    void toolsCallWrapsArrayStructuredContentInObject() throws Exception {
        when(dataSourceService.listAll()).thenReturn(List.of());
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {
                  "jsonrpc":"2.0",
                  "id":5,
                  "method":"tools/call",
                  "params":{"name":"datasource.list","arguments":{}}
                }
                """));

        JsonNode result = response.path("result");
        JsonNode structuredContent = result.path("structuredContent");
        assertThat(structuredContent.isObject()).isTrue();
        assertThat(structuredContent.path("result").isArray()).isTrue();
        assertThat(structuredContent.path("result")).isEmpty();
        assertThat(objectMapper.readTree(result.path("content").get(0).path("text").asText()).isArray()).isTrue();
    }

    @Test
    void datasourceListExposesOnlyPublicFieldsWithoutNestedCredentialData() throws Exception {
        DataSourceVO dataSource = new DataSourceVO();
        dataSource.setId(7L);
        dataSource.setName("Production reporting");
        dataSource.setDbType("MYSQL");
        dataSource.setDatabaseName("reporting");
        dataSource.setEnvironment("PROD");
        dataSource.setFolderPath("Production/MySQL");
        dataSource.setHost("private-host");
        dataSource.setPort(3306);
        dataSource.setUsername("credential-user");
        dataSource.setUrl("jdbc:mysql://private-host:3306/reporting?user=credential-user");
        dataSource.setDriverClass("com.mysql.cj.jdbc.Driver");
        dataSource.setDriverKey("mysql-private-driver");
        dataSource.setProperties("{\"auth\":{\"token\":\"nested-token\",\"password\":\"credential-password\","
                + "\"sshPrivateKey\":\"ssh-private-key\",\"httpProxyPassword\":\"proxy-password\"}}");
        dataSource.setSshEnabled(1);
        dataSource.setSshHost("ssh-private-host");
        dataSource.setSshPort(22);
        dataSource.setSshUsername("ssh-user");
        dataSource.setSshProfileId(8L);
        dataSource.setHttpProxyEnabled(1);
        dataSource.setHttpProxyHost("proxy-private-host");
        dataSource.setHttpProxyPort(8080);
        dataSource.setHttpProxyUsername("proxy-user");
        dataSource.setHttpProxyType("HTTP");
        when(dataSourceService.listAll()).thenReturn(List.of(dataSource));

        JsonNode response = protocolService().handle(objectMapper.readTree("""
                {
                  "jsonrpc":"2.0",
                  "id":6,
                  "method":"tools/call",
                  "params":{"name":"datasource.list","arguments":{}}
                }
                """));

        JsonNode result = response.path("result");
        JsonNode publicDataSources = result.path("structuredContent").path("result");
        assertThat(publicDataSources).hasSize(1);
        JsonNode publicDataSource = publicDataSources.get(0);
        assertThat(publicDataSource.fieldNames()).toIterable().containsExactlyInAnyOrder(
                "id", "name", "dbType", "databaseName", "environment", "folderPath");
        assertThat(publicDataSource.path("id").asLong()).isEqualTo(7L);
        assertThat(publicDataSource.path("name").asText()).isEqualTo("Production reporting");
        publicDataSource.forEach(value -> assertThat(value.isContainerNode()).isFalse());

        JsonNode textDataSources = objectMapper.readTree(result.path("content").get(0).path("text").asText());
        assertThat(textDataSources.toString()).isEqualTo(publicDataSources.toString());
        assertThat(result.toString())
                .doesNotContain("private-host", "credential-user", "credential-password",
                        "com.mysql.cj.jdbc.Driver", "mysql-private-driver", "nested-token",
                        "ssh-user", "ssh-private-key", "proxy-user", "proxy-password");
    }

    // === 三层错误模型 ===

    @Test
    void unknownMethodReturnsMethodNotFound() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":6,"method":"resources/list"}
                """));

        // 没有声明 resources 能力，就不该假装实现 resources/list。
        assertThat(response.path("error").path("code").asInt())
                .isEqualTo(McpProtocolException.METHOD_NOT_FOUND);
        assertThat(response.path("error").path("message").asText()).contains("resources/list");
        assertThat(response.path("id").asInt()).isEqualTo(6);
    }

    @Test
    void missingMethodReturnsInvalidRequest() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":7}
                """));

        assertThat(response.path("error").path("code").asInt())
                .isEqualTo(McpProtocolException.INVALID_REQUEST);
    }

    @Test
    void unknownToolNameReturnsInvalidParams() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"nope.nope"}}
                """));

        assertThat(response.path("error").path("code").asInt())
                .isEqualTo(McpProtocolException.INVALID_PARAMS);
        assertThat(response.path("error").path("message").asText()).contains("nope.nope");
    }

    @Test
    void toolsCallWithoutNameReturnsInvalidParams() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":12,"method":"tools/call","params":{}}
                """));

        assertThat(response.path("error").path("code").asInt())
                .isEqualTo(McpProtocolException.INVALID_PARAMS);
    }

    @Test
    void toolsCallWithNonObjectArgumentsReturnsInvalidParams() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":13,"method":"tools/call",
                 "params":{"name":"sql.validate","arguments":"select 1"}}
                """));

        assertThat(response.path("error").path("code").asInt())
                .isEqualTo(McpProtocolException.INVALID_PARAMS);
    }

    @Test
    void toolFailureBecomesIsErrorResultNotJsonRpcError() throws Exception {
        when(sqlSafetyGuardService.inspect(anyString(), any()))
                .thenThrow(new RuntimeException("dialect parser exploded"));
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":14,"method":"tools/call",
                 "params":{"name":"sql.validate","arguments":{"sql":"select 1"}}}
                """));

        // 工具跑失败不是「服务端坏了」：走 result.isError，客户端才不会断开会话。
        assertThat(response.has("error")).isFalse();
        assertThat(response.path("result").path("isError").asBoolean()).isTrue();
        assertThat(response.path("result").path("content").get(0).path("text").asText())
                .startsWith("[" + McpToolExecutionException.TOOL_EXECUTION_FAILED + "]")
                .contains("dialect parser exploded");
        // 失败结果不带 structuredContent（没有声明 outputSchema）。
        assertThat(response.path("result").has("structuredContent")).isFalse();
    }

    @Test
    void toolTimeoutIsClassifiedAsQueryTimeout() throws Exception {
        when(sqlSafetyGuardService.inspect(anyString(), any()))
                .thenThrow(new RuntimeException("Statement timed out after 30s"));
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":15,"method":"tools/call",
                 "params":{"name":"sql.validate","arguments":{"sql":"select 1"}}}
                """));

        assertThat(response.path("result").path("isError").asBoolean()).isTrue();
        assertThat(response.path("result").path("content").get(0).path("text").asText())
                .startsWith("[" + McpToolExecutionException.QUERY_TIMEOUT + "]");
    }

    // === notification ===

    @Test
    void notificationsInitializedProducesNoResponse() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","method":"notifications/initialized"}
                """));

        assertThat(response).isNull();
    }

    @Test
    void unknownNotificationProducesNoResponse() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":1}}
                """));

        // 规范：绝不对通知回包，即使方法未知。
        assertThat(response).isNull();
    }

    @Test
    void requestWithoutIdIsTreatedAsNotificationEvenOnError() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","method":"totally/unknown"}
                """));

        assertThat(response).isNull();
    }

    @Test
    void pingReturnsEmptyResult() throws Exception {
        McpProtocolService service = protocolService();

        JsonNode response = service.handle(objectMapper.readTree("""
                {"jsonrpc":"2.0","id":16,"method":"ping"}
                """));

        assertThat(response.path("result").isObject()).isTrue();
        assertThat(response.path("result")).isEmpty();
    }

    // === helpers ===

    private List<String> toolNames(JsonNode tools) {
        List<String> names = new ArrayList<>();
        tools.forEach(t -> names.add(t.path("name").asText()));
        return names;
    }

    private JsonNode toolNamed(JsonNode tools, String name) {
        for (JsonNode tool : tools) {
            if (name.equals(tool.path("name").asText())) {
                return tool;
            }
        }
        throw new AssertionError("tool not found in tools/list: " + name);
    }

    private McpProtocolService protocolService() {
        return protocolService(new McpProperties());
    }

    private McpProtocolService protocolService(McpProperties properties) {
        McpToolService toolService = new McpToolService(
                dataSourceService,
                metadataService,
                sqlExecutorService,
                sqlSafetyGuardService,
                aiOrchestratorService,
                ddlExportService,
                explainPlanService,
                objectMapper,
                properties);
        return new McpProtocolService(toolService, properties, objectMapper);
    }
}
