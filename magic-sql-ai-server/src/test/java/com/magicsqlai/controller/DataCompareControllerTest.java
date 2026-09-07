package com.magicsqlai.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.dto.DataCompareDTO;
import com.magicsqlai.dto.DataCompareScriptDTO;
import com.magicsqlai.dto.SyncExecuteDTO;
import com.magicsqlai.service.DataCompareService;
import com.magicsqlai.service.SyncService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.DataCompareResultVO;
import com.magicsqlai.vo.SyncExecuteResultVO;
import com.magicsqlai.vo.SyncScriptResultVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class DataCompareControllerTest {

    private DataCompareService dataCompareService;
    private SyncService syncService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() throws Exception {
        dataCompareService = mock(DataCompareService.class);
        syncService = mock(SyncService.class);
        ToolUsageRecordService usageRecordService = mock(ToolUsageRecordService.class);
        when(dataCompareService.compareData(any())).thenReturn(new DataCompareResultVO());
        when(dataCompareService.generateDataSyncScripts(any())).thenReturn(new SyncScriptResultVO());
        when(syncService.executeSyncScripts(any())).thenReturn(new SyncExecuteResultVO());
        mockMvc = MockMvcBuilders.standaloneSetup(
                new DataCompareController(dataCompareService, syncService, usageRecordService)).build();
    }

    @Test
    void comparePassesIndependentSourceAndTargetSchemas() throws Exception {
        mockMvc.perform(post("/api/data-compare/compare")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "sourceDataSourceId": 1,
                                  "sourceDatabaseName": "source_db",
                                  "sourceSchemaName": "source_schema",
                                  "targetDataSourceId": 2,
                                  "targetDatabaseName": "target_db",
                                  "targetSchemaName": "target_schema",
                                  "tableName": "orders"
                                }
                                """))
                .andExpect(status().isOk());

        ArgumentCaptor<DataCompareDTO> captor = ArgumentCaptor.forClass(DataCompareDTO.class);
        verify(dataCompareService).compareData(captor.capture());
        assertEquals("source_schema", captor.getValue().getSourceSchemaName());
        assertEquals("target_schema", captor.getValue().getTargetSchemaName());
    }

    @Test
    void scriptsAndExecutePassTargetSchema() throws Exception {
        mockMvc.perform(post("/api/data-compare/scripts")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "sourceDataSourceId": 1,
                                  "sourceSchemaName": "source_schema",
                                  "targetDataSourceId": 2,
                                  "targetSchemaName": "target_schema",
                                  "tableName": "orders",
                                  "selectedDiffs": [{"diffType":"DELETED","pkValues":{"id":1}}]
                                }
                                """))
                .andExpect(status().isOk());
        ArgumentCaptor<DataCompareScriptDTO> scriptCaptor = ArgumentCaptor.forClass(DataCompareScriptDTO.class);
        verify(dataCompareService).generateDataSyncScripts(scriptCaptor.capture());
        assertEquals("source_schema", scriptCaptor.getValue().getSourceSchemaName());
        assertEquals("target_schema", scriptCaptor.getValue().getTargetSchemaName());

        mockMvc.perform(post("/api/data-compare/execute")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(new ObjectMapper().writeValueAsString(new ExecutePayload(
                                2L, "target_db", "target_schema", List.of("DELETE FROM x")))))
                .andExpect(status().isOk());
        ArgumentCaptor<SyncExecuteDTO> executeCaptor = ArgumentCaptor.forClass(SyncExecuteDTO.class);
        verify(syncService).executeSyncScripts(executeCaptor.capture());
        assertEquals("target_schema", executeCaptor.getValue().getTargetSchemaName());
    }

    private record ExecutePayload(Long targetDataSourceId, String targetDatabaseName,
                                  String targetSchemaName, List<String> scripts) {}
}
