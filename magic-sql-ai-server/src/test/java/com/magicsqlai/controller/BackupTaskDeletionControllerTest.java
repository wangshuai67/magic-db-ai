package com.magicsqlai.controller;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.service.BackupService;
import com.magicsqlai.service.ToolUsageRecordService;
import com.magicsqlai.vo.BackupTaskVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class BackupTaskDeletionControllerTest {

    private BackupService backupService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        backupService = mock(BackupService.class);
        BackupController controller = new BackupController(
                backupService,
                mock(ToolUsageRecordService.class));
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    void deleteTask_routesTaskIdToBackupService() throws Exception {
        mockMvc.perform(delete("/api/backup/tasks/task-123"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));

        verify(backupService).deleteTask("task-123");
    }

    @Test
    void getTask_returnsBusiness404WhenTaskDoesNotExist() throws Exception {
        when(backupService.getTask("missing-task"))
                .thenThrow(new BusinessException(404, "备份任务不存在: missing-task"));

        mockMvc.perform(get("/api/backup/tasks/missing-task"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(404))
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.message").value("备份任务不存在: missing-task"))
                .andExpect(jsonPath("$.data").doesNotExist());

        verify(backupService).getTask("missing-task");
    }

    @Test
    void getTask_returnsExistingTaskSnapshot() throws Exception {
        when(backupService.getTask("existing-task")).thenReturn(BackupTaskVO.builder()
                .taskId("existing-task")
                .status("COMPLETED")
                .build());

        mockMvc.perform(get("/api/backup/tasks/existing-task"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.taskId").value("existing-task"))
                .andExpect(jsonPath("$.data.status").value("COMPLETED"));

        verify(backupService).getTask("existing-task");
    }
}
