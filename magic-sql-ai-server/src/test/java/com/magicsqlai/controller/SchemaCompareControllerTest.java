package com.magicsqlai.controller;

import com.magicsqlai.service.SchemaCompareService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.SchemaCompareResultVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class SchemaCompareControllerTest {

    private SchemaCompareService schemaCompareService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() throws Exception {
        schemaCompareService = mock(SchemaCompareService.class);
        when(schemaCompareService.compare(anyLong(), any(), any(), anyLong(), any(), any()))
                .thenReturn(new SchemaCompareResultVO());
        mockMvc = MockMvcBuilders.standaloneSetup(new SchemaCompareController(
                schemaCompareService, mock(ToolUsageRecordService.class))).build();
    }

    @Test
    void comparePassesIndependentSourceAndTargetSchemas() throws Exception {
        mockMvc.perform(post("/api/schema-compare")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "sourceDataSourceId": 1,
                                  "sourceDatabaseName": "source_db",
                                  "sourceSchemaName": "Source Schema",
                                  "targetDataSourceId": 2,
                                  "targetDatabaseName": "target_db",
                                  "targetSchemaName": "Target Schema"
                                }
                                """))
                .andExpect(status().isOk());

        verify(schemaCompareService).compare(
                1L, "source_db", "Source Schema",
                2L, "target_db", "Target Schema");
    }
}
