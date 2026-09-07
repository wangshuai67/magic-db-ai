package com.magicsqlai.controller;

import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.service.AuditLogService;
import com.magicsqlai.service.DataDictionaryService;
import com.magicsqlai.service.DatabaseObjectMetadataService;
import com.magicsqlai.service.DdlExportService;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.DbObjectInfoVO;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.cache.CacheManager;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * P0-A：新增 /api/metadata/objects 契约，以及旧 /functions、/procedures 契约不变。
 */
@WebMvcTest(MetadataController.class)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class MetadataControllerObjectTest {

    @Autowired
    private MockMvc mockMvc;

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
    @DisplayName("/objects 返回强类型对象，含 schema/valid/时间/注释")
    void getObjects_shouldReturnStronglyTypedObjects() throws Exception {
        when(databaseObjectMetadataService.getObjects(eq(7L), eq(null), eq("HR"), eq(null)))
                .thenReturn(List.of(
                        DbObjectInfoVO.builder()
                                .name("ORDER_PKG").objectType("package").schemaName("HR")
                                .signature("PACKAGE").valid(Boolean.TRUE)
                                .createdAt("2026-01-02T03:04:05").updatedAt("2026-02-03T04:05:06")
                                .editable(Boolean.TRUE)
                                .build(),
                        DbObjectInfoVO.builder()
                                .name("ORDER_PKG").objectType("package_body").schemaName("HR")
                                .signature("PACKAGE BODY").valid(Boolean.FALSE)
                                .build()));

        mockMvc.perform(get("/api/metadata/objects")
                        .param("dataSourceId", "7")
                        .param("schemaName", "HR"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.length()").value(2))
                .andExpect(jsonPath("$.data[0].name").value("ORDER_PKG"))
                .andExpect(jsonPath("$.data[0].objectType").value("package"))
                .andExpect(jsonPath("$.data[0].schemaName").value("HR"))
                .andExpect(jsonPath("$.data[0].valid").value(true))
                .andExpect(jsonPath("$.data[0].createdAt").value("2026-01-02T03:04:05"))
                .andExpect(jsonPath("$.data[0].updatedAt").value("2026-02-03T04:05:06"))
                .andExpect(jsonPath("$.data[0].editable").value(true))
                .andExpect(jsonPath("$.data[1].objectType").value("package_body"))
                .andExpect(jsonPath("$.data[1].valid").value(false));

        verify(databaseObjectMetadataService).getObjects(7L, null, "HR", null);
    }

    @Test
    @DisplayName("/objects 透传 databaseName 与 objectKind 过滤条件")
    void getObjects_shouldPassFilters() throws Exception {
        when(databaseObjectMetadataService.getObjects(eq(9L), eq("SalesDb"), eq("dbo"), eq("procedure")))
                .thenReturn(List.of(DbObjectInfoVO.builder()
                        .name("usp_sync").objectType("procedure").schemaName("dbo")
                        .signature("PC").editable(Boolean.FALSE)
                        .build()));

        mockMvc.perform(get("/api/metadata/objects")
                        .param("dataSourceId", "9")
                        .param("databaseName", "SalesDb")
                        .param("schemaName", "dbo")
                        .param("objectKind", "procedure"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].signature").value("PC"))
                .andExpect(jsonPath("$.data[0].editable").value(false));

        verify(databaseObjectMetadataService).getObjects(9L, "SalesDb", "dbo", "procedure");
    }

    @Test
    @DisplayName("旧 /functions 与 /procedures 仍返回字符串数组，契约不变")
    void legacyEndpoints_shouldKeepStringListContract() throws Exception {
        when(metadataService.getFunctions(eq(7L), eq("db1"), eq("dbo"))).thenReturn(List.of("fn_a", "fn_b"));
        when(metadataService.getProcedures(eq(7L), eq("db1"), eq("dbo"))).thenReturn(List.of("usp_a"));

        mockMvc.perform(get("/api/metadata/functions")
                        .param("dataSourceId", "7").param("databaseName", "db1").param("schemaName", "dbo"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0]").value("fn_a"))
                .andExpect(jsonPath("$.data[1]").value("fn_b"));

        mockMvc.perform(get("/api/metadata/procedures")
                        .param("dataSourceId", "7").param("databaseName", "db1").param("schemaName", "dbo"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0]").value("usp_a"));
    }

    // ==================== P1-D：/package-members ====================

    @Test
    @DisplayName("/package-members 返回带 subprogramId + overload + signature 的成员")
    void getPackageMembers_shouldReturnOverloadIdentity() throws Exception {
        when(databaseObjectMetadataService.getPackageMembers(eq(7L), eq(null), eq("HR"), eq("ORDER_PKG")))
                .thenReturn(List.of(
                        DbObjectInfoVO.builder()
                                .name("CREATE_ORDER").objectType("procedure").schemaName("HR")
                                .packageName("ORDER_PKG").subprogramId(2).overload("1")
                                .signature("(NUMBER, VARCHAR2)").editable(Boolean.FALSE)
                                .build(),
                        DbObjectInfoVO.builder()
                                .name("CREATE_ORDER").objectType("procedure").schemaName("HR")
                                .packageName("ORDER_PKG").subprogramId(3).overload("2")
                                .signature("(NUMBER)").editable(Boolean.FALSE)
                                .build(),
                        DbObjectInfoVO.builder()
                                .name("GET_TOTAL").objectType("function").schemaName("HR")
                                .packageName("ORDER_PKG").subprogramId(4)
                                .signature("(NUMBER) RETURN NUMBER").editable(Boolean.FALSE)
                                .build()));

        mockMvc.perform(get("/api/metadata/package-members")
                        .param("dataSourceId", "7")
                        .param("schemaName", "HR")
                        .param("packageName", "ORDER_PKG"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.length()").value(3))
                .andExpect(jsonPath("$.data[0].name").value("CREATE_ORDER"))
                .andExpect(jsonPath("$.data[0].packageName").value("ORDER_PKG"))
                .andExpect(jsonPath("$.data[0].subprogramId").value(2))
                .andExpect(jsonPath("$.data[0].overload").value("1"))
                .andExpect(jsonPath("$.data[0].signature").value("(NUMBER, VARCHAR2)"))
                // 同名重载必须靠 subprogramId 区分，不能只看 name
                .andExpect(jsonPath("$.data[1].name").value("CREATE_ORDER"))
                .andExpect(jsonPath("$.data[1].subprogramId").value(3))
                .andExpect(jsonPath("$.data[1].overload").value("2"))
                .andExpect(jsonPath("$.data[2].objectType").value("function"))
                .andExpect(jsonPath("$.data[2].signature").value("(NUMBER) RETURN NUMBER"));

        verify(databaseObjectMetadataService).getPackageMembers(7L, null, "HR", "ORDER_PKG");
    }

    @Test
    @DisplayName("/package-members 非 Oracle 数据源返回空数组，不是错误")
    void getPackageMembers_nonOracleReturnsEmptyArray() throws Exception {
        when(databaseObjectMetadataService.getPackageMembers(eq(9L), eq("SalesDb"), eq("dbo"), eq("ANY")))
                .thenReturn(List.of());

        mockMvc.perform(get("/api/metadata/package-members")
                        .param("dataSourceId", "9")
                        .param("databaseName", "SalesDb")
                        .param("schemaName", "dbo")
                        .param("packageName", "ANY"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.length()").value(0));
    }

    /**
     * 项目约定：错误码在 Result.code 里，HTTP 恒为 200（前端 axios 拦截器依赖此约定）。
     */
    @Test
    @DisplayName("/package-members 缺 packageName 返回 code=400，不打到 Service")
    void getPackageMembers_missingPackageName() throws Exception {
        mockMvc.perform(get("/api/metadata/package-members")
                        .param("dataSourceId", "7"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value(
                        org.hamcrest.Matchers.containsString("packageName")));

        org.mockito.Mockito.verify(databaseObjectMetadataService, org.mockito.Mockito.never())
                .getPackageMembers(org.mockito.ArgumentMatchers.anyLong(),
                        org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any(),
                        org.mockito.ArgumentMatchers.any());
    }
}
