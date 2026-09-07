package com.magicsqlai.controller;

import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.dto.MigrationExecuteDTO;
import com.magicsqlai.service.MigrationExecuteService;
import com.magicsqlai.service.MigrationValidationService;
import com.magicsqlai.vo.MigrationExecuteResultVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * 迁移执行与校验的请求绑定、业务响应和服务交互契约。
 */
class MigrationExecuteControllerTest {

    private MigrationExecuteService executeService;
    private MigrationValidationService validationService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        executeService = mock(MigrationExecuteService.class);
        validationService = mock(MigrationValidationService.class);
        MigrationExecuteController controller = new MigrationExecuteController(executeService, validationService);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    void executeReturnsCompleteBusinessPayloadAndPassesEveryRequestOption() throws Exception {
        MigrationExecuteResultVO serviceResult = MigrationExecuteResultVO.builder()
                .phase("FAILED")
                .totalTables(2)
                .completedTables(1)
                .currentTable("orders")
                .currentTableTotalRows(20L)
                .currentTableMigratedRows(7L)
                .overallProgress(50)
                .successTables(List.of("users"))
                .failedTables(List.of(MigrationExecuteResultVO.FailedTable.builder()
                        .tableName("orders")
                        .phase("DATA")
                        .reason("duplicate key")
                        .build()))
                .resumeTable("orders")
                .resumeOffset(7L)
                .logs(List.of("users complete", "orders failed"))
                .build();
        when(executeService.execute(any())).thenReturn(serviceResult);

        mockMvc.perform(post("/api/migration/execute")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "sourceConnectionId": 11,
                                  "sourceDatabase": "source_db",
                                  "sourceSchema": "Source \\\"Odd\\\"",
                                  "targetConnectionId": 22,
                                  "targetDatabase": "target_db",
                                  "targetSchema": "Target \\\"Odd\\\"",
                                  "targetVersion": "8.0.36",
                                  "tables": ["users", "orders"],
                                  "migrateStructure": true,
                                  "migrateData": true,
                                  "migrateIndexes": true,
                                  "migrateForeignKeys": false,
                                  "batchSize": 250,
                                  "resumeFromTable": "orders",
                                  "resumeFromOffset": 7,
                                  "sequenceStrategy": "MANUAL",
                                  "sequenceMappings": {"orders.id": "orders_seq"},
                                  "conflictStrategy": "SKIP"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value("success"))
                .andExpect(jsonPath("$.data.phase").value("FAILED"))
                .andExpect(jsonPath("$.data.totalTables").value(2))
                .andExpect(jsonPath("$.data.completedTables").value(1))
                .andExpect(jsonPath("$.data.currentTable").value("orders"))
                .andExpect(jsonPath("$.data.currentTableTotalRows").value(20))
                .andExpect(jsonPath("$.data.currentTableMigratedRows").value(7))
                .andExpect(jsonPath("$.data.overallProgress").value(50))
                .andExpect(jsonPath("$.data.successTables[0]").value("users"))
                .andExpect(jsonPath("$.data.failedTables[0].tableName").value("orders"))
                .andExpect(jsonPath("$.data.failedTables[0].phase").value("DATA"))
                .andExpect(jsonPath("$.data.failedTables[0].reason").value("duplicate key"))
                .andExpect(jsonPath("$.data.resumeTable").value("orders"))
                .andExpect(jsonPath("$.data.resumeOffset").value(7))
                .andExpect(jsonPath("$.data.logs[1]").value("orders failed"));

        ArgumentCaptor<MigrationExecuteDTO> captor = ArgumentCaptor.forClass(MigrationExecuteDTO.class);
        verify(executeService).execute(captor.capture());
        MigrationExecuteDTO dto = captor.getValue();
        assertAll(
                () -> assertEquals(11L, dto.getSourceConnectionId()),
                () -> assertEquals("source_db", dto.getSourceDatabase()),
                () -> assertEquals("Source \"Odd\"", dto.getSourceSchema()),
                () -> assertEquals(22L, dto.getTargetConnectionId()),
                () -> assertEquals("target_db", dto.getTargetDatabase()),
                () -> assertEquals("Target \"Odd\"", dto.getTargetSchema()),
                () -> assertEquals("8.0.36", dto.getTargetVersion()),
                () -> assertEquals(List.of("users", "orders"), dto.getTables()),
                () -> assertTrue(dto.getMigrateStructure()),
                () -> assertTrue(dto.getMigrateData()),
                () -> assertTrue(dto.getMigrateIndexes()),
                () -> assertFalse(dto.getMigrateForeignKeys()),
                () -> assertEquals(250, dto.getBatchSize()),
                () -> assertEquals("orders", dto.getResumeFromTable()),
                () -> assertEquals(7L, dto.getResumeFromOffset()),
                () -> assertEquals("MANUAL", dto.getSequenceStrategy()),
                () -> assertEquals("orders_seq", dto.getSequenceMappings().get("orders.id")),
                () -> assertEquals("SKIP", dto.getConflictStrategy())
        );
    }

