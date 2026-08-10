package com.magicsqlai.controller;

import com.magicsqlai.dto.BatchImportDTO;
import com.magicsqlai.service.DataSourceBatchService;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.ImportService;
import com.magicsqlai.vo.ImportResultVO;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class DataSourceControllerBatchImportTest {

    @Test
    void shouldExposeBatchImportContract() throws Exception {
        ImportService importService = mock(ImportService.class);
        ImportResultVO result = new ImportResultVO();
        result.setSuccess(1);
        result.setFailed(0);
        result.setNames(List.of("dev-db"));
        result.setErrors(List.of());
        when(importService.importBatch(any(BatchImportDTO.class))).thenReturn(result);

        DataSourceController controller = new DataSourceController(
                mock(DataSourceService.class),
                mock(DataSourceBatchService.class),
                importService);
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(controller).build();

        mockMvc.perform(post("/api/datasource/import/batch")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "version": 1,
                                  "exportedAt": "2026-07-31T08:00:00.000Z",
                                  "source": "magic-sql-ai-client",
                                  "connections": [
                                    {
                                      "name": "dev-db",
                                      "dbType": "MYSQL",
                                      "databaseName": "demo",
                                      "environment": "DEV",
                                      "status": "online",
                                      "tags": ["core"],
                                      "group": "default",
                                      "favorite": true
                                    }
                                  ]
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.success").value(1))
                .andExpect(jsonPath("$.data.failed").value(0))
                .andExpect(jsonPath("$.data.names[0]").value("dev-db"));

        ArgumentCaptor<BatchImportDTO> captor = ArgumentCaptor.forClass(BatchImportDTO.class);
        verify(importService).importBatch(captor.capture());
        BatchImportDTO request = captor.getValue();
        assertEquals(1, request.getVersion());
        assertEquals("magic-sql-ai-client", request.getSource());
        assertEquals("DEV", request.getConnections().get(0).getEnvironment());
    }

    @Test
    void shouldReturnHttpSuccessWithPerItemErrorsForPartialImport() throws Exception {
        ImportService importService = mock(ImportService.class);
        ImportResultVO result = new ImportResultVO();
        result.setSuccess(1);
        result.setFailed(1);
        result.setNames(List.of("dev-db"));
        result.setErrors(List.of("duplicate: 连接名称已存在"));
        when(importService.importBatch(any(BatchImportDTO.class))).thenReturn(result);

        DataSourceController controller = new DataSourceController(
                mock(DataSourceService.class),
                mock(DataSourceBatchService.class),
                importService);
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(controller).build();

        mockMvc.perform(post("/api/datasource/import/batch")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "version": 1,
                                  "source": "json",
                                  "connections": [
                                    {"name": "dev-db", "dbType": "MYSQL"},
                                    {"name": "duplicate", "dbType": "MYSQL"}
                                  ]
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.success").value(1))
                .andExpect(jsonPath("$.data.failed").value(1))
                .andExpect(jsonPath("$.data.names[0]").value("dev-db"))
                .andExpect(jsonPath("$.data.errors[0]").value("duplicate: 连接名称已存在"));

        verify(importService).importBatch(any(BatchImportDTO.class));
    }
}
