package com.magicsqlai.service.impl;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.AiModelProperties;
import com.magicsqlai.dto.agent.AiChatMessage;
import com.magicsqlai.dto.agent.AiChatRequest;
import com.magicsqlai.dto.agent.AiChatResponse;
import com.magicsqlai.dto.agent.AiToolCall;
import com.magicsqlai.dto.agent.AiToolDefinition;
import com.magicsqlai.entity.AiProviderConfig;
import com.magicsqlai.service.AiProviderConfigService;
import com.magicsqlai.service.LlmGatewayService;
import com.magicsqlai.service.tool.AiToolNameCodec;
import com.magicsqlai.service.tool.AiToolSanitizer;
import com.magicsqlai.service.tool.ProviderErrorDescriber;
import com.magicsqlai.vo.AiProviderConfigVO;
import com.magicsqlai.vo.TokenUsageVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestTemplate;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Consumer;
import java.util.stream.Collectors;

@Slf4j
@Service
public class OpenAiCompatibleGatewayServiceImpl implements LlmGatewayService {

    private final RestTemplate restTemplate;
    private final AiModelProperties aiModelProperties;
    private final AiProviderConfigService aiProviderConfigService;
    private final HttpClient httpClient;

    public OpenAiCompatibleGatewayServiceImpl(RestTemplate restTemplate,
                                               AiModelProperties aiModelProperties,
                                               AiProviderConfigService aiProviderConfigService,
                                               HttpClient httpClient) {
        this.restTemplate = restTemplate;
        this.aiModelProperties = aiModelProperties;
        this.aiProviderConfigService = aiProviderConfigService;
        this.httpClient = httpClient;
    }

    @Override
    public String chat(String systemPrompt, String userPrompt) {
        return chat(systemPrompt, userPrompt, null);
    }

    @Override
    public String chat(String systemPrompt, String userPrompt, String provider) {
        return chatWithUsage(systemPrompt, userPrompt, provider).content();
    }

    @Override
    public ChatResult chatWithUsage(String systemPrompt, String userPrompt, String provider) {
        // 未传入 maxTokens 时使用提供商配置的默认值
        return chatWithUsage(systemPrompt, userPrompt, provider, null);
    }

    @Override
    public ChatResult chatWithUsage(String systemPrompt, String userPrompt, String provider, Integer maxTokens, Double temperature) {
        // 旧接口适配到 Agent 入口：payload 仍是 system + user 两条 message，语义不变
        AiChatRequest request = new AiChatRequest(
                List.of(AiChatMessage.system(systemPrompt), AiChatMessage.user(userPrompt)),
                null,
                null,
                provider,
                maxTokens,
                temperature
        );
        AiChatResponse response = chat(request, true);
        String content = response.message() == null ? null : response.message().content();
        if (content == null || content.isBlank()) {
            // 旧接口不接受纯工具调用/空文本响应，保持原异常语义
            throw new BusinessException("模型未返回有效内容");
        }
        return new ChatResult(content, response.usage());
    }

    @Override
    public AiChatResponse chat(AiChatRequest request) {
        return chat(request, false);
    }

