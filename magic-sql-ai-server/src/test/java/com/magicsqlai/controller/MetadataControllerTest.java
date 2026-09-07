package com.magicsqlai.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.DataDictionaryExportRequest;
import com.magicsqlai.service.AuditLogService;
import com.magicsqlai.service.DataDictionaryService;
import com.magicsqlai.service.DatabaseObjectMetadataService;
import com.magicsqlai.service.DdlExportService;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.service.ToolUsageRecordService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.cache.CacheManager;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;
import java.util.Map;
import java.util.stream.IntStream;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(MetadataController.class)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class MetadataControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @MockBean
    private AuditLogService auditLogService;

    @MockBean
    private MetadataService metadataService;

    @MockBean
    private DatabaseObjectMetadataService databaseObjectMetadataService;

    @MockBean
    private com.magicsqlai.service.RoutineParameterMetadataService routineParameterMetadataService;

    @MockBean
    private DdlExportService ddlExportService;

    @MockBean
    private com.magicsqlai.service.RoutineSourceService routineSourceService;

    @MockBean
    private DataDictionaryService dataDictionaryService;

    @MockBean
    private ToolUsageRecordService toolUsageRecordService;

    @MockBean
    private CacheManager cacheManager;

    @MockBean
    private DynamicDataSource dynamicDataSource;

    @MockBean
    private com.magicsqlai.service.CassandraSystemSchemaMetadataRouteService cassandraMetadataRouteService;

    @Test
    void getDatabasesUsesHandledRouteEvenWhenRouteResultIsEmpty() throws Exception {
        when(cassandraMetadataRouteService.routeDatabases(12L)).thenReturn(
                com.magicsqlai.service.CassandraSystemSchemaMetadataRouteService.RouteResult.handled(List.of()));

        mockMvc.perform(get("/api/metadata/databases").param("dataSourceId", "12"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(0));

        verify(metadataService, org.mockito.Mockito.never()).getDatabases(12L);
    }

    @Test
    void getDatabasesDelegatesWhenRouteDoesNotHandleDatasource() throws Exception {
        when(cassandraMetadataRouteService.routeDatabases(13L)).thenReturn(
                com.magicsqlai.service.CassandraSystemSchemaMetadataRouteService.RouteResult.notHandled());
        when(metadataService.getDatabases(13L)).thenReturn(List.of("app"));

        mockMvc.perform(get("/api/metadata/databases").param("dataSourceId", "13"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0]").value("app"));

        verify(metadataService).getDatabases(13L);
    }

    @Test
    void getTablesUsesHandledRouteWithoutFallingBack() throws Exception {
        when(cassandraMetadataRouteService.routeTables(14L, "fixture_space")).thenReturn(
                com.magicsqlai.service.CassandraSystemSchemaMetadataRouteService.RouteResult.handled(List.of("rows_1")));

        mockMvc.perform(get("/api/metadata/tables")
                        .param("dataSourceId", "14")
                        .param("databaseName", "fixture_space")
                        .param("schemaName", "ignored"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0]").value("rows_1"));

        verify(metadataService, org.mockito.Mockito.never())
                .getTables(14L, "fixture_space", "ignored");
    }

    @Test
    void getTablesDelegatesAllArgumentsWhenRouteDoesNotHandleDatasource() throws Exception {
        when(cassandraMetadataRouteService.routeTables(15L, "app")).thenReturn(
                com.magicsqlai.service.CassandraSystemSchemaMetadataRouteService.RouteResult.notHandled());
        when(metadataService.getTables(15L, "app", "public")).thenReturn(List.of("orders"));

        mockMvc.perform(get("/api/metadata/tables")
                        .param("dataSourceId", "15")
                        .param("databaseName", "app")
                        .param("schemaName", "public"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0]").value("orders"));

        verify(metadataService).getTables(15L, "app", "public");
    }

    @Test
    void getDatabaseProduct_returnsRuntimeIdentityEnvelope() throws Exception {
        when(metadataService.getDatabaseProduct(12L)).thenReturn(Map.of(
                "productName", "PostgreSQL",
                "productVersion", "14.5"
        ));

        mockMvc.perform(get("/api/metadata/product").param("dataSourceId", "12"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.productName").value("PostgreSQL"))
                .andExpect(jsonPath("$.data.productVersion").value("14.5"));

        verify(metadataService).getDatabaseProduct(12L);
    }

    @Test
    void exportDataDictionaryPost_shouldAcceptHundredsOfTableNamesInRequestBody() throws Exception {
        List<String> tableNames = IntStream.range(0, 500)
                .mapToObj(index -> "table_" + index)
                .toList();
        DataDictionaryExportRequest request = new DataDictionaryExportRequest();
        request.setDataSourceId(12L);
        request.setDatabaseName("testdata");
        request.setSchemaName("public");
        request.setTableNames(tableNames);
        request.setFormat("markdown");

        when(dataDictionaryService.generateDictionary(
                eq(12L), eq("testdata"), eq("public"), eq(tableNames), eq("markdown")
        )).thenReturn("# dictionary");

        mockMvc.perform(post("/api/metadata/data-dictionary")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(request)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value("# dictionary"));

        verify(dataDictionaryService).generateDictionary(
                12L, "testdata", "public", tableNames, "markdown"
        );
    }

    @Test
    void exportDataDictionaryGet_shouldRemainBackwardCompatible() throws Exception {
        when(dataDictionaryService.generateDictionary(
                eq(12L), eq("testdata"), eq(null), eq(List.of("orders")), eq("html")
        )).thenReturn("<html></html>");

        mockMvc.perform(get("/api/metadata/data-dictionary")
                        .param("dataSourceId", "12")
                        .param("databaseName", "testdata")
                        .param("tableNames", "orders")
                        .param("format", "html"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value("<html></html>"));

        verify(dataDictionaryService).generateDictionary(
                12L, "testdata", null, List.of("orders"), "html"
        );
    }
}
