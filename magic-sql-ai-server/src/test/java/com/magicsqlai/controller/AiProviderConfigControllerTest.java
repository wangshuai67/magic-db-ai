package com.magicsqlai.controller;

import com.magicsqlai.dto.AiProviderConfigDTO;
import com.magicsqlai.dto.ProviderModelsQueryDTO;
import com.magicsqlai.service.AiProviderConfigService;
import com.magicsqlai.service.AuditLogService;
import com.magicsqlai.vo.AiProviderConfigVO;
import com.magicsqlai.vo.AiProviderPresetVO;
import com.magicsqlai.vo.ProviderListVO;
import com.magicsqlai.vo.ProviderModelsVO;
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
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(AiProviderConfigController.class)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class AiProviderConfigControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private AiProviderConfigService aiProviderConfigService;

    @MockBean
    private AuditLogService auditLogService;

    @Test
    void listEnabled_shouldReturnProviders() throws Exception {
        AiProviderConfigVO vo = new AiProviderConfigVO();
        vo.setId(1L);
        vo.setProviderName("deepseek");
        when(aiProviderConfigService.listEnabled()).thenReturn(List.of(vo));

        mockMvc.perform(get("/api/ai/provider-configs"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].providerName").value("deepseek"));
    }

    @Test
    void saveOrUpdate_shouldSucceed() throws Exception {
        doNothing().when(aiProviderConfigService).saveOrUpdateProvider(any(AiProviderConfigDTO.class));

        mockMvc.perform(post("/api/ai/provider-configs")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"providerName\":\"deepseek\",\"apiKey\":\"sk-test\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
    }

    @Test
    void delete_shouldSucceed() throws Exception {
        doNothing().when(aiProviderConfigService).deleteProvider(1L);

        mockMvc.perform(delete("/api/ai/provider-configs/1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
    }

    @Test
    void templates_shouldReturnTemplates() throws Exception {
        ProviderListVO template = new ProviderListVO();
        template.setProviderKey("openai");
        when(aiProviderConfigService.listTemplates()).thenReturn(List.of(template));

        mockMvc.perform(get("/api/ai/provider-configs/templates"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].providerKey").value("openai"));
    }

    @Test
    void setDefault_shouldSucceed() throws Exception {
        doNothing().when(aiProviderConfigService).setDefaultProvider(1L);

        mockMvc.perform(post("/api/ai/provider-configs/1/default"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200));
    }

    @Test
    void test_shouldReturnMessage() throws Exception {
        when(aiProviderConfigService.testProvider(1L)).thenReturn("ok");

        mockMvc.perform(post("/api/ai/provider-configs/1/test"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value("ok"));
    }

    @Test
    void models_shouldReturnModelsWithSource() throws Exception {
        ProviderModelsVO vo = new ProviderModelsVO();
        vo.setProviderKey("deepseek");
        vo.setModels(List.of("deepseek-chat", "deepseek-reasoner"));
        vo.setSource("remote");
        vo.setMessage("已从供应商获取 2 个模型");
        when(aiProviderConfigService.listModels(any(ProviderModelsQueryDTO.class))).thenReturn(vo);

        mockMvc.perform(post("/api/ai/provider-configs/models")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"providerKey\":\"deepseek\",\"apiKey\":\"sk-test\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.source").value("remote"))
                .andExpect(jsonPath("$.data.models[0]").value("deepseek-chat"));
    }

    @Test
    void presets_shouldReturnCatalog() throws Exception {
        AiProviderPresetVO preset = new AiProviderPresetVO();
        preset.setProviderKey("gemini");
        preset.setDefaultModel("gemini-2.5-flash");
        preset.setSupportsModelListing(true);
        when(aiProviderConfigService.listPresets()).thenReturn(List.of(preset));

        mockMvc.perform(get("/api/ai/provider-configs/presets"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].providerKey").value("gemini"))
                .andExpect(jsonPath("$.data[0].defaultModel").value("gemini-2.5-flash"))
                .andExpect(jsonPath("$.data[0].supportsModelListing").value(true));
    }
}
