package com.magicsqlai.config;

import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

import java.util.LinkedHashMap;
import java.util.Map;

@Data
@Component
@ConfigurationProperties(prefix = "ai.model")
public class AiModelProperties {

    /**
     * OpenAI-compatible base url, e.g. https://api.openai.com
     */
    private String baseUrl = "https://api.openai.com";

    /**
     * OpenAI-compatible completions path.
     */
    private String completionsPath = "/v1/chat/completions";

    /**
     * Model name, e.g. gpt-4o-mini / qwen-plus / deepseek-chat.
     *
     * <p>Only a last-resort fallback: provider settings live in the ai_provider_config table
     * (seeded from {@link AiProviderCatalog}) and are what the UI edits.</p>
     */
    private String model = "gpt-4o-mini";

    /**
     * API key.
     */
    private String apiKey;

    /**
     * Sampling temperature.
     */
    private Double temperature = 0.2d;

    /**
     * Max output tokens.
     */
    private Integer maxTokens = 1000;

    /**
     * HTTP timeout in seconds.
     */
    private Integer timeoutSeconds = 60;

    /**
     * 默认提供商名称，对应 providers 下的 key。
     */
    private String defaultProvider = "default";

    /**
     * 可配置多个 OpenAI-compatible 提供商。
     */
    private Map<String, ProviderConfig> providers = new LinkedHashMap<>();

    @Data
    public static class ProviderConfig {
        private String baseUrl;
        private String completionsPath;
        private String model;
        private String apiKey;
        private Double temperature;
        private Integer maxTokens;
        private Integer timeoutSeconds;
    }
}
