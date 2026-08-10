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
