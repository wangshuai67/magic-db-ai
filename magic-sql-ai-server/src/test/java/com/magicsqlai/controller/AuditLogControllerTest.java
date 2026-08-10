package com.magicsqlai.controller;

import com.magicsqlai.dto.AuditLogQueryDTO;
import com.magicsqlai.entity.AuditLog;
import com.magicsqlai.service.AuditLogService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(AuditLogController.class)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class AuditLogControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private AuditLogService auditLogService;

    @Test
    void query_shouldReturnLogs() throws Exception {
        AuditLog log = new AuditLog();
        log.setId(1L);
        log.setOperation("LOGIN");
        when(auditLogService.query(any(AuditLogQueryDTO.class))).thenReturn(List.of(log));

        mockMvc.perform(post("/api/audit/query")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"page\":1,\"pageSize\":20}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data[0].operation").value("LOGIN"));
    }

    @Test
    void count_shouldReturnTotal() throws Exception {
        when(auditLogService.count(any(AuditLogQueryDTO.class))).thenReturn(42L);

        mockMvc.perform(post("/api/audit/count")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(42));
    }

    @Test
    void delete_shouldSucceed() throws Exception {
        mockMvc.perform(post("/api/audit/delete")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("[1,2,3]"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
    }
}
