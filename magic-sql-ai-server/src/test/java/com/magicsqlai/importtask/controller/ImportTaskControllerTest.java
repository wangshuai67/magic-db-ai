package com.magicsqlai.importtask.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.importtask.dto.ImportTaskCreateDTO;
import com.magicsqlai.importtask.dto.ImportTaskUploadDTO;
import com.magicsqlai.importtask.service.ImportTaskService;
import com.magicsqlai.importtask.vo.ImportTaskVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ImportTaskControllerTest {
    private ImportTaskService importTaskService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        importTaskService = mock(ImportTaskService.class);
        ImportTaskController controller = new ImportTaskController(importTaskService, new ObjectMapper());
        mockMvc = MockMvcBuilders.standaloneSetup(controller).build();
    }

    @Test
    void uploadAcceptsFrontendMultipartFileAndStringRequestContract() throws Exception {
        ImportTaskVO created = ImportTaskVO.builder()
                .taskId("task-upload-1")
                .taskType("IMPORT")
                .fileName("orders.csv")
                .status("PENDING")
                .totalUnits(1)
                .failedBatches(List.of())
                .build();
        when(importTaskService.uploadTask(org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(ImportTaskUploadDTO.class))).thenReturn(created);
        MockMultipartFile file = new MockMultipartFile(
                "file", "orders.csv", "text/csv", "id,name\n1,Alice\n".getBytes(StandardCharsets.UTF_8));
        String requestJson = """
                {"dataSourceId":7,"databaseName":"demo","schemaName":"public","tableName":"orders",
                 "fileName":"orders.csv","importType":"CSV","transactionMode":"PER_BATCH_BEST_EFFORT",
                 "batchSize":100}
                """;
        MockMultipartFile requestPart = new MockMultipartFile(
                "request", "", "application/json", requestJson.getBytes(StandardCharsets.UTF_8));

        mockMvc.perform(multipart("/api/import/tasks/upload").file(file).file(requestPart))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.taskId").value("task-upload-1"))
                .andExpect(jsonPath("$.data.fileName").value("orders.csv"));

        ArgumentCaptor<ImportTaskUploadDTO> requestCaptor = ArgumentCaptor.forClass(ImportTaskUploadDTO.class);
        verify(importTaskService).uploadTask(org.mockito.ArgumentMatchers.any(), requestCaptor.capture());
        assertEquals(7L, requestCaptor.getValue().getDataSourceId());
        assertEquals("public", requestCaptor.getValue().getSchemaName());
        assertEquals("orders", requestCaptor.getValue().getTableName());
        assertEquals("PER_BATCH_BEST_EFFORT", requestCaptor.getValue().getTransactionMode());
        assertEquals(100, requestCaptor.getValue().getBatchSize());
    }

    @Test
    void listEndpointReturnsTasksForRendererRecovery() throws Exception {
        ImportTaskVO active = ImportTaskVO.builder()
                .taskId("active-1")
                .taskType("IMPORT")
                .dataSourceId(7L)
                .status("RUNNING")
                .failedBatches(List.of())
                .build();
        when(importTaskService.listTasks(7L, 20)).thenReturn(List.of(active));

        mockMvc.perform(get("/api/import/tasks").param("dataSourceId", "7").param("limit", "20"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data[0].taskId").value("active-1"))
                .andExpect(jsonPath("$.data[0].status").value("RUNNING"));

        verify(importTaskService).listTasks(eq(7L), eq(20));
    }

    @Test
    void uploadRejectsRequestWithoutFilePart() throws Exception {
        MockMultipartFile requestPart = new MockMultipartFile(
                "request", "", "application/json", "{\"dataSourceId\":7}".getBytes(StandardCharsets.UTF_8));
        mockMvc.perform(multipart("/api/import/tasks/upload").file(requestPart))
                .andExpect(status().isBadRequest());
    }

    @Test
    void createTaskUsesValidatedJsonAndDelegatesRequestOnce() throws Exception {
        ImportTaskVO pending = task("import-task-1", "PENDING", true);
        when(importTaskService.createTask(any(ImportTaskCreateDTO.class))).thenReturn(pending);

        mockMvc.perform(post("/api/import/tasks")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "dataSourceId": 5,
                                  "databaseName": "sales",
                                  "schemaName": "public",
                                  "tableName": "orders",
                                  "fileName": "orders.csv",
                                  "importType": "CSV",
                                  "transactionMode": "PER_BATCH_BEST_EFFORT",
                                  "preludeSql": "DELETE FROM staging_orders",
                                  "batches": [
                                    {
                                      "index": 0,
                                      "sourceStartRow": 1,
                                      "sourceEndRow": 10,
                                      "rowCount": 10,
                                      "sql": "INSERT INTO orders(id) VALUES (1)"
                                    }
                                  ]
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value("success"))
                .andExpect(jsonPath("$.data.taskId").value("import-task-1"))
                .andExpect(jsonPath("$.data.taskType").value("IMPORT"))
                .andExpect(jsonPath("$.data.title").value("导入 orders.csv"))
                .andExpect(jsonPath("$.data.status").value("PENDING"))
                .andExpect(jsonPath("$.data.progress").value(0))
                .andExpect(jsonPath("$.data.cancelable").value(true));

        ArgumentCaptor<ImportTaskCreateDTO> requestCaptor = ArgumentCaptor.forClass(ImportTaskCreateDTO.class);
        verify(importTaskService).createTask(requestCaptor.capture());
        verifyNoMoreInteractions(importTaskService);
        ImportTaskCreateDTO delegated = requestCaptor.getValue();
        assertEquals(5L, delegated.getDataSourceId());
        assertEquals("sales", delegated.getDatabaseName());
        assertEquals("public", delegated.getSchemaName());
        assertEquals("orders", delegated.getTableName());
        assertEquals("orders.csv", delegated.getFileName());
        assertEquals("CSV", delegated.getImportType());
        assertEquals("PER_BATCH_BEST_EFFORT", delegated.getTransactionMode());
        assertEquals("DELETE FROM staging_orders", delegated.getPreludeSql());
        assertEquals(1, delegated.getBatches().size());
        assertEquals(0, delegated.getBatches().get(0).getIndex());
        assertEquals(1, delegated.getBatches().get(0).getSourceStartRow());
        assertEquals(10, delegated.getBatches().get(0).getSourceEndRow());
        assertEquals(10, delegated.getBatches().get(0).getRowCount());
        assertEquals("INSERT INTO orders(id) VALUES (1)", delegated.getBatches().get(0).getSql());
    }

    @Test
    void getTaskUsesRealRouteAndDelegatesTaskIdOnce() throws Exception {
        ImportTaskVO running = task("import-task-2", "RUNNING", true);
        running.setCurrentStep("正在导入第 2 批");
        running.setProgress(40);
        when(importTaskService.getTask("import-task-2")).thenReturn(running);

        mockMvc.perform(get("/api/import/tasks/import-task-2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value("success"))
                .andExpect(jsonPath("$.data.taskId").value("import-task-2"))
                .andExpect(jsonPath("$.data.status").value("RUNNING"))
                .andExpect(jsonPath("$.data.currentStep").value("正在导入第 2 批"))
                .andExpect(jsonPath("$.data.progress").value(40))
                .andExpect(jsonPath("$.data.cancelable").value(true));

        verify(importTaskService).getTask("import-task-2");
        verifyNoMoreInteractions(importTaskService);
    }

    @Test
    void cancelTaskUsesRealRouteAndDelegatesTaskIdOnce() throws Exception {
        ImportTaskVO canceling = task("import-task-3", "CANCELING", false);
        canceling.setCurrentStep("正在安全停止");
        when(importTaskService.cancelTask("import-task-3")).thenReturn(canceling);

        mockMvc.perform(post("/api/import/tasks/import-task-3/cancel"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value("success"))
                .andExpect(jsonPath("$.data.taskId").value("import-task-3"))
                .andExpect(jsonPath("$.data.status").value("CANCELING"))
                .andExpect(jsonPath("$.data.currentStep").value("正在安全停止"))
                .andExpect(jsonPath("$.data.cancelable").value(false));

        verify(importTaskService).cancelTask("import-task-3");
        verifyNoMoreInteractions(importTaskService);
    }

    @Test
    void retryFailedBatchesUsesRealRouteAndDelegatesTaskIdOnce() throws Exception {
        ImportTaskVO retry = task("import-task-4", "PENDING", true);
        retry.setRetryOfTaskId("import-task-3");
        retry.setTotalUnits(2);
        when(importTaskService.retryFailedBatches("import-task-3")).thenReturn(retry);

        mockMvc.perform(post("/api/import/tasks/import-task-3/retry-failed"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value("success"))
                .andExpect(jsonPath("$.data.taskId").value("import-task-4"))
                .andExpect(jsonPath("$.data.status").value("PENDING"))
                .andExpect(jsonPath("$.data.retryOfTaskId").value("import-task-3"))
                .andExpect(jsonPath("$.data.totalUnits").value(2))
                .andExpect(jsonPath("$.data.cancelable").value(true));

        verify(importTaskService).retryFailedBatches("import-task-3");
        verifyNoMoreInteractions(importTaskService);
    }

    private ImportTaskVO task(String taskId, String status, boolean cancelable) {
        return ImportTaskVO.builder()
                .taskId(taskId)
                .taskType("IMPORT")
                .title("导入 orders.csv")
                .fileName("orders.csv")
                .status(status)
                .progress(0)
                .cancelable(cancelable)
                .build();
    }
}
