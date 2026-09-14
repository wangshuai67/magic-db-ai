package com.magicsqlai.service.impl;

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
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestTemplate;

import java.net.SocketTimeoutException;
import java.net.http.HttpClient;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withBadRequest;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

/**
 * 阶段 A：OpenAI-compatible 网关的 Agent 能力（多轮 messages + tools + tool calls）
 * 与旧 systemPrompt/userPrompt 接口的兼容性回归。
 *
 * <p>全部使用 MockRestServiceServer，不依赖真实外网。</p>
 */
class OpenAiCompatibleGatewayAgentTest {

    private static final String URL = "https://fake-llm.local/v1/chat/completions";
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private RestTemplate restTemplate;
    private MockRestServiceServer server;
    private OpenAiCompatibleGatewayServiceImpl gateway;

    @BeforeEach
    void setUp() {
        restTemplate = new RestTemplate();
        server = MockRestServiceServer.bindTo(restTemplate).build();

        AiModelProperties props = new AiModelProperties();
        props.setDefaultProvider("openai-compatible");
        props.setBaseUrl("https://fake-llm.local/v1");
        props.setCompletionsPath("/chat/completions");
        props.setModel("fake-model");
        props.setApiKey("fake-key");
        props.setTemperature(0.3);
        props.setMaxTokens(2048);
        props.setTimeoutSeconds(30);

        AiProviderConfigService providerConfigService = mock(AiProviderConfigService.class);
        when(providerConfigService.findByKey("openai-compatible")).thenReturn(null);
        when(providerConfigService.getDefault()).thenReturn(null);

        gateway = new OpenAiCompatibleGatewayServiceImpl(
                restTemplate, props, providerConfigService, HttpClient.newHttpClient());
    }

    // ===== 1. 旧 system + user 请求 payload 与原语义一致 =====

    @Test
    void legacyChat_payloadKeepsSystemAndUserMessages_andSendsNoTools() throws Exception {
        AtomicReference<JsonNode> captured = expectOnce(assistantContentResponse("SELECT 1"));

        LlmGatewayService.ChatResult result =
                gateway.chatWithUsage("你是 SQL 专家", "查询所有用户", null);

        assertEquals("SELECT 1", result.content());
        JsonNode body = captured.get();
        assertEquals("fake-model", body.get("model").asText());
        assertEquals(2, body.get("messages").size());
        assertEquals("system", body.get("messages").get(0).get("role").asText());
        assertEquals("你是 SQL 专家", body.get("messages").get(0).get("content").asText());
        assertEquals("user", body.get("messages").get(1).get("role").asText());
        assertEquals("查询所有用户", body.get("messages").get(1).get("content").asText());
        assertEquals(0.3, body.get("temperature").asDouble(), 1e-9);
        assertEquals(2048, body.get("max_tokens").asInt());
        // 3. tools 为空时不发送 tools / tool_choice
        assertFalse(body.has("tools"), "旧接口不得发送 tools");
        assertFalse(body.has("tool_choice"), "旧接口不得发送 tool_choice");
        // 旧接口消息不应出现 Agent 专用字段
        assertFalse(body.get("messages").get(0).has("tool_calls"));
        assertFalse(body.get("messages").get(0).has("tool_call_id"));
        assertFalse(body.get("messages").get(0).has("name"));
        server.verify();
    }

    @Test
    void legacyChat_maxTokensMinusOne_omitsMaxTokens() throws Exception {
        AtomicReference<JsonNode> captured = expectOnce(assistantContentResponse("ok"));

        gateway.chatWithUsage("sys", "user", null, -1, 0.9);

        JsonNode body = captured.get();
        assertFalse(body.has("max_tokens"), "maxTokens=-1 表示不限制，不应发送 max_tokens");
        assertEquals(0.9, body.get("temperature").asDouble(), 1e-9);
        server.verify();
    }

