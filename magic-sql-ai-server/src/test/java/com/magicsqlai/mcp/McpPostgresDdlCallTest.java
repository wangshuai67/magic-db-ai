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
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class McpPostgresDdlCallTest {

    @Test
    void exportObjectToolPreservesSchemaAndReturnsQualifiedViewDdl() throws Exception {
        ObjectMapper objectMapper = new ObjectMapper();
        DdlExportService ddlExportService = mock(DdlExportService.class);
        String ddl = "CREATE OR REPLACE VIEW \"Odd Schema\".\"View \"\"Name\" AS\nSELECT 1;\n";
        when(ddlExportService.exportObjectDdl(
                31L, "application", "Odd Schema", "view", "View \"Name", null))
                .thenReturn(ddl);
        McpProperties properties = new McpProperties();
        McpToolService toolService = new McpToolService(
                mock(DataSourceService.class),
                mock(MetadataService.class),
                mock(SqlExecutorService.class),
                mock(SqlSafetyGuardService.class),
                mock(AiOrchestratorService.class),
                ddlExportService,
                mock(ExplainPlanService.class),
                objectMapper,
                properties);
        McpProtocolService protocolService = new McpProtocolService(toolService, properties, objectMapper);

        JsonNode response = protocolService.handle(objectMapper.readTree("""
                {
                  "jsonrpc":"2.0",
                  "id":7,
                  "method":"tools/call",
                  "params":{
                    "name":"ddl.export_object",
                    "arguments":{
                      "dataSourceId":31,
                      "databaseName":"application",
                      "schemaName":"Odd Schema",
                      "objectKind":"view",
                      "objectName":"View \\"Name"
                    }
                  }
                }
                """));

        JsonNode result = response.path("result");
        assertThat(result.path("isError").asBoolean()).isFalse();
        assertThat(result.path("structuredContent").path("result").asText()).isEqualTo(ddl);
        assertThat(result.path("content").get(0).path("text").asText()).contains("CREATE OR REPLACE VIEW");
        verify(ddlExportService).exportObjectDdl(
                31L, "application", "Odd Schema", "view", "View \"Name", null);
    }

    @Test
    void exportObjectToolPassesPostgresTriggerParentTableName() throws Exception {
        ObjectMapper objectMapper = new ObjectMapper();
        DdlExportService ddlExportService = mock(DdlExportService.class);
        String ddl = "CREATE TRIGGER trg_changed AFTER UPDATE ON audit.orders " +
                "FOR EACH ROW EXECUTE FUNCTION audit.changed();\n";
        when(ddlExportService.exportObjectDdl(
                31L, "application", "audit", "trigger", "trg_changed", "orders"))
                .thenReturn(ddl);
        McpProperties properties = new McpProperties();
        McpToolService toolService = new McpToolService(
                mock(DataSourceService.class), mock(MetadataService.class), mock(SqlExecutorService.class),
                mock(SqlSafetyGuardService.class), mock(AiOrchestratorService.class), ddlExportService,
                mock(ExplainPlanService.class), objectMapper, properties);
        McpProtocolService protocolService = new McpProtocolService(toolService, properties, objectMapper);

        JsonNode response = protocolService.handle(objectMapper.readTree("""
                {
                  "jsonrpc":"2.0",
                  "id":8,
                  "method":"tools/call",
                  "params":{
                    "name":"ddl.export_object",
                    "arguments":{
                      "dataSourceId":31,
                      "databaseName":"application",
                      "schemaName":"audit",
                      "objectKind":"trigger",
                      "objectName":"trg_changed",
                      "parentTableName":"orders"
                    }
                  }
                }
                """));

        assertThat(response.path("result").path("isError").asBoolean()).isFalse();
        assertThat(response.path("result").path("structuredContent").path("result").asText()).isEqualTo(ddl);
        verify(ddlExportService).exportObjectDdl(
                31L, "application", "audit", "trigger", "trg_changed", "orders");
    }
}
