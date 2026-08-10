package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.ProviderModelsQueryDTO;
import com.magicsqlai.entity.AiProviderConfig;
import com.magicsqlai.mapper.AiProviderConfigMapper;
import com.magicsqlai.vo.AiProviderPresetVO;
import com.magicsqlai.vo.ProviderModelsVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.headerDoesNotExist;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

/**
 * 覆盖 listModels 的在线获取与兜底分支，以及 listPresets 的目录映射。
 */
class AiProviderConfigServiceImplModelsTest {

    private AiProviderConfigMapper mapper;
    private RestTemplate restTemplate;
    private MockRestServiceServer server;
    private AiProviderConfigServiceImpl service;

    @BeforeEach
    void setUp() {
        mapper = mock(AiProviderConfigMapper.class);
        restTemplate = new RestTemplate();
        server = MockRestServiceServer.bindTo(restTemplate).build();
        service = new AiProviderConfigServiceImpl(mapper, restTemplate, new ObjectMapper());
    }

    @Test
    void parsesOpenAiStyleDataArrayAndSendsBearerToken() {
        server.expect(requestTo("https://api.deepseek.com/v1/models"))
                .andExpect(method(org.springframework.http.HttpMethod.GET))
                .andExpect(header("Authorization", "Bearer sk-live"))
                .andRespond(withSuccess("""
                        {"object":"list","data":[{"id":"deepseek-chat"},{"id":"deepseek-reasoner"}]}
                        """, MediaType.APPLICATION_JSON));

        ProviderModelsQueryDTO query = new ProviderModelsQueryDTO();
        query.setProviderKey("deepseek");
        query.setApiKey("sk-live");

        ProviderModelsVO vo = service.listModels(query);

        assertThat(vo.getSource()).isEqualTo("remote");
        assertThat(vo.getModels()).containsExactly("deepseek-chat", "deepseek-reasoner");
        assertThat(vo.getMessage()).contains("2");
        server.verify();
    }

    @Test
    void stripsModelsPrefixAndDedupesFromGeminiStyleResponse() {
        server.expect(requestTo("https://generativelanguage.googleapis.com/v1beta/openai/models"))
                .andRespond(withSuccess("""
                        {"models":[{"name":"models/gemini-2.5-flash"},
                                   {"name":"models/gemini-2.5-pro"},
                                   {"name":"gemini-2.5-pro"}]}
                        """, MediaType.APPLICATION_JSON));

        ProviderModelsQueryDTO query = new ProviderModelsQueryDTO();
        query.setProviderKey("gemini");
        query.setApiKey("gk-live");

        ProviderModelsVO vo = service.listModels(query);

        assertThat(vo.getSource()).isEqualTo("remote");
        assertThat(vo.getModels()).containsExactly("gemini-2.5-flash", "gemini-2.5-pro");
    }

    @Test
    void usesXApiKeyHeaderForAnthropic() {
        server.expect(requestTo("https://api.anthropic.com/v1/models"))
                .andExpect(header("x-api-key", "sk-ant"))
                .andExpect(header("anthropic-version", "2023-06-01"))
                .andExpect(headerDoesNotExist("Authorization"))
                .andRespond(withSuccess("""
                        {"data":[{"id":"claude-sonnet-5"}]}
                        """, MediaType.APPLICATION_JSON));

        ProviderModelsQueryDTO query = new ProviderModelsQueryDTO();
        query.setProviderKey("claude");
        query.setApiKey("sk-ant");

        assertThat(service.listModels(query).getModels()).containsExactly("claude-sonnet-5");
        server.verify();
    }

    @Test
    void localProviderNeedsNoApiKey() {
        server.expect(requestTo("http://localhost:11434/v1/models"))
                .andExpect(headerDoesNotExist("Authorization"))
                .andRespond(withSuccess("""
                        {"data":[{"id":"qwen2.5-coder:7b"}]}
                        """, MediaType.APPLICATION_JSON));

        ProviderModelsQueryDTO query = new ProviderModelsQueryDTO();
        query.setProviderKey("ollama");

        ProviderModelsVO vo = service.listModels(query);

        assertThat(vo.getSource()).isEqualTo("remote");
        assertThat(vo.getModels()).containsExactly("qwen2.5-coder:7b");
    }

    @Test
    void fallsBackWhenProviderHasNoModelsEndpoint() {
        ProviderModelsQueryDTO query = new ProviderModelsQueryDTO();
        query.setProviderKey("spark");
        query.setApiKey("whatever");

        ProviderModelsVO vo = service.listModels(query);

        assertThat(vo.getSource()).isEqualTo("fallback");
        assertThat(vo.getModels()).isNotEmpty();
        assertThat(vo.getMessage()).contains("没有公开的模型列表接口");
        server.verify(); // 不应该发出任何请求
    }

    @Test
    void fallsBackWhenApiKeyMissing() {
        ProviderModelsQueryDTO query = new ProviderModelsQueryDTO();
        query.setProviderKey("openai");

        ProviderModelsVO vo = service.listModels(query);

        assertThat(vo.getSource()).isEqualTo("fallback");
        assertThat(vo.getMessage()).contains("未配置 API Key");
        assertThat(vo.getModels()).isNotEmpty();
    }