    private AiChatResponse chat(AiChatRequest request, boolean legacyText) {
        if (request == null || request.messages() == null || request.messages().isEmpty()) {
            throw new BusinessException("模型请求缺少消息内容");
        }
        ResolvedProvider resolvedProvider = resolveProvider(request.provider());
        String url = normalizeUrl(resolvedProvider.baseUrl, resolvedProvider.completionsPath);

        // maxTokens 为 null 时使用提供商配置的默认值
        // maxTokens 为 -1 时表示不限制（不传 max_tokens 参数，由模型自行决定输出长度）
        Integer requestedMaxTokens = request.maxTokens();
        Integer effectiveMaxTokens = requestedMaxTokens != null
                ? (requestedMaxTokens == -1 ? null : requestedMaxTokens)
                : resolvedProvider.maxTokens;
        Double effectiveTemperature = normalizeTemperature(resolvedProvider,
                request.temperature() != null ? request.temperature() : resolvedProvider.temperature);

        // tools 为空时不发送 tools/tool_choice，保证旧接口 payload 与原语义一致
        List<ToolPayload> tools = request.hasTools() ? toToolPayloads(request.tools()) : null;
        String toolChoice = tools == null ? null : normalizeToolChoice(request.toolChoice());

        // 已验证的 v4-flash 默认思考会耗尽快捷文本任务预算而不返回 content。
        // 仅快捷文本入口显式关闭；Agent（即使没有 tools）保留模型默认行为。
        Map<String, String> thinking = legacyText
                && "deepseek".equalsIgnoreCase(resolvedProvider.providerName)
                && "deepseek-v4-flash".equals(resolvedProvider.model)
                ? Map.of("type", "disabled") : null;

        ChatCompletionRequest payload = new ChatCompletionRequest(
                resolvedProvider.model,
                toMessagePayloads(request.messages()),
                effectiveTemperature,
                effectiveMaxTokens,
                tools,
                toolChoice,
                thinking
        );

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.setBearerAuth(resolvedProvider.apiKey);

        try {
            ResponseEntity<ChatCompletionResponse> response = restTemplate.postForEntity(
                    url,
                    new HttpEntity<>(payload, headers),
                    ChatCompletionResponse.class
            );
            ChatCompletionResponse body = response.getBody();
            if (body == null || body.choices == null || body.choices.isEmpty()) {
                throw new BusinessException("模型响应为空");
            }
            Choice choice = body.choices.get(0);
            if (choice == null || choice.message == null) {
                throw new BusinessException("模型响应为空");
            }
            return new AiChatResponse(
                    toChatMessage(choice.message),
                    toTokenUsage(body.usage),
                    choice.finishReason,
                    resolvedProvider.providerName,
                    body.model != null ? body.model : resolvedProvider.model
            );
        } catch (HttpStatusCodeException e) {
            // 供应商把真正的原因（key 失效 / 余额不足 / 模型不存在）放在响应体里，
            // 只透 e.getMessage() 会得到一串状态码 + 原始 JSON，排障时读不出来
            String detail = ProviderErrorDescriber.describe(e.getStatusCode().value(), e.getResponseBodyAsString());
            log.error("LLM request failed (HTTP {}): {}", e.getStatusCode().value(), detail);
            throw new BusinessException("模型调用失败: " + detail);
        } catch (RestClientException e) {
            String sanitizedMessage = AiToolSanitizer.sanitize(e.getMessage());
            log.error("LLM request failed ({}): {}", e.getClass().getSimpleName(), sanitizedMessage);
            throw new BusinessException("模型调用失败: " + sanitizedMessage);
        }
    }

    private static String normalizeToolChoice(String toolChoice) {
        if (toolChoice == null || toolChoice.isBlank()) {
            return AiChatRequest.TOOL_CHOICE_AUTO;
        }
        return toolChoice.trim();
    }

    private static Double normalizeTemperature(ResolvedProvider provider, Double temperature) {
        if (temperature == null) {
            return null;
        }
        if ("kimi".equalsIgnoreCase(provider.providerName)
                && provider.baseUrl != null
                && provider.baseUrl.toLowerCase().contains("api.kimi.com/coding")) {
            return 1.0d;
        }
        return temperature;
    }
    private static List<ToolPayload> toToolPayloads(List<AiToolDefinition> definitions) {
        List<ToolPayload> payloads = new ArrayList<>(definitions.size());
        for (AiToolDefinition def : definitions) {
            // 内部名带点号（metadata.tables），OpenAI 要求 ^[a-zA-Z0-9_-]+$，不转换会 400
            payloads.add(new ToolPayload("function",
                    new ToolFunctionPayload(AiToolNameCodec.toWire(def.name()),
                            def.description(), def.inputSchema())));
        }
        return payloads;
    }

    private static List<Message> toMessagePayloads(List<AiChatMessage> messages) {
        List<Message> payloads = new ArrayList<>(messages.size());
        for (AiChatMessage m : messages) {
            List<ToolCallPayload> toolCalls = null;
            if (m.hasToolCalls()) {
                toolCalls = new ArrayList<>(m.toolCalls().size());
                for (AiToolCall call : m.toolCalls()) {
                    // arguments 保持原始 JSON 字符串，不在网关层重新序列化
                    toolCalls.add(new ToolCallPayload(call.id(), "function",
                            new FunctionPayload(AiToolNameCodec.toWire(call.name()), call.arguments())));
                }
            }
            // role=tool 的 name 也是工具名，必须与上面 tool_call 里的线上名一致，否则模型对不上号
            payloads.add(new Message(m.role(), m.content(), AiToolNameCodec.toWire(m.name()),
                    m.toolCallId(), toolCalls));
        }
        return payloads;
    }

