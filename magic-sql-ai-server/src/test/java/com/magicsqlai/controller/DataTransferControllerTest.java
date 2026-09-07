package com.magicsqlai.controller;

import com.magicsqlai.dto.DataTransferDTO;
import com.magicsqlai.service.DataTransferService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.DataMigrationPrecheckVO;
import com.magicsqlai.vo.DataTransferPreviewVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class DataTransferControllerTest {

    private static final String REQUEST_JSON = """
            {
              "sourceDataSourceId": 1,
              "sourceDatabaseName": "source_db",
              "sourceSchemaName": "source_schema",
              "targetDataSourceId": 2,
              "targetDatabaseName": "target_db",
              "targetSchemaName": "target_schema",
              "tables": []
            }
            """;

    private DataTransferService service;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        service = mock(DataTransferService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(
                new DataTransferController(service, mock(ToolUsageRecordService.class))).build();
    }

    @Test
    void migrationPrecheckBindsIndependentSchemas() throws Exception {
        DataMigrationPrecheckVO result = new DataMigrationPrecheckVO();
        result.setStatus("OK");
        when(service.precheckMigration(any(DataTransferDTO.class))).thenReturn(result);

        mockMvc.perform(post("/api/data-transfer/migration-precheck")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(REQUEST_JSON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        assertSchemasCapturedForPrecheck();
    }

    @Test
    void previewBindsIndependentSchemas() throws Exception {
        when(service.previewTransfer(any(DataTransferDTO.class))).thenReturn(new DataTransferPreviewVO());

        mockMvc.perform(post("/api/data-transfer/preview")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(REQUEST_JSON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        ArgumentCaptor<DataTransferDTO> captor = ArgumentCaptor.forClass(DataTransferDTO.class);
        verify(service).previewTransfer(captor.capture());
        assertSchemas(captor.getValue());
    }

    @Test
    void executeBindsIndependentSchemas() throws Exception {
        when(service.executeTransferAsync(any(DataTransferDTO.class))).thenReturn("task-1");

        mockMvc.perform(post("/api/data-transfer/execute")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(REQUEST_JSON))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.taskId").value("task-1"));

        ArgumentCaptor<DataTransferDTO> captor = ArgumentCaptor.forClass(DataTransferDTO.class);
        verify(service).executeTransferAsync(captor.capture());
        assertSchemas(captor.getValue());
    }

    private void assertSchemasCapturedForPrecheck() {
        ArgumentCaptor<DataTransferDTO> captor = ArgumentCaptor.forClass(DataTransferDTO.class);
        verify(service).precheckMigration(captor.capture());
        assertSchemas(captor.getValue());
    }

    private void assertSchemas(DataTransferDTO dto) {
        assertEquals("source_schema", dto.getSourceSchemaName());
        assertEquals("target_schema", dto.getTargetSchemaName());
    }
}
