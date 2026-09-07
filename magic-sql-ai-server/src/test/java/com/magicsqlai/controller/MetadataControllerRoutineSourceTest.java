package com.magicsqlai.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.RoutineSourceSaveDTO;
import com.magicsqlai.service.AuditLogService;
import com.magicsqlai.service.DataDictionaryService;
import com.magicsqlai.service.DatabaseObjectMetadataService;
import com.magicsqlai.service.DdlExportService;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.service.RoutineParameterMetadataService;
import com.magicsqlai.service.RoutineSourceService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.RoutineSourceSaveVO;
import com.magicsqlai.vo.RoutineSourceVO;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.cache.CacheManager;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(MetadataController.class)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class MetadataControllerRoutineSourceTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @MockBean private AuditLogService auditLogService;
    @MockBean private MetadataService metadataService;
    @MockBean private DatabaseObjectMetadataService databaseObjectMetadataService;
    @MockBean private RoutineParameterMetadataService routineParameterMetadataService;
    @MockBean private RoutineSourceService routineSourceService;
    @MockBean private DdlExportService ddlExportService;
    @MockBean private DataDictionaryService dataDictionaryService;
    @MockBean private ToolUsageRecordService toolUsageRecordService;
    @MockBean private CacheManager cacheManager;
    @MockBean private DynamicDataSource dynamicDataSource;
    @MockBean private com.magicsqlai.service.CassandraSystemSchemaMetadataRouteService cassandraMetadataRouteService;

    @Test
    void getRoutineSourceReturnsEditableStateAndReason() throws Exception {
        when(routineSourceService.getSource(7L, "Sales DB", "dbo", "procedure", "p_sync", null))
                .thenReturn(RoutineSourceVO.builder()
                        .source("")
                        .editable(false)
                        .readOnlyReason("SQL Server 模块已加密")
                        .dbType("SQLSERVER")
                        .build());

        mockMvc.perform(get("/api/metadata/routine-source")
                        .param("dataSourceId", "7")
                        .param("databaseName", "Sales DB")
                        .param("schemaName", "dbo")
                        .param("objectKind", "procedure")
                        .param("objectName", "p_sync"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.editable").value(false))
                .andExpect(jsonPath("$.data.readOnlyReason").value("SQL Server 模块已加密"))
                .andExpect(jsonPath("$.data.dbType").value("SQLSERVER"));
    }

    @Test
    void getRoutineSourcePassesArgSignatureForPostgresOverloads() throws Exception {
        when(routineSourceService.getSource(9L, "shop", "public", "function", "calc", "integer, text"))
                .thenReturn(RoutineSourceVO.builder()
                        .source("CREATE OR REPLACE FUNCTION calc(integer, text) ...")
                        .editable(false)
                        .readOnlyReason("PostgreSQL 存储过程/函数源码为只读")
                        .dbType("POSTGRESQL")
                        .build());

        mockMvc.perform(get("/api/metadata/routine-source")
                        .param("dataSourceId", "9")
                        .param("databaseName", "shop")
                        .param("schemaName", "public")
                        .param("objectKind", "function")
                        .param("objectName", "calc")
                        .param("argSignature", "integer, text"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.source")
                        .value("CREATE OR REPLACE FUNCTION calc(integer, text) ..."))
                .andExpect(jsonPath("$.data.editable").value(false))
                .andExpect(jsonPath("$.data.dbType").value("POSTGRESQL"));

        verify(routineSourceService).getSource(9L, "shop", "public", "function", "calc", "integer, text");
    }

    @Test
    void previewReturnsTheExactExecutableSql() throws Exception {
        RoutineSourceSaveDTO request = request("CREATE PROCEDURE p AS SELECT 1");
        when(routineSourceService.previewSource(any(RoutineSourceSaveDTO.class)))
                .thenReturn("CREATE OR REPLACE PROCEDURE p AS SELECT 1");

        mockMvc.perform(post("/api/metadata/routine-source/preview")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(request)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value("CREATE OR REPLACE PROCEDURE p AS SELECT 1"));
    }

    @Test
    void saveReturnsRereadSourceAndVerificationFlag() throws Exception {
        RoutineSourceSaveDTO request = request("CREATE PROCEDURE p AS SELECT 1");
        when(routineSourceService.saveSource(any(RoutineSourceSaveDTO.class)))
                .thenReturn(RoutineSourceSaveVO.builder()
                        .source("CREATE OR ALTER PROCEDURE p AS SELECT 1\nGO\n")
                        .verified(true)
                        .build());

        mockMvc.perform(put("/api/metadata/routine-source")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(request)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.verified").value(true))
                .andExpect(jsonPath("$.data.source").value("CREATE OR ALTER PROCEDURE p AS SELECT 1\nGO\n"));

        verify(routineSourceService).saveSource(any(RoutineSourceSaveDTO.class));
    }

    private RoutineSourceSaveDTO request(String source) {
        RoutineSourceSaveDTO request = new RoutineSourceSaveDTO();
        request.setDataSourceId(7L);
        request.setDatabaseName("Sales DB");
        request.setSchemaName("dbo");
        request.setObjectKind("procedure");
        request.setObjectName("p_sync");
        request.setSource(source);
        return request;
    }
}
