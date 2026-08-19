package com.magicsqlai.controller;

import com.magicsqlai.dto.DriverDownloadConfigDTO;
import com.magicsqlai.service.AuditLogService;
import com.magicsqlai.service.DriverDownloadConfigService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import java.util.List;

import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(DriverDownloadConfigController.class)
@AutoConfigureMockMvc
class DriverDownloadConfigControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private DriverDownloadConfigService service;

    @MockBean
    private AuditLogService auditLogService;

    @Test
    void getReturnsResolvedConfigContract() throws Exception {
        when(service.getConfig()).thenReturn(new DriverDownloadConfigDTO(
                DriverDownloadConfigDTO.Mode.CHINA, null,
                List.of("https://cnb.example.invalid/maven", "https://repo.maven.apache.org/maven2"),
                "E:\\safe-driver-store"));

        mockMvc.perform(get("/api/drivers/download-config"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.mode").value("CHINA"))
                .andExpect(jsonPath("$.data.customUrl").value(nullValue()))
                .andExpect(jsonPath("$.data.resolvedRepositories[0]").value("https://cnb.example.invalid/maven"))
                .andExpect(jsonPath("$.data.storageDirectory").value("E:\\safe-driver-store"));
    }

    @Test
    void putPersistsModeAndCustomUrl() throws Exception {
        when(service.saveConfig(argThat(config -> config.getMode() == DriverDownloadConfigDTO.Mode.CUSTOM)))
                .thenReturn(new DriverDownloadConfigDTO(
                        DriverDownloadConfigDTO.Mode.CUSTOM,
                        "https://packages.example.invalid/maven",
                        List.of("https://packages.example.invalid/maven"),
                        "drivers"));

        mockMvc.perform(put("/api/drivers/download-config")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"CUSTOM\",\"customUrl\":\"https://packages.example.invalid/maven\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.mode").value("CUSTOM"))
                .andExpect(jsonPath("$.data.customUrl").value("https://packages.example.invalid/maven"));

        verify(service).saveConfig(argThat(config ->
                config.getMode() == DriverDownloadConfigDTO.Mode.CUSTOM
                        && "https://packages.example.invalid/maven".equals(config.getCustomUrl())));
    }
}