    @Test
    void executeMissingSourceConnectionIdIsRejectedBeforeService() throws Exception {
        assertExecuteRejected(
                "{\"targetConnectionId\":2,\"tables\":[\"users\"],\"migrateStructure\":true}",
                "sourceConnectionId 不能为空");
    }

    @Test
    void executeMissingTargetConnectionIdIsRejectedBeforeService() throws Exception {
        assertExecuteRejected(
                "{\"sourceConnectionId\":1,\"tables\":[\"users\"],\"migrateStructure\":true}",
                "targetConnectionId 不能为空");
    }

    @Test
    void executeEmptyTablesIsRejectedBeforeService() throws Exception {
        assertExecuteRejected(
                "{\"sourceConnectionId\":1,\"targetConnectionId\":2,\"tables\":[],"
                        + "\"migrateStructure\":true}",
                "tables 不能为空");
    }

    @Test
    void executeWithoutStructureOrDataCurrentlyReturnsInternalCodeWithoutCallingService() throws Exception {
        mockMvc.perform(post("/api/migration/execute")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sourceConnectionId\":1,\"targetConnectionId\":2,\"tables\":[\"users\"],"
                                + "\"migrateStructure\":false,\"migrateData\":false}"))
                .andExpect(status().isOk())
                // Production defect: this parameter error uses Result.error(String), which assigns code 500.
                .andExpect(jsonPath("$.code").value(500))
                .andExpect(jsonPath("$.message").value("至少选择迁移结构或数据"));

        verify(executeService, never()).execute(any());
    }

    @Test
    void executeMalformedJsonReturnsBusinessErrorWithoutCallingService() throws Exception {
        mockMvc.perform(post("/api/migration/execute")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sourceConnectionId\":1,"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("请求体格式错误，请检查 JSON 格式"));

        verify(executeService, never()).execute(any());
    }

    @Test
    void executeMissingDataSourceReturnsBadRequestAndCallsServiceOnce() throws Exception {
        when(executeService.execute(any()))
                .thenThrow(new IllegalArgumentException("源数据源不存在: 99999"));

        mockMvc.perform(post("/api/migration/execute")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sourceConnectionId\":99999,\"targetConnectionId\":2,"
                                + "\"tables\":[\"users\"],\"migrateStructure\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("源数据源不存在: 99999"))
                .andExpect(jsonPath("$.data").doesNotExist());

        ArgumentCaptor<MigrationExecuteDTO> captor = ArgumentCaptor.forClass(MigrationExecuteDTO.class);
        verify(executeService, times(1)).execute(captor.capture());
        assertEquals(99999L, captor.getValue().getSourceConnectionId());
    }

    @Test
    void validateMissingDataSourceReturnsBadRequest() throws Exception {
        when(validationService.validate(any()))
                .thenThrow(new IllegalArgumentException("目标数据源不存在: 88888"));

        mockMvc.perform(post("/api/migration/validate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sourceConnectionId\":1,\"targetConnectionId\":88888,"
                                + "\"tables\":[\"users\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("目标数据源不存在: 88888"));

        verify(validationService, times(1)).validate(any());
    }

    @Test
    void unexpectedExecuteFailureRemainsInternalErrorAndHasNoData() throws Exception {
        when(executeService.execute(any())).thenThrow(new IllegalStateException("connection refused"));

        mockMvc.perform(post("/api/migration/execute")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sourceConnectionId\":1,\"targetConnectionId\":2,"
                                + "\"tables\":[\"users\"],\"migrateData\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(500))
                .andExpect(jsonPath("$.message").value("迁移执行失败: connection refused"))
                .andExpect(jsonPath("$.data").doesNotExist());

        verify(executeService, times(1)).execute(any());
    }

    private void assertExecuteRejected(String body, String message) throws Exception {
        mockMvc.perform(post("/api/migration/execute")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value(message));

        verify(executeService, never()).execute(any());
    }
}
