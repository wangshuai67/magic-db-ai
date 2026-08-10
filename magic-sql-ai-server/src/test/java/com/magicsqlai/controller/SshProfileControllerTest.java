package com.magicsqlai.controller;

import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.service.SshProfileService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class SshProfileControllerTest {

    private SshProfileService sshProfileService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        sshProfileService = mock(SshProfileService.class);
        SshProfileController controller = new SshProfileController(sshProfileService);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    void getViaBasePathReturnsMethodNotSupportedContract() throws Exception {
        mockMvc.perform(get("/api/ssh-profile"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(405))
                .andExpect(jsonPath("$.message").value("不支持的请求方法: GET"));

        verifyNoInteractions(sshProfileService);
    }

    @Test
    void listViaListSuffixReturns200() throws Exception {
        when(sshProfileService.listAll()).thenReturn(List.of());

        mockMvc.perform(get("/api/ssh-profile/list"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data").isArray());

        verify(sshProfileService).listAll();
    }
}