    @Test
    void kimiCoding_forcesRequiredTemperature() throws Exception {
        AiModelProperties.ProviderConfig kimi = new AiModelProperties.ProviderConfig();
        kimi.setBaseUrl("https://api.kimi.com/coding");
        kimi.setCompletionsPath("/v1/chat/completions");
        kimi.setModel("kimi-for-coding");
        kimi.setApiKey("fake-key");
        kimi.setTemperature(0.2);
        kimi.setMaxTokens(8);

        AiModelProperties props = new AiModelProperties();
        props.setDefaultProvider("kimi");
        props.setProviders(Map.of("kimi", kimi));
        AiProviderConfigService providerConfigService = mock(AiProviderConfigService.class);
        when(providerConfigService.findByKey("kimi")).thenReturn(null);
        when(providerConfigService.getDefault()).thenReturn(null);
        gateway = new OpenAiCompatibleGatewayServiceImpl(
                restTemplate, props, providerConfigService, HttpClient.newHttpClient());

        AtomicReference<JsonNode> captured = new AtomicReference<>();
        server.expect(requestTo("https://api.kimi.com/coding/v1/chat/completions"))
                .andExpect(request -> captured.set(MAPPER.readTree(
                        ((org.springframework.mock.http.client.MockClientHttpRequest) request).getBodyAsString())))
                .andRespond(withSuccess(assistantContentResponse("OK"), MediaType.APPLICATION_JSON));

        gateway.chatWithUsage("sys", "user", "kimi");

        assertEquals(1.0d, captured.get().get("temperature").asDouble(), 1e-9);
        server.verify();
    }

    @Test
    void legacyChat_blankContent_throwsSameBusinessException() {
        server.expect(requestTo(URL))
                .andRespond(withSuccess("{\"choices\":[{\"message\":{\"role\":\"assistant\",\"content\":\"   \"}}]}",
                        MediaType.APPLICATION_JSON));

        BusinessException ex = assertThrows(BusinessException.class,
                () -> gateway.chatWithUsage("sys", "user", null));
        assertTrue(ex.getMessage().contains("模型未返回有效内容"));
    }

    @Test
    void legacyChat_toolCallsOnly_stillRejectedByLegacyContract() {
        server.expect(requestTo(URL)).andRespond(withSuccess(toolCallResponseJson(), MediaType.APPLICATION_JSON));

        // 旧接口只表达文本，纯工具调用响应必须失败而不是返回空字符串
        assertThrows(BusinessException.class, () -> gateway.chatWithUsage("sys", "user", null));
    }

    @Test
    void legacyChat_providerFailure_keepsWrappedMessage() {
        server.expect(requestTo(URL)).andRespond(withServerError());

        BusinessException ex = assertThrows(BusinessException.class,
                () -> gateway.chatWithUsage("sys", "user", null));
        assertTrue(ex.getMessage().startsWith("模型调用失败"));
    }

    @ParameterizedTest
    @CsvSource({
            "deepseek, deepseek-v4-flash, true",
            "deepseek, deepseek-chat, false",
            "deepseek, deepseek-reasoner, false",
            "deepseek, deepseek-v4-pro, false",
            "deepseek, deepseek-v4-flash-custom, false",
            "openai-compatible, deepseek-v4-flash, false",
            "openai, gpt-4o-mini, false"
    })
    void legacyChat_thinkingDisabledOnlyForVerifiedDeepSeekModel(
            String provider, String model, boolean disabled) throws Exception {
        configureThinkingProvider(provider, model);
        AtomicReference<JsonNode> captured = expectOnce(assistantContentResponse("SELECT 1"));

        LlmGatewayService.ChatResult result = gateway.chatWithUsage("sys", "user", provider);

        assertEquals("SELECT 1", result.content());
        JsonNode body = captured.get();
        assertEquals(model, body.get("model").asText());
        assertEquals(800, body.get("max_tokens").asInt());
        assertEquals(0.2, body.get("temperature").asDouble(), 1e-9);
        assertFalse(body.has("tools"));
        assertFalse(body.has("tool_choice"));
        if (disabled) {
            assertEquals(MAPPER.readTree("{\"type\":\"disabled\"}"), body.get("thinking"));
        } else {
            assertFalse(body.has("thinking"), "不支持的供应商/模型必须完全省略 thinking");
        }
        server.verify();
    }

