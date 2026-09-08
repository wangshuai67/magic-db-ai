package com.magicsqlai.controller;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.service.AuditLogService;
import com.magicsqlai.service.DataGeneratorService;
import com.magicsqlai.service.ToolUsageRecordService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(DataGeneratorController.class)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class DataGeneratorControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private DataGeneratorService dataGeneratorService;

    @MockBean
    private ToolUsageRecordService toolUsageRecordService;

    @MockBean
    private AuditLogService auditLogService;

    @Test
    void deleteTask_shouldCallServiceAndReturnSuccess() throws Exception {
        doNothing().when(dataGeneratorService).deleteTask("T-1");

        mockMvc.perform(delete("/api/data-generator/tasks/T-1"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.code").value(200));

        verify(dataGeneratorService).deleteTask("T-1");
    }

    @Test
    void deleteTask_shouldExposeNotFoundBusinessCode() throws Exception {
        doThrow(new BusinessException(404, "Data generator task not found: missing"))
            .when(dataGeneratorService).deleteTask("missing");

        mockMvc.perform(delete("/api/data-generator/tasks/missing"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.code").value(404));
    }

    @Test
    void deleteTask_shouldExposeConflictBusinessCode() throws Exception {
        doThrow(new BusinessException(409, "Active data generator task cannot be deleted"))
            .when(dataGeneratorService).deleteTask("running");

        mockMvc.perform(delete("/api/data-generator/tasks/running"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.code").value(409));
    }
}