    @Test
    void fallsBackWhenRemoteCallFails() {
        server.expect(requestTo("https://api.deepseek.com/v1/models"))
                .andRespond(withServerError());

        ProviderModelsQueryDTO query = new ProviderModelsQueryDTO();
        query.setProviderKey("deepseek");
        query.setApiKey("sk-live");

        ProviderModelsVO vo = service.listModels(query);

        assertThat(vo.getSource()).isEqualTo("fallback");
        assertThat(vo.getMessage()).startsWith("在线获取失败");
        assertThat(vo.getModels()).containsExactly("deepseek-v4-flash", "deepseek-v4-pro");
    }

    @Test
    void fallsBackWhenRemoteListIsEmpty() {
        server.expect(requestTo("https://api.deepseek.com/v1/models"))
                .andRespond(withSuccess("{\"data\":[]}", MediaType.APPLICATION_JSON));

        ProviderModelsQueryDTO query = new ProviderModelsQueryDTO();
        query.setProviderKey("deepseek");
        query.setApiKey("sk-live");

        ProviderModelsVO vo = service.listModels(query);

        assertThat(vo.getSource()).isEqualTo("fallback");
        assertThat(vo.getMessage()).contains("模型列表为空");
    }

    @Test
    void queryOverridesWinOverStoredConfig() {
        AiProviderConfig stored = new AiProviderConfig();
        stored.setId(7L);
        stored.setProviderKey("deepseek");
        stored.setBaseUrl("https://api.deepseek.com");
        when(mapper.selectById(7L)).thenReturn(stored);

        server.expect(requestTo("https://proxy.internal/v1/models"))
                .andExpect(header("Authorization", "Bearer sk-override"))
                .andRespond(withSuccess("{\"data\":[{\"id\":\"deepseek-chat\"}]}", MediaType.APPLICATION_JSON));

        ProviderModelsQueryDTO query = new ProviderModelsQueryDTO();
        query.setId(7L);
        query.setBaseUrl("https://proxy.internal");
        query.setApiKey("sk-override");

        assertThat(service.listModels(query).getSource()).isEqualTo("remote");
        server.verify();
    }

    @Test
    void unknownCustomProviderProbesOpenAiConvention() {
        server.expect(requestTo("https://llm.acme.dev/v1/models"))
                .andRespond(withSuccess("{\"data\":[{\"id\":\"acme-large\"}]}", MediaType.APPLICATION_JSON));

        ProviderModelsQueryDTO query = new ProviderModelsQueryDTO();
        query.setProviderKey("acme-internal");
        query.setBaseUrl("https://llm.acme.dev");
        query.setApiKey("sk-acme");

        ProviderModelsVO vo = service.listModels(query);

        assertThat(vo.getModels()).containsExactly("acme-large");
        assertThat(vo.getProviderKey()).isEqualTo("acme-internal");
    }

    @Test
    void unknownProviderWithoutModelsFallsBackToEmptyCandidateList() {
        ProviderModelsQueryDTO query = new ProviderModelsQueryDTO();
        query.setProviderKey("acme-internal");

        ProviderModelsVO vo = service.listModels(query);

        assertThat(vo.getSource()).isEqualTo("fallback");
        assertThat(vo.getModels()).isEmpty();
    }

    @Test
    void rejectsBlankProviderKeyAndMissingStoredConfig() {
        assertThatThrownBy(() -> service.listModels(null))
                .isInstanceOf(BusinessException.class);

        assertThatThrownBy(() -> service.listModels(new ProviderModelsQueryDTO()))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("供应商 Key");

        when(mapper.selectById(any())).thenReturn(null);
        ProviderModelsQueryDTO missing = new ProviderModelsQueryDTO();
        missing.setId(404L);
        assertThatThrownBy(() -> service.listModels(missing))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("不存在");
    }

    @Test
    void listPresetsExposesCatalogFactsForTheUi() {
        List<AiProviderPresetVO> presets = service.listPresets();

        assertThat(presets).isNotEmpty();
        AiProviderPresetVO gemini = presets.stream()
                .filter(p -> "gemini".equals(p.getProviderKey()))
                .findFirst().orElseThrow();
        assertThat(gemini.getCompletionsPath()).isEqualTo("/v1beta/openai/chat/completions");
        assertThat(gemini.getSupportsModelListing()).isTrue();
        assertThat(gemini.getFallbackModels()).isNotEmpty();

        AiProviderPresetVO spark = presets.stream()
                .filter(p -> "spark".equals(p.getProviderKey()))
                .findFirst().orElseThrow();
        assertThat(spark.getSupportsModelListing()).isFalse();

        AiProviderPresetVO ollama = presets.stream()
                .filter(p -> "ollama".equals(p.getProviderKey()))
                .findFirst().orElseThrow();
        assertThat(ollama.getApiKeyRequired()).isFalse();
    }
}
