package com.magicsqlai.controller;

import com.magicsqlai.service.CassandraSystemSchemaMetadataRouteService;
import com.magicsqlai.service.DataDictionaryService;
import com.magicsqlai.service.DatabaseObjectMetadataService;
import com.magicsqlai.service.DdlExportService;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.service.RoutineParameterMetadataService;
import com.magicsqlai.service.RoutineSourceService;
import com.magicsqlai.service.ToolUsageRecordService;
import org.junit.jupiter.api.Test;
import org.springframework.cache.CacheManager;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class MetadataControllerPostgresDdlTest {

    @Test
    void objectDdlEndpointPreservesPostgresSchemaAndQuotedObjectName() throws Exception {
        DdlExportService ddlExportService = mock(DdlExportService.class);
        String ddl = "CREATE OR REPLACE VIEW \"Odd Schema\".\"View \"\"Name\" AS\nSELECT 1;\n";
        when(ddlExportService.exportObjectDdl(
                23L, "application", "Odd Schema", "view", "View \"Name", null))
                .thenReturn(ddl);

        MetadataController controller = new MetadataController(
                mock(MetadataService.class),
                mock(DatabaseObjectMetadataService.class),
                mock(RoutineParameterMetadataService.class),
                mock(RoutineSourceService.class),
                ddlExportService,
                mock(DataDictionaryService.class),
                mock(ToolUsageRecordService.class),
                mock(CacheManager.class),
                mock(CassandraSystemSchemaMetadataRouteService.class));
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(controller).build();

        mockMvc.perform(get("/api/metadata/ddl/object")
                        .param("dataSourceId", "23")
                        .param("databaseName", "application")
                        .param("schemaName", "Odd Schema")
                        .param("objectKind", "view")
                        .param("objectName", "View \"Name"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(ddl));

        verify(ddlExportService).exportObjectDdl(
                23L, "application", "Odd Schema", "view", "View \"Name", null);
    }

    @Test
    void objectDdlEndpointPassesParentTableForPostgresTrigger() throws Exception {
        DdlExportService ddlExportService = mock(DdlExportService.class);
        String ddl = "CREATE TRIGGER trg_changed AFTER UPDATE ON audit.orders " +
                "FOR EACH ROW EXECUTE FUNCTION audit.changed();\n";
        when(ddlExportService.exportObjectDdl(
                23L, "application", "audit", "trigger", "trg_changed", "orders"))
                .thenReturn(ddl);
        MetadataController controller = new MetadataController(
                mock(MetadataService.class), mock(DatabaseObjectMetadataService.class),
                mock(RoutineParameterMetadataService.class), mock(RoutineSourceService.class),
                ddlExportService, mock(DataDictionaryService.class), mock(ToolUsageRecordService.class),
                mock(CacheManager.class), mock(CassandraSystemSchemaMetadataRouteService.class));
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(controller).build();

        mockMvc.perform(get("/api/metadata/ddl/object")
                        .param("dataSourceId", "23")
                        .param("databaseName", "application")
                        .param("schemaName", "audit")
                        .param("objectKind", "trigger")
                        .param("objectName", "trg_changed")
                        .param("parentTableName", "orders"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(ddl));

        verify(ddlExportService).exportObjectDdl(
                23L, "application", "audit", "trigger", "trg_changed", "orders");
    }
}
