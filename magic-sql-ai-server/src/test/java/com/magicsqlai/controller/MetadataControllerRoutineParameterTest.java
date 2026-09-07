package com.magicsqlai.controller;

import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.service.AuditLogService;
import com.magicsqlai.service.DataDictionaryService;
import com.magicsqlai.service.DatabaseObjectMetadataService;
import com.magicsqlai.service.DdlExportService;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.service.RoutineParameterMetadataService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.RoutineParameterVO;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.cache.CacheManager;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import java.sql.SQLException;
import java.util.List;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * P0-C：/api/metadata/routine-parameters 契约。
 */
@WebMvcTest(MetadataController.class)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class MetadataControllerRoutineParameterTest {

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private AuditLogService auditLogService;

    @MockBean
    private MetadataService metadataService;

    @MockBean
    private DatabaseObjectMetadataService databaseObjectMetadataService;

    @MockBean
    private RoutineParameterMetadataService routineParameterMetadataService;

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
    @DisplayName("返回参数清单，含 mode / ordinal / defaultKnowledge")
    void getRoutineParameters_shouldReturnParameters() throws Exception {
        when(routineParameterMetadataService.getRoutineParameters(eq(7L), eq(null), eq("HR"), eq("ADD_EMP"), eq(null), eq(null), eq(null)))
                .thenReturn(List.of(
                        RoutineParameterVO.builder()
                                .name("P_ID").dataType("NUMBER").mode("IN").ordinal(1).defaultKnowledge("NO").build(),
                        RoutineParameterVO.builder()
                                .name("P_NAME").dataType("VARCHAR2").mode("IN").ordinal(2).defaultKnowledge("YES").build()
                ));

        mockMvc.perform(get("/api/metadata/routine-parameters")
                        .param("dataSourceId", "7")
                        .param("schemaName", "HR")
                        .param("routineName", "ADD_EMP"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.length()").value(2))
                .andExpect(jsonPath("$.data[0].name").value("P_ID"))
                .andExpect(jsonPath("$.data[0].mode").value("IN"))
                .andExpect(jsonPath("$.data[0].ordinal").value(1))
                .andExpect(jsonPath("$.data[1].defaultKnowledge").value("YES"));
    }

    @Test
    @DisplayName("packageName 原样下传给 Service")
    void getRoutineParameters_shouldPassPackageName() throws Exception {
        when(routineParameterMetadataService.getRoutineParameters(
                eq(7L), eq(null), eq("HR"), eq("ADD_EMP"), eq("EMP_PKG"), eq(3), eq("2")))
                .thenReturn(List.of());

        mockMvc.perform(get("/api/metadata/routine-parameters")
                        .param("dataSourceId", "7")
                        .param("schemaName", "HR")
                        .param("routineName", "ADD_EMP")
                        .param("packageName", "EMP_PKG")
                        .param("subprogramId", "3")
                        .param("overload", "2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(0));

        verify(routineParameterMetadataService)
                .getRoutineParameters(7L, null, "HR", "ADD_EMP", "EMP_PKG", 3, "2");
    }

    @Test
    @DisplayName("SQL Server databaseName 作为 catalog 下传")
    void getRoutineParameters_shouldPassDatabaseName() throws Exception {
        when(routineParameterMetadataService.getRoutineParameters(eq(9L), eq("SalesDb"), eq("dbo"), eq("usp_AddOrder"), eq(null), eq(null), eq(null)))
                .thenReturn(List.of(RoutineParameterVO.builder()
                        .name("@p_out").dataType("int").mode("INOUT").ordinal(1).defaultKnowledge("UNKNOWN").build()));

        mockMvc.perform(get("/api/metadata/routine-parameters")
                        .param("dataSourceId", "9")
                        .param("databaseName", "SalesDb")
                        .param("schemaName", "dbo")
                        .param("routineName", "usp_AddOrder"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].mode").value("INOUT"))
                .andExpect(jsonPath("$.data[0].defaultKnowledge").value("UNKNOWN"));
    }

    @Test
    @DisplayName("PostgreSQL 对象类型与 identity signature 下传给 Service")
    void getRoutineParameters_shouldPassPostgresIdentity() throws Exception {
        when(routineParameterMetadataService.getRoutineParameters(
                eq(12L), eq("application"), eq("audit"), eq("sync_orders"), eq(null), eq(null), eq(null),
                eq("function"), eq("integer, text")))
                .thenReturn(List.of());

        mockMvc.perform(get("/api/metadata/routine-parameters")
                        .param("dataSourceId", "12")
                        .param("databaseName", "application")
                        .param("schemaName", "audit")
                        .param("routineName", "sync_orders")
                        .param("objectKind", "function")
                        .param("argSignature", "integer, text"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(0));

        verify(routineParameterMetadataService).getRoutineParameters(
                12L, "application", "audit", "sync_orders", null, null, null,
                "function", "integer, text");
    }

    @Test
    @DisplayName("空结果返回空数组，不是错误")
    void getRoutineParameters_emptyIsNotError() throws Exception {
        when(routineParameterMetadataService.getRoutineParameters(eq(7L), eq(null), eq(null), eq("NOPE"), eq(null), eq(null), eq(null)))
                .thenReturn(List.of());

        mockMvc.perform(get("/api/metadata/routine-parameters")
                        .param("dataSourceId", "7")
                        .param("routineName", "NOPE"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.length()").value(0));
    }

    /**
     * 项目约定：GlobalExceptionHandler 统一返回 Result，HTTP 恒为 200，
     * 错误码在 body 的 code 里（前端 axios 拦截器依赖此约定剥壳）。
     * 因此这里断言 body.code=400，而不是 HTTP 400。
     */
    @Test
    @DisplayName("routineName 缺失返回 code=400，不打到 Service")
    void getRoutineParameters_missingRoutineName() throws Exception {
        mockMvc.perform(get("/api/metadata/routine-parameters")
                        .param("dataSourceId", "7"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value(
                        org.hamcrest.Matchers.containsString("routineName")));

        verifyNoInteractions(routineParameterMetadataService);
    }

    @Test
    @DisplayName("JDBC 异常走统一错误结构，且不回显连接信息")
    void getRoutineParameters_sqlExceptionUsesUnifiedError() throws Exception {
        when(routineParameterMetadataService.getRoutineParameters(eq(7L), eq(null), eq(null), eq("ADD_EMP"), eq(null), eq(null), eq(null)))
                .thenThrow(new SQLException("ORA-00942: table or view does not exist"));

        mockMvc.perform(get("/api/metadata/routine-parameters")
                        .param("dataSourceId", "7")
                        .param("routineName", "ADD_EMP"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("ORA-00942")))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("password"))));
    }
}