    private static AiChatMessage toChatMessage(Message message) {
        List<AiToolCall> toolCalls = null;
        if (message.toolCalls() != null && !message.toolCalls().isEmpty()) {
            toolCalls = new ArrayList<>(message.toolCalls().size());
            for (ToolCallPayload call : message.toolCalls()) {
                if (call == null || call.function() == null) {
                    continue;
                }
                // 解回内部点号名，注册表按内部名查找
                toolCalls.add(new AiToolCall(call.id(),
                        AiToolNameCodec.toInternal(call.function().name()),
                        call.function().arguments()));
            }
            if (toolCalls.isEmpty()) {
                toolCalls = null;
            }
        }
        String role = message.role() != null ? message.role() : AiChatMessage.ROLE_ASSISTANT;
        return new AiChatMessage(null, role, message.content(), null, null, toolCalls);
    }

    private static TokenUsageVO toTokenUsage(Usage usage) {
        if (usage == null) {
            return null;
        }
        TokenUsageVO vo = new TokenUsageVO();
        vo.setPromptTokens(usage.promptTokens);
        vo.setCompletionTokens(usage.completionTokens);
        vo.setTotalTokens(usage.totalTokens);
        return vo;
    }

    @Override
    public String[] listProviders() {
        // 优先从数据库读取启用的供应商
        List<AiProviderConfigVO> dbProviders = aiProviderConfigService.listAll();
        List<AiProviderConfigVO> enabled = dbProviders.stream()
                .filter(p -> p.getEnabled())
                .toList();
        if (!enabled.isEmpty()) {
            return enabled.stream().map(AiProviderConfigVO::getProviderKey).toArray(String[]::new);
        }
        // 回退到 application.yml
        Map<String, AiModelProperties.ProviderConfig> providers = aiModelProperties.getProviders();
        if (providers == null || providers.isEmpty()) {
            return new String[]{aiModelProperties.getDefaultProvider()};
        }
        return providers.keySet().toArray(new String[0]);
    }

    @Override
    public String defaultProvider() {
        // 优先从数据库读取默认供应商
        AiProviderConfig dbDefault = aiProviderConfigService.getDefault();
        if (dbDefault != null && dbDefault.getEnabled() != null && dbDefault.getEnabled() == 1) {
            return dbDefault.getProviderKey();
        }
        return aiModelProperties.getDefaultProvider();
    }

    @Override
    public void chatStream(String systemPrompt, String userPrompt, String provider, Double temperature,
                           Consumer<String> onToken, Runnable onComplete, Consumer<Throwable> onError) {
        ResolvedProvider rp = resolveProvider(provider);
        String url = normalizeUrl(rp.baseUrl, rp.completionsPath);
        Double effectiveTemperature = normalizeTemperature(rp, temperature);
        Map<String, String> thinking = "deepseek".equalsIgnoreCase(rp.providerName)
                && "deepseek-v4-flash".equals(rp.model) ? Map.of("type", "disabled") : null;

        try {
            String requestBody = new ObjectMapper().writeValueAsString(new StreamingChatCompletionRequest(
                    rp.model,
                    List.of(Message.text("system", systemPrompt), Message.text("user", userPrompt)),
                    effectiveTemperature,
                    rp.maxTokens,
                    true,
                    thinking
            ));

            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .header("Content-Type", "application/json")
                    .header("Authorization", "Bearer " + rp.apiKey)
                    .POST(HttpRequest.BodyPublishers.ofString(requestBody))
                    .timeout(Duration.ofSeconds(rp.timeoutSeconds))
                    .build();

            httpClient.sendAsync(request, HttpResponse.BodyHandlers.ofLines())
                    .thenAccept(response -> {
                        if (response.statusCode() != 200) {
                            // 错误响应不是 SSE，body() 就是完整错误体；不读它等于把原因丢掉
                            String body = response.body().collect(Collectors.joining("\n"));
                            String detail = ProviderErrorDescriber.describe(response.statusCode(), body);
                            log.error("LLM stream request failed (HTTP {}): {}", response.statusCode(), detail);
                            onError.accept(new BusinessException("模型调用失败: " + detail));
                            return;
                        }
                        try {
                            ObjectMapper mapper = new ObjectMapper();
                            response.body().forEach(line -> {
                                String trimmed = line.trim();
                                if (trimmed.isEmpty() || !trimmed.startsWith("data:")) return;
                                String data = trimmed.substring(5).trim();
                                if ("[DONE]".equals(data)) return;

                                try {
                                    JsonNode node = mapper.readTree(data);
                                    JsonNode choices = node.get("choices");
                                    if (choices != null && choices.isArray() && !choices.isEmpty()) {
                                        JsonNode delta = choices.get(0).get("delta");
                                        if (delta != null && delta.has("content") && !delta.get("content").isNull()) {
                                            String content = delta.get("content").asText();
                                            if (!content.isEmpty()) {
                                                onToken.accept(content);
                                            }
                                        }
                                    }
                                } catch (Exception e) {
                                    log.warn("Skip malformed SSE line: {}", trimmed);
                                }
                            });
                            onComplete.run();
                        } catch (Exception e) {
                            // 异常消息里可能夹带 provider 回显的请求头，与同步路径同口径脱敏
                            log.error("Error parsing stream response: {}", AiToolSanitizer.sanitize(e.getMessage()), e);
                            onError.accept(e);
                        }
                    })
                    .exceptionally(ex -> {
                        // 流式请求失败的消息直接来自 provider 响应，脱敏后再落日志（不带栈，避免 toString 又把原文写回去）
                        log.error("LLM stream request failed ({}): {}", ex.getClass().getSimpleName(),
                                AiToolSanitizer.sanitize(ex.getMessage()));
                        onError.accept(ex.getCause() != null ? ex.getCause() : ex);
                        return null;
                    });
        } catch (Exception e) {
            log.error("Failed to initiate stream request: {}", AiToolSanitizer.sanitize(e.getMessage()), e);
            onError.accept(e);
        }
    }