    @Test
    void legacyChat_defaultDeepSeekDisablesThinkingAndPreservesOverrides() throws Exception {
        configureThinkingProvider("deepseek", "deepseek-v4-flash");
        AtomicReference<JsonNode> captured = expectOnce(assistantContentResponse("SELECT 1"));

        gateway.chatWithUsage("sys", "user", null, -1, 0.7);

        assertEquals(MAPPER.readTree("{\"type\":\"disabled\"}"), captured.get().get("thinking"));
        assertFalse(captured.get().has("max_tokens"));
        assertEquals(0.7, captured.get().get("temperature").asDouble(), 1e-9);
        server.verify();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void agentChat_deepSeekKeepsDefaultThinkingWithAndWithoutTools(boolean withTools) throws Exception {
        configureThinkingProvider("deepseek", "deepseek-v4-flash");
        AtomicReference<JsonNode> captured = expectOnce(
                withTools ? toolCallResponseJson() : assistantContentResponse("SELECT 1"));
        List<AiToolDefinition> tools = withTools
                ? List.of(AiToolDefinition.readOnly("metadata.tables", "List tables", Map.of("type", "object"), true))
                : null;

        AiChatResponse result = gateway.chat(new AiChatRequest(
                List.of(AiChatMessage.system("sys"), AiChatMessage.user("user")),
                tools, null, null, 800, null));

        JsonNode body = captured.get();
        assertFalse(body.has("thinking"), "Agent 即使没有 tools 也必须保留模型默认思考行为");
        assertEquals(800, body.get("max_tokens").asInt());
        assertEquals(withTools, body.has("tools"));
        assertEquals(withTools, body.has("tool_choice"));
        if (withTools) {
            assertEquals("tool_calls", result.finishReason());
            assertTrue(result.message().hasToolCalls());
        } else {
            assertEquals("SELECT 1", result.message().content());
        }
        server.verify();
    }

    private void configureThinkingProvider(String provider, String model) {
        AiProviderConfig config = new AiProviderConfig();
        config.setProviderKey(provider);
        config.setEnabled(1);
        config.setModel(model);
        config.setBaseUrl("https://fake-llm.local/v1");
        config.setCompletionsPath("/chat/completions");
        config.setApiKey("fake-key");
        config.setMaxTokens(800);
        config.setTemperature(0.2);
        AiProviderConfigService service = mock(AiProviderConfigService.class);
        when(service.getDefault()).thenReturn(config);
        when(service.findByKey(provider)).thenReturn(config);
        gateway = new OpenAiCompatibleGatewayServiceImpl(
                restTemplate, new AiModelProperties(), service, HttpClient.newHttpClient());
    }

    // ===== 2. 多轮 role 顺序保持 =====

    @Test
    void agentChat_preservesMultiTurnRoleOrderAndToolMessageFields() throws Exception {
        AtomicReference<JsonNode> captured = expectOnce(assistantContentResponse("已完成"));

        List<AiChatMessage> messages = List.of(
                AiChatMessage.system("你是数据库助手"),
                AiChatMessage.user("orders 表有哪些列"),
                AiChatMessage.assistantToolCalls(null,
                        List.of(new AiToolCall("call_1", "metadata.table_detail", "{\"tableName\":\"orders\"}"))),
                AiChatMessage.tool("call_1", "metadata.table_detail", "{\"ok\":true}"),
                AiChatMessage.user("再说说索引")
        );

        AiChatResponse response = gateway.chat(new AiChatRequest(messages, null, null, null, null, null));
        assertEquals("已完成", response.message().content());

        JsonNode sent = captured.get().get("messages");
        assertEquals(5, sent.size());
        assertEquals(List.of("system", "user", "assistant", "tool", "user"),
                List.of(sent.get(0).get("role").asText(), sent.get(1).get("role").asText(),
                        sent.get(2).get("role").asText(), sent.get(3).get("role").asText(),
                        sent.get(4).get("role").asText()));

        JsonNode assistant = sent.get(2);
        assertTrue(assistant.get("content").isNull());
        assertEquals(1, assistant.get("tool_calls").size());
        assertEquals("call_1", assistant.get("tool_calls").get(0).get("id").asText());
        assertEquals("function", assistant.get("tool_calls").get(0).get("type").asText());
        // 线上必须是编码后的名字：OpenAI 的 function.name 不允许点号（^[a-zA-Z0-9_-]+$）
        assertEquals("metadata__table_detail",
                assistant.get("tool_calls").get(0).get("function").get("name").asText());
        // arguments 保留原始 JSON 字符串
        assertEquals("{\"tableName\":\"orders\"}",
                assistant.get("tool_calls").get(0).get("function").get("arguments").asText());

        JsonNode toolMessage = sent.get(3);
        assertEquals("call_1", toolMessage.get("tool_call_id").asText());
        // role=tool 的 name 必须与 tool_call 的线上名一致，模型才能对上号
        assertEquals("metadata__table_detail", toolMessage.get("name").asText());
        assertEquals("{\"ok\":true}", toolMessage.get("content").asText());
        server.verify();
    }

    @Test
    void agentChat_consecutiveTurnsBothSendBearerAuthorization() {
        expectOnce(assistantContentResponse("first"));
        expectOnce(assistantContentResponse("second"));

        gateway.chat(agentRequest());
        gateway.chat(agentRequest());

        server.verify();
    }

    // ===== 3. tools 非空时才发送 tools / tool_choice =====

    @Test
    void agentChat_sendsToolsAndDefaultsToolChoiceToAuto() throws Exception {
        AtomicReference<JsonNode> captured = expectOnce(assistantContentResponse("ok"));

        gateway.chat(new AiChatRequest(List.of(AiChatMessage.user("hi")),
                List.of(sampleToolDefinition()), null, null, null, null));

        JsonNode body = captured.get();
        assertEquals(1, body.get("tools").size());
        JsonNode tool = body.get("tools").get(0);
        assertEquals("function", tool.get("type").asText());
        // 回归：曾直接发 "metadata.tables" 导致 DeepSeek 400，工具全线不可用
        assertEquals("metadata__tables", tool.get("function").get("name").asText());
        assertTrue(AiToolNameCodec.isValidWireName(tool.get("function").get("name").asText()));
        assertEquals("列出当前数据库的表", tool.get("function").get("description").asText());
        assertEquals("object", tool.get("function").get("parameters").get("type").asText());
        assertEquals("auto", body.get("tool_choice").asText());
        server.verify();
    }

    @Test
    void agentChat_explicitToolChoiceNoneIsForwarded() throws Exception {
        AtomicReference<JsonNode> captured = expectOnce(assistantContentResponse("ok"));

        gateway.chat(new AiChatRequest(List.of(AiChatMessage.user("hi")),
                List.of(sampleToolDefinition()), AiChatRequest.TOOL_CHOICE_NONE, null, null, null));

        assertEquals("none", captured.get().get("tool_choice").asText());
        server.verify();
    }

    // ===== 4 & 5. tool call name/id/arguments 解析，含多 tool call =====

    @Test
    void agentChat_parsesSingleToolCall() {
        server.expect(requestTo(URL)).andRespond(withSuccess(toolCallResponseJson(), MediaType.APPLICATION_JSON));

        AiChatResponse response = gateway.chat(agentRequest());

        assertTrue(response.hasToolCalls());
        assertFalse(response.hasContent());
        assertFalse(response.isEmpty());
        assertEquals("tool_calls", response.finishReason());
        assertEquals("openai-compatible", response.provider());
        assertEquals("fake-model-v2", response.model());
        AiToolCall call = response.message().toolCalls().get(0);
        assertEquals("call_abc", call.id());
        assertEquals("metadata.tables", call.name());
        assertEquals("{\"namePattern\":\"order\"}", call.arguments());
    }

    @Test
    void agentChat_decodesWireToolNameBackToInternalName() {
        // 模型回显的是我们发出去的线上名（双下划线），注册表按内部点号名查找，
        // 解码缺失会让 runTools 报「工具不存在」
        server.expect(requestTo(URL)).andRespond(withSuccess("""
                {"id":"x","model":"fake-model-v2","choices":[{"finish_reason":"tool_calls","message":{
                "role":"assistant","content":null,
                "tool_calls":[{"id":"call_w","type":"function","function":{"name":"metadata__table_detail","arguments":"{\\"tableName\\":\\"orders\\"}"}}]}}]}
                """, MediaType.APPLICATION_JSON));

        AiChatResponse response = gateway.chat(agentRequest());

        assertTrue(response.hasToolCalls());
        AiToolCall call = response.message().toolCalls().get(0);
        assertEquals("metadata.table_detail", call.name());
        assertEquals("{\"tableName\":\"orders\"}", call.arguments());
    }

    @Test
    void agentChat_parsesMultipleToolCalls() {
        String json = """
                {"choices":[{"finish_reason":"tool_calls","message":{"role":"assistant","content":null,
                "tool_calls":[
                  {"index":0,"id":"call_1","type":"function","function":{"name":"metadata.tables","arguments":"{}"}},
                  {"index":1,"id":"call_2","type":"function","function":{"name":"metadata.table_detail","arguments":"{\\"tableName\\":\\"orders\\"}"}}
                ]}}]}
                """;
        server.expect(requestTo(URL)).andRespond(withSuccess(json, MediaType.APPLICATION_JSON));

        AiChatResponse response = gateway.chat(agentRequest());

        List<AiToolCall> calls = response.message().toolCalls();
        assertEquals(2, calls.size());
        assertEquals("call_1", calls.get(0).id());
        assertEquals("metadata.tables", calls.get(0).name());
        assertEquals("call_2", calls.get(1).id());
        assertEquals("metadata.table_detail", calls.get(1).name());
        assertEquals("{\"tableName\":\"orders\"}", calls.get(1).arguments());
    }

    // ===== 6. 普通 content 解析 =====

    @Test
    void agentChat_parsesPlainContentAndUsage() {
        server.expect(requestTo(URL)).andRespond(withSuccess(assistantContentResponse("普通回答"),
                MediaType.APPLICATION_JSON));

        AiChatResponse response = gateway.chat(agentRequest());

        assertTrue(response.hasContent());
        assertFalse(response.hasToolCalls());
        assertEquals("普通回答", response.message().content());
        assertEquals("assistant", response.message().role());
        assertEquals("stop", response.finishReason());
        assertNotNull(response.usage());
        assertEquals(11, response.usage().getPromptTokens());
        assertEquals(7, response.usage().getCompletionTokens());
        assertEquals(18, response.usage().getTotalTokens());
    }

    // ===== 7. content + tool calls 同时存在 =====

    @Test
    void agentChat_parsesContentAndToolCallsTogether() {
        String json = """
                {"choices":[{"finish_reason":"tool_calls","message":{"role":"assistant","content":"我先查一下表结构",
                "tool_calls":[{"id":"call_9","type":"function","function":{"name":"metadata.tables","arguments":"{}"}}]}}]}
                """;
        server.expect(requestTo(URL)).andRespond(withSuccess(json, MediaType.APPLICATION_JSON));

        AiChatResponse response = gateway.chat(agentRequest());

        assertTrue(response.hasContent());
        assertTrue(response.hasToolCalls());
        assertEquals("我先查一下表结构", response.message().content());
        assertEquals("call_9", response.message().toolCalls().get(0).id());
    }

    // ===== 8. usage 缺失不报空指针 =====

    @Test
    void agentChat_missingUsage_returnsNullUsageWithoutError() {
        server.expect(requestTo(URL))
                .andRespond(withSuccess("{\"choices\":[{\"message\":{\"role\":\"assistant\",\"content\":\"hi\"}}]}",
                        MediaType.APPLICATION_JSON));

        AiChatResponse response = gateway.chat(agentRequest());

        assertNull(response.usage());
        assertEquals("hi", response.message().content());
        assertNull(response.finishReason());
        // model 缺失时回退到 provider 配置的模型
        assertEquals("fake-model", response.model());
    }

    // ===== 9. provider 空响应明确失败 =====

    @Test
    void agentChat_emptyChoices_failsExplicitly() {
        server.expect(requestTo(URL)).andRespond(withSuccess("{\"choices\":[]}", MediaType.APPLICATION_JSON));

        BusinessException ex = assertThrows(BusinessException.class, () -> gateway.chat(agentRequest()));
        assertTrue(ex.getMessage().contains("模型响应为空"));
    }

    @Test
    void agentChat_missingMessage_failsExplicitly() {
        server.expect(requestTo(URL))
                .andRespond(withSuccess("{\"choices\":[{\"finish_reason\":\"stop\"}]}", MediaType.APPLICATION_JSON));

        BusinessException ex = assertThrows(BusinessException.class, () -> gateway.chat(agentRequest()));
        assertTrue(ex.getMessage().contains("模型响应为空"));
    }

    @Test
    void agentChat_contentNullWithoutToolCalls_isReportedAsEmptyNotSuccessText() {
        server.expect(requestTo(URL))
                .andRespond(withSuccess("{\"choices\":[{\"message\":{\"role\":\"assistant\",\"content\":null}}]}",
                        MediaType.APPLICATION_JSON));

        AiChatResponse response = gateway.chat(agentRequest());

        // 网关不把空响应伪装成成功文本；由 Runtime 判定 EMPTY_MODEL_RESPONSE
        assertTrue(response.isEmpty());
        assertFalse(response.hasContent());
        assertFalse(response.hasToolCalls());
    }

    // ===== 10. 4xx / 超时 / 空 body 的失败路径与凭据不外泄 =====

    @Test
    void agentChat_provider4xx_throwsWrappedBusinessExceptionWithoutKeyMaterial() {
        server.expect(requestTo(URL))
                .andRespond(withBadRequest()
                        .body("{\"error\":{\"message\":\"invalid model\"}}")
                        .contentType(MediaType.APPLICATION_JSON));

        BusinessException ex = assertThrows(BusinessException.class, () -> gateway.chat(agentRequest()));
        assertTrue(ex.getMessage().startsWith("模型调用失败"), ex.getMessage());
        // 包装后的异常消息不得携带请求凭据
        assertFalse(ex.getMessage().contains("fake-key"), ex.getMessage());
        assertFalse(ex.getMessage().contains("Bearer"), ex.getMessage());
    }

    @Test
    void agentChat_providerTimeout_failsExplicitlyWithoutKeyMaterial() {
        server.expect(requestTo(URL)).andRespond(request -> {
            throw new ResourceAccessException(
                    "I/O error on POST request for \"" + URL + "\": Read timed out",
                    new SocketTimeoutException("Read timed out"));
        });

        BusinessException ex = assertThrows(BusinessException.class, () -> gateway.chat(agentRequest()));
        assertTrue(ex.getMessage().startsWith("模型调用失败"), ex.getMessage());
        assertTrue(ex.getMessage().contains("timed out"), ex.getMessage());
        assertFalse(ex.getMessage().contains("fake-key"), ex.getMessage());
    }

    @Test
    void agentChat_http200WithEmptyBody_failsExplicitly() {
        server.expect(requestTo(URL)).andRespond(withSuccess("", MediaType.APPLICATION_JSON));

        BusinessException ex = assertThrows(BusinessException.class, () -> gateway.chat(agentRequest()));
        assertTrue(ex.getMessage().contains("模型响应为空"), ex.getMessage());
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void agentChat_providerErrorEchoingRequest_mustNotLeakConfiguredApiKey(CapturedOutput output) {
        // provider 可能同时回显 Authorization 和配置字段，两类凭据都必须在异常出口统一脱敏
        String echoedBearerToken = "provider-echo-token";
        String echo = "{\"error\":\"rejected request Authorization: Bearer " + echoedBearerToken
                + "; apiKey=fake-key\"}";
        server.expect(requestTo(URL))
                .andRespond(withBadRequest().body(echo).contentType(MediaType.APPLICATION_JSON));

        BusinessException ex = assertThrows(BusinessException.class, () -> gateway.chat(agentRequest()));
        // 状态码由 ProviderErrorDescriber 统一成 "HTTP {status}"，不再是 Spring 的 "400 Bad Request"
        assertTrue(ex.getMessage().contains("HTTP 400"), ex.getMessage());
        assertFalse(ex.getMessage().contains(echoedBearerToken), "异常消息泄露 Bearer token: " + ex.getMessage());
        assertFalse(ex.getMessage().contains("fake-key"), "异常消息泄露配置 apiKey: " + ex.getMessage());

        String logs = output.getAll();
        assertTrue(logs.contains("HTTP 400"), logs);
        assertFalse(logs.contains(echoedBearerToken), "日志泄露 Bearer token: " + logs);
        assertFalse(logs.contains("fake-key"), "日志泄露配置 apiKey: " + logs);
        assertFalse(logs.contains("\tat "), "日志不应记录原始异常堆栈: " + logs);
    }

    @Test
    void agentChat_rejectsEmptyMessageList() {
        assertThrows(BusinessException.class,
                () -> gateway.chat(new AiChatRequest(List.of(), null, null, null, null, null)));
        assertThrows(BusinessException.class,
                () -> gateway.chat(new AiChatRequest(null, null, null, null, null, null)));
    }

    @Test
    void agentChat_defaultInterfaceMethodFailsLoudlyForNonAgentGateway() {
        LlmGatewayService legacyOnly = new LlmGatewayService() {
            @Override
            public String chat(String systemPrompt, String userPrompt) {
                return null;
            }

            @Override
            public String chat(String systemPrompt, String userPrompt, String provider) {
                return null;
            }

            @Override
            public ChatResult chatWithUsage(String systemPrompt, String userPrompt, String provider) {
                return null;
            }

            @Override
            public ChatResult chatWithUsage(String systemPrompt, String userPrompt, String provider,
                                            Integer maxTokens, Double temperature) {
                return null;
            }

            @Override
            public void chatStream(String systemPrompt, String userPrompt, String provider, Double temperature,
                                   java.util.function.Consumer<String> onToken, Runnable onComplete,
                                   java.util.function.Consumer<Throwable> onError) {
            }

            @Override
            public String[] listProviders() {
                return new String[0];
            }

            @Override
            public String defaultProvider() {
                return null;
            }
        };

        assertThrows(UnsupportedOperationException.class, () -> legacyOnly.chat(agentRequest()));
    }

    // ===== helpers =====

    private AiChatRequest agentRequest() {
        return new AiChatRequest(List.of(AiChatMessage.user("hi")),
                List.of(sampleToolDefinition()), null, null, null, null);
    }

    private static AiToolDefinition sampleToolDefinition() {
        Map<String, Object> schema = new LinkedHashMap<>();
        schema.put("type", "object");
        schema.put("properties", Map.of("namePattern", Map.of("type", "string")));
        return AiToolDefinition.readOnly("metadata.tables", "列出当前数据库的表", schema, true);
    }

    private AtomicReference<JsonNode> expectOnce(String responseJson) {
        AtomicReference<JsonNode> captured = new AtomicReference<>();
        server.expect(requestTo(URL))
                .andExpect(header("Authorization", "Bearer fake-key"))
                .andExpect(request -> captured.set(
                        MAPPER.readTree(((org.springframework.mock.http.client.MockClientHttpRequest) request)
                                .getBodyAsString())))
                .andRespond(withSuccess(responseJson, MediaType.APPLICATION_JSON));
        return captured;
    }

    private static String assistantContentResponse(String content) {
        return "{\"model\":\"fake-model\",\"choices\":[{\"finish_reason\":\"stop\",\"message\":{\"role\":\"assistant\","
                + "\"content\":\"" + content + "\"}}],"
                + "\"usage\":{\"prompt_tokens\":11,\"completion_tokens\":7,\"total_tokens\":18}}";
    }

    private static String toolCallResponseJson() {
        return """
                {"model":"fake-model-v2","choices":[{"finish_reason":"tool_calls","message":{"role":"assistant","content":null,
                "tool_calls":[{"id":"call_abc","type":"function","function":{"name":"metadata.tables","arguments":"{\\"namePattern\\":\\"order\\"}"}}]}}]}
                """;
    }
}
