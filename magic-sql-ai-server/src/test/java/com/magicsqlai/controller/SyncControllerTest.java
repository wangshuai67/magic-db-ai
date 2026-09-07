package com.magicsqlai.controller;

import com.magicsqlai.dto.SyncCompareDTO;
import com.magicsqlai.dto.SyncExecuteDTO;
import com.magicsqlai.dto.SyncScriptDTO;
import com.magicsqlai.service.SyncService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.SyncCompareResultVO;
import com.magicsqlai.vo.SyncExecuteResultVO;
import com.magicsqlai.vo.SyncScriptResultVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class SyncControllerTest {

    private SyncService syncService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() throws Exception {
        syncService = mock(SyncService.class);
        when(syncService.compareStructure(any())).thenReturn(new SyncCompareResultVO());
        when(syncService.generateSyncScripts(any())).thenReturn(new SyncScriptResultVO());
        when(syncService.executeSyncScripts(any())).thenReturn(new SyncExecuteResultVO());
        mockMvc = MockMvcBuilders.standaloneSetup(
                new SyncController(syncService, mock(ToolUsageRecordService.class))).build();
    }

    @Test
    void comparePassesIndependentSourceAndTargetSchemas() throws Exception {
        mockMvc.perform(post("/api/sync/compare")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "sourceDataSourceId": 1,
                                  "sourceDatabaseName": "source_db",
                                  "sourceSchemaName": "Source Schema",
                                  "targetDataSourceId": 2,
                                  "targetDatabaseName": "target_db",
                                  "targetSchemaName": "Target Schema",
                                  "tableNames": ["Same Table"]
                                }
                                """))
                .andExpect(status().isOk());

        ArgumentCaptor<SyncCompareDTO> captor = ArgumentCaptor.forClass(SyncCompareDTO.class);
        verify(syncService).compareStructure(captor.capture());
        assertEquals("Source Schema", captor.getValue().getSourceSchemaName());
        assertEquals("Target Schema", captor.getValue().getTargetSchemaName());
    }

    @Test
    void scriptsAndExecutePreserveTargetSchema() throws Exception {
        mockMvc.perform(post("/api/sync/scripts")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "sourceDataSourceId": 1,
                                  "sourceSchemaName": "Source Schema",
                                  "targetDataSourceId": 2,
                                  "targetSchemaName": "Target Schema",
                                  "tableNames": ["Same Table"]
                                }
                                """))
                .andExpect(status().isOk());

        ArgumentCaptor<SyncScriptDTO> scriptCaptor = ArgumentCaptor.forClass(SyncScriptDTO.class);
        verify(syncService).generateSyncScripts(scriptCaptor.capture());
        assertEquals("Source Schema", scriptCaptor.getValue().getSourceSchemaName());
        assertEquals("Target Schema", scriptCaptor.getValue().getTargetSchemaName());

        mockMvc.perform(post("/api/sync/execute")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "targetDataSourceId": 2,
                                  "targetDatabaseName": "target_db",
                                  "targetSchemaName": "Target Schema",
                                  "scripts": ["DROP TABLE target_table"]
                                }
                                """))
                .andExpect(status().isOk());

        ArgumentCaptor<SyncExecuteDTO> executeCaptor = ArgumentCaptor.forClass(SyncExecuteDTO.class);
        verify(syncService).executeSyncScripts(executeCaptor.capture());
        assertEquals("Target Schema", executeCaptor.getValue().getTargetSchemaName());
        assertEquals("DROP TABLE target_table", executeCaptor.getValue().getScripts().get(0));
    }
}