    private ResolvedProvider resolveProvider(String provider) {
        String providerName = (provider == null || provider.isBlank())
                ? defaultProvider()
                : provider.trim();

        // 优先从数据库读取
        AiProviderConfig dbConfig = aiProviderConfigService.findByKey(providerName);

        String baseUrl, completionsPath, model, apiKey;
        Double temperature;
        Integer maxTokens, timeoutSeconds;

        // 先读取配置文件中的默认值
        Map<String, AiModelProperties.ProviderConfig> providers = aiModelProperties.getProviders();
        AiModelProperties.ProviderConfig config = providers == null ? null : providers.get(providerName);

        String defaultBaseUrl = config != null && config.getBaseUrl() != null ? config.getBaseUrl() : aiModelProperties.getBaseUrl();
        String defaultCompletionsPath = config != null && config.getCompletionsPath() != null ? config.getCompletionsPath() : aiModelProperties.getCompletionsPath();
        String defaultModel = config != null && config.getModel() != null ? config.getModel() : aiModelProperties.getModel();
        String defaultApiKey = config != null && config.getApiKey() != null ? config.getApiKey() : aiModelProperties.getApiKey();
        Double defaultTemperature = config != null && config.getTemperature() != null ? config.getTemperature() : aiModelProperties.getTemperature();
        Integer defaultMaxTokens = config != null && config.getMaxTokens() != null ? config.getMaxTokens() : aiModelProperties.getMaxTokens();
        Integer defaultTimeoutSeconds = config != null && config.getTimeoutSeconds() != null ? config.getTimeoutSeconds() : aiModelProperties.getTimeoutSeconds();

        // 优先从数据库读取，但数据库值为空时 fallback 到配置文件
        if (dbConfig != null) {
            baseUrl = dbConfig.getBaseUrl() != null && !dbConfig.getBaseUrl().isBlank() ? dbConfig.getBaseUrl() : defaultBaseUrl;
            completionsPath = dbConfig.getCompletionsPath() != null && !dbConfig.getCompletionsPath().isBlank() ? dbConfig.getCompletionsPath() : defaultCompletionsPath;
            model = dbConfig.getModel() != null && !dbConfig.getModel().isBlank() ? dbConfig.getModel() : defaultModel;
            apiKey = dbConfig.getApiKey() != null && !dbConfig.getApiKey().isBlank() ? dbConfig.getApiKey() : defaultApiKey;
            temperature = dbConfig.getTemperature() != null ? dbConfig.getTemperature() : defaultTemperature;
            maxTokens = dbConfig.getMaxTokens() != null ? dbConfig.getMaxTokens() : defaultMaxTokens;
            timeoutSeconds = dbConfig.getTimeoutSeconds() != null ? dbConfig.getTimeoutSeconds() : defaultTimeoutSeconds;
        } else {
            baseUrl = defaultBaseUrl;
            completionsPath = defaultCompletionsPath;
            model = defaultModel;
            apiKey = defaultApiKey;
            temperature = defaultTemperature;
            maxTokens = defaultMaxTokens;
            timeoutSeconds = defaultTimeoutSeconds;
        }

        if (apiKey == null || apiKey.isBlank()) {
            throw new BusinessException("未配置 AI 提供商 API Key: " + providerName);
        }
        if (baseUrl == null || baseUrl.isBlank()) {
            throw new BusinessException("未配置 AI 提供商 baseUrl: " + providerName);
        }
        if (model == null || model.isBlank()) {
            throw new BusinessException("未配置 AI 提供商 model: " + providerName);
        }

        return new ResolvedProvider(providerName, baseUrl, completionsPath, model, apiKey, temperature, maxTokens, timeoutSeconds);
    }

    private String normalizeUrl(String baseUrl, String path) {
        String normalizedBase = Objects.requireNonNullElse(baseUrl, "").trim();
        String normalizedPath = Objects.requireNonNullElse(path, "").trim();
        if (normalizedBase.endsWith("/") && normalizedPath.startsWith("/")) {
            return normalizedBase.substring(0, normalizedBase.length() - 1) + normalizedPath;
        }
        if (!normalizedBase.endsWith("/") && !normalizedPath.startsWith("/")) {
            return normalizedBase + "/" + normalizedPath;
        }
        return normalizedBase + normalizedPath;
    }

    private record ChatCompletionRequest(
            String model,
            List<Message> messages,
            Double temperature,
            @JsonProperty("max_tokens")
            @JsonInclude(JsonInclude.Include.NON_NULL)
            Integer maxTokens,
            @JsonInclude(JsonInclude.Include.NON_NULL)
            List<ToolPayload> tools,
            @JsonProperty("tool_choice")
            @JsonInclude(JsonInclude.Include.NON_NULL)
            String toolChoice,
            @JsonInclude(JsonInclude.Include.NON_NULL)
            Map<String, String> thinking
    ) {
    }

    private record ToolPayload(String type, ToolFunctionPayload function) {
    }

    private record ToolFunctionPayload(
            String name,
            String description,
            @JsonInclude(JsonInclude.Include.NON_NULL)
            Map<String, Object> parameters
    ) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record ToolCallPayload(
            String id,
            @JsonInclude(JsonInclude.Include.NON_NULL)
            String type,
            FunctionPayload function
    ) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record FunctionPayload(String name, String arguments) {
    }

    private record StreamingChatCompletionRequest(
            String model,
            List<Message> messages,
            Double temperature,
            @JsonProperty("max_tokens")
            @JsonInclude(JsonInclude.Include.NON_NULL)
            Integer maxTokens,
            boolean stream,
            @JsonInclude(JsonInclude.Include.NON_NULL)
            Map<String, String> thinking
    ) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record Message(
            String role,
            String content,
            @JsonInclude(JsonInclude.Include.NON_NULL)
            String name,
            @JsonProperty("tool_call_id")
            @JsonInclude(JsonInclude.Include.NON_NULL)
            String toolCallId,
            @JsonProperty("tool_calls")
            @JsonInclude(JsonInclude.Include.NON_NULL)
            List<ToolCallPayload> toolCalls
    ) {
        static Message text(String role, String content) {
            return new Message(role, content, null, null, null);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private static class ChatCompletionResponse {
        public List<Choice> choices;
        public Usage usage;
        public String model;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private static class Choice {
        public Message message;
        @JsonProperty("finish_reason")
        public String finishReason;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private static class Usage {
        @JsonProperty("prompt_tokens")
        public Integer promptTokens;
        @JsonProperty("completion_tokens")
        public Integer completionTokens;
        @JsonProperty("total_tokens")
        public Integer totalTokens;
    }

    private record ResolvedProvider(
            String providerName,
            String baseUrl,
            String completionsPath,
            String model,
            String apiKey,
            Double temperature,
            Integer maxTokens,
            Integer timeoutSeconds
    ) {
    }
}
