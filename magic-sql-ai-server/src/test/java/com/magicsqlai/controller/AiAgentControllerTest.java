package com.magicsqlai.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.config.AiAgentProperties;
import com.magicsqlai.dto.agent.AiAgentErrorCode;
import com.magicsqlai.dto.agent.AiAgentEventType;
import com.magicsqlai.dto.agent.AiAgentRunRequest;
import com.magicsqlai.dto.agent.AiToolDefinition;
import com.magicsqlai.service.agent.AiAgentEventSink;
import com.magicsqlai.service.agent.AiAgentEventTransport;
import com.magicsqlai.service.agent.AiAgentRun;
import com.magicsqlai.service.agent.AiAgentRuntimeService;
import com.magicsqlai.service.tool.AiTool;
import com.magicsqlai.service.tool.AiToolContext;
import com.magicsqlai.service.tool.AiToolRegistry;
import com.magicsqlai.service.tool.AiToolResult;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Agent HTTP 入口（开发指导 §9.1 / §9.2）。
 *
 * <p>用 standalone MockMvc + 替身 Runtime：只断言协议层——SSE 报文格式、拒绝路径的终态事件、
 * 取消幂等和 capabilities，不起 Spring 上下文也不碰数据库。
 */
class AiAgentControllerTest {

    private static final String RUNS = "/api/ai/agent/runs";
    private static final ObjectMapper MAPPER = new ObjectMapper();

    /** 记录调用参数的 Runtime 替身，可切换为「启动即拒绝」。 */
    private static final class StubRuntime implements AiAgentRuntimeService {
        private final List<AiAgentRunRequest> started = new ArrayList<>();
        private final List<String> cancelled = new ArrayList<>();
        private final AtomicReference<AiAgentEventTransport> lastTransport = new AtomicReference<>();
        private RuntimeException rejectWith;
        private boolean cancelAccepted = true;
        private String runId = "run-stub";

        @Override
        public AiAgentRun start(AiAgentRunRequest request, AiAgentEventTransport transport) {
            started.add(request);
            lastTransport.set(transport);
            if (rejectWith != null) {
                throw rejectWith;
            }
            return new AiAgentRun(runId, "conv-stub", AiAgentRunRequest.AiAgentRunContext.empty(),
                    request == null ? null : request.trimmedPrompt(), null, 12, 0L, 300_000L,
                    new AiAgentEventSink("conv-stub", runId, transport));
        }

        @Override
        public AiAgentRun execute(AiAgentRunRequest request, AiAgentEventTransport transport) {
            return start(request, transport);
        }

        @Override
        public boolean cancel(String id) {
            cancelled.add(id);
            return cancelAccepted;
        }
    }

    private StubRuntime runtime;
    private AiAgentProperties properties;
    private AiAgentController controller;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        runtime = new StubRuntime();
        properties = new AiAgentProperties();
        rebuild(registryOf("listTables", "describeTable"));
    }

    private void rebuild(AiToolRegistry registry) {
        controller = new AiAgentController(runtime, properties, registry);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    private static AiToolRegistry registryOf(String... names) {
        List<AiTool> tools = new ArrayList<>();
        for (String name : names) {
            tools.add(new AiTool() {
                @Override
                public AiToolDefinition definition() {
                    return AiToolDefinition.readOnly(name, "desc-" + name, Map.of("type", "object"), true);
                }

                @Override
                public AiToolResult execute(AiToolContext context, JsonNode arguments) {
                    return AiToolResult.ok(Map.of(), "ok");
                }
            });
        }
        return new AiToolRegistry(tools);
    }

    private MvcResult postRun(String body) throws Exception {
        return mockMvc.perform(post(RUNS)
                        .contentType(MediaType.APPLICATION_JSON)
                        .accept(MediaType.TEXT_EVENT_STREAM)
                        .content(body))
                .andExpect(status().isOk())
                .andReturn();
    }

    /** 按 UTF-8 读取 SSE 报文：SSE 规范固定 UTF-8，不能依赖 servlet 默认字符集。 */
    private static String sseBody(MvcResult result) {
        return new String(result.getResponse().getContentAsByteArray(), StandardCharsets.UTF_8);
    }

    /** 从 SSE 报文里抽出 data: 行并解析成 JSON envelope。 */
    private static List<JsonNode> parseSse(String raw) {
        List<JsonNode> events = new ArrayList<>();
        for (String line : raw.split("\\R")) {
            if (line.startsWith("data:")) {
                try {
                    events.add(MAPPER.readTree(line.substring("data:".length()).trim()));
                } catch (Exception e) {
                    throw new IllegalStateException("SSE data 不是合法 JSON: " + line, e);
                }
            }
        }
        return events;
    }

    @Test
    void createRunDelegatesRequestToRuntimeAndKeepsStreamOpen() throws Exception {
        String body = """
                {"conversationId":"conv-1","prompt":"查看 orders 表结构",
                 "context":{"dataSourceId":7,"databaseName":"sales","schemaName":"public","workbenchTabId":"tab-1"}}
                """;

        MvcResult result = postRun(body);

        assertThat(result.getRequest().isAsyncStarted()).isTrue();
        assertThat(runtime.started).hasSize(1);
        AiAgentRunRequest seen = runtime.started.get(0);
        assertThat(seen.conversationId()).isEqualTo("conv-1");
        assertThat(seen.prompt()).isEqualTo("查看 orders 表结构");
        assertThat(seen.contextOrEmpty().dataSourceId()).isEqualTo(7L);
        assertThat(seen.contextOrEmpty().databaseName()).isEqualTo("sales");
        assertThat(seen.contextOrEmpty().schemaName()).isEqualTo("public");
        assertThat(seen.contextOrEmpty().workbenchTabId()).isEqualTo("tab-1");
        // 正常启动阶段控制器自己不吐事件，全部由 Runtime 通过 sink 发出
        assertThat(runtime.cancelled).isEmpty();
    }

    @Test
    void createRunAcceptsMissingContextAndProvider() throws Exception {
        postRun("{\"prompt\":\"hi\"}");

        AiAgentRunRequest seen = runtime.started.get(0);
        assertThat(seen.conversationId()).isNull();
        assertThat(seen.provider()).isNull();
        assertThat(seen.context()).isNull();
        // contextOrEmpty 兜底，Runtime 不必自己判空
        assertThat(seen.contextOrEmpty().dataSourceId()).isNull();
    }

    @Test
    void emitterTimeoutLeavesHeadroomOverRunTimeoutSoTerminalEventAlwaysArrives() throws Exception {
        properties.setRunTimeoutMs(60_000L);

        var emitter = controller.createRun(new AiAgentRunRequest(null, "hi", null, null, null),
                new org.springframework.mock.web.MockHttpServletResponse());

        assertThat(emitter.getTimeout()).isGreaterThan(properties.getRunTimeoutMs());
    }

    @Test
    void clientDisconnectCancelsRunSoToolsStopRunningInBackground() throws Exception {
        MvcResult result = postRun("{\"prompt\":\"hi\"}");
        assertThat(runtime.cancelled).isEmpty();

        // 结束异步上下文 == 客户端断开/流关闭，emitter.onCompletion 应触发取消
        result.getRequest().getAsyncContext().complete();

        assertThat(runtime.cancelled).containsExactly("run-stub");
    }

    @Test
    void rejectedRunStillEmitsTerminalRunFailedInsteadOfHttpError() throws Exception {
        runtime.rejectWith = new BusinessException("请输入你的问题");

        MvcResult result = postRun("{\"prompt\":\"   \"}");

        List<JsonNode> events = parseSse(sseBody(result));
        assertThat(events).hasSize(1);
        JsonNode event = events.get(0);
        assertThat(event.path("eventId").asLong()).isEqualTo(1L);
        assertThat(event.path("event").asText()).isEqualTo(AiAgentEventType.RUN_FAILED);
        assertThat(event.path("data").path("errorCode").asText())
                .isEqualTo(AiAgentErrorCode.INVALID_REQUEST.code());
        assertThat(event.path("data").path("errorMessage").asText()).isEqualTo("请输入你的问题");
        // 拒绝也是终态事件，前端只需实现一套状态机
        assertThat(AiAgentEventType.isTerminal(event.path("event").asText())).isTrue();
    }

    @Test
    void rejectionEnvelopeCarriesSseIdAndEventNameHeaders() throws Exception {
        runtime.rejectWith = new BusinessException("并发已满");

        MvcResult result = postRun("{\"prompt\":\"hi\"}");

        String raw = sseBody(result);
        assertThat(raw).contains("id:1").contains("event:" + AiAgentEventType.RUN_FAILED);
        // 响应必须自带 UTF-8，否则中文提示在容器默认字符集下会变成 ?
        assertThat(result.getResponse().getContentType()).contains("text/event-stream");
        assertThat(result.getResponse().getCharacterEncoding()).isEqualToIgnoringCase("UTF-8");
        assertThat(raw).contains("并发已满");
    }

    @Test
    void unexpectedRuntimeFailureIsMaskedWithoutLeakingStackTraceOrSecrets() throws Exception {
        runtime.rejectWith = new IllegalStateException(
                "java.sql.SQLException: jdbc:mysql://h/db?password=secret at com.magicsqlai.Foo.bar");

        MvcResult result = postRun("{\"prompt\":\"hi\"}");

        JsonNode event = parseSse(sseBody(result)).get(0);
        assertThat(event.path("event").asText()).isEqualTo(AiAgentEventType.RUN_FAILED);
        String message = event.path("data").path("errorMessage").asText();
        assertThat(message).isEqualTo("AI 助手启动失败");
        assertThat(sseBody(result))
                .doesNotContain("secret")
                .doesNotContain("SQLException")
                .doesNotContain("jdbc:mysql");
    }

    @Test
    void cancelReturnsCancellingForLiveRun() throws Exception {
        mockMvc.perform(post(RUNS + "/run-1/cancel"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.runId").value("run-1"))
                .andExpect(jsonPath("$.data.accepted").value(true))
                .andExpect(jsonPath("$.data.status").value("CANCELLING"));

        assertThat(runtime.cancelled).containsExactly("run-1");
    }

    /**
     * 前端 {@code cancelAgentRun} 打的就是 POST /runs/{id}/cancel。曾经后端只有
     * DELETE /runs/{id}，请求在 handler mapping 阶段就抛 HttpRequestMethodNotSupportedException，
     * 被 GlobalExceptionHandler 包成 HTTP 200 + code=405，于是取消从未真正执行，
     * 前端还会闪一条"不支持的请求方法"通知。这条用例锁死规范路由 —— code 必须是 200 而非 405，
     * 且 runtime.cancel 必须真的被调到。
     */
    @Test
    void cancelUsesFrontendContractRouteAndIsNotSwallowedAs405() throws Exception {
        mockMvc.perform(post(RUNS + "/run-contract/cancel"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("不支持的请求方法"))))
                .andExpect(jsonPath("$.data.status").value("CANCELLING"));

        assertThat(runtime.cancelled).containsExactly("run-contract");
    }

    /** DELETE /runs/{id} 是兼容别名（Python 回归与 Kimi 测试指导在用），行为必须与 POST 一致。 */
    @Test
    void cancelDeleteAliasBehavesIdenticallyToCanonicalRoute() throws Exception {
        mockMvc.perform(delete(RUNS + "/run-alias"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.runId").value("run-alias"))
                .andExpect(jsonPath("$.data.accepted").value(true))
                .andExpect(jsonPath("$.data.status").value("CANCELLING"));

        assertThat(runtime.cancelled).containsExactly("run-alias");
    }

    @Test
    void cancelIsIdempotentAndUnknownRunReportsNotRunning() throws Exception {
        mockMvc.perform(post(RUNS + "/run-1/cancel")).andExpect(status().isOk());
        runtime.cancelAccepted = false;

        // 重复取消不报错，前端可以无脑重试
        mockMvc.perform(post(RUNS + "/run-1/cancel"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accepted").value(false))
                .andExpect(jsonPath("$.data.status").value("NOT_RUNNING"));
        mockMvc.perform(post(RUNS + "/run-never-existed/cancel"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accepted").value(false));

        assertThat(runtime.cancelled).containsExactly("run-1", "run-1", "run-never-existed");
    }

    @Test
    void capabilitiesExposeRuntimeLimitsAndFullEventList() throws Exception {
        properties.setMaxTurns(20);
        properties.setToolTimeoutMs(15_000L);

        mockMvc.perform(get("/api/ai/agent/capabilities"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.toolsEnabled").value(true))
                .andExpect(jsonPath("$.data.maxTurns").value(20))
                .andExpect(jsonPath("$.data.toolTimeoutMs").value(15_000))
                .andExpect(jsonPath("$.data.tools[0]").value("listTables"))
                .andExpect(jsonPath("$.data.tools[1]").value("describeTable"));

        Map<String, Object> data = controller.capabilities().getData();
        @SuppressWarnings("unchecked")
        List<String> events = (List<String>) data.get("events");
        assertThat(events).containsExactlyElementsOf(AiAgentEventType.ALL_EVENTS)
                .contains("tool.started", "tool.completed", "tool.failed", "context.compacted");
    }

    @Test
    void capabilitiesReportNoToolsWhenToolsAreDisabled() throws Exception {
        properties.setToolsEnabled(false);

        mockMvc.perform(get("/api/ai/agent/capabilities"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.toolsEnabled").value(false))
                .andExpect(jsonPath("$.data.tools").isEmpty());
    }

    @Test
    void capabilitiesNeverLeakPromptTemplateOrCredentialConfiguration() throws Exception {
        String body = mockMvc.perform(get("/api/ai/agent/capabilities"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();

        assertThat(body).doesNotContain("systemPrompt").doesNotContain("apiKey")
                .doesNotContain("baseUrl").doesNotContain("sk-");
    }

    @Test
    void capabilitiesExposeTerminalEventsConsistentWithFullEventList() throws Exception {
        mockMvc.perform(get("/api/ai/agent/capabilities"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.terminalEvents").isArray());

        Map<String, Object> data = controller.capabilities().getData();
        @SuppressWarnings("unchecked")
        Collection<String> terminal = (Collection<String>) data.get("terminalEvents");
        @SuppressWarnings("unchecked")
        List<String> events = (List<String>) data.get("events");
        assertThat(terminal).containsExactlyInAnyOrder(
                "run.completed", "run.failed", "run.cancelled");
        // 终态事件必须落在全集里，且与 isTerminal 判定口径一致，前端状态机才能只对齐一处
        assertThat(events).containsAll(terminal);
        assertThat(terminal).allMatch(AiAgentEventType::isTerminal);
    }

    @Test
    void acceptedRunResponseDeclaresUtf8EventStreamContentType() throws Exception {
        MvcResult result = postRun("{\"prompt\":\"hi\"}");

        // 拒绝路径已有同样断言，这里钉死正常启动路径：没有 UTF-8 时中文事件在容器默认字符集下会变成 ?
        assertThat(result.getResponse().getContentType()).contains("text/event-stream");
        assertThat(result.getResponse().getCharacterEncoding()).isEqualToIgnoringCase("UTF-8");
    }

    @Test
    void emitterTimeoutCancelsRunSoBackgroundToolsStop() throws Exception {
        SseEmitter emitter = controller.createRun(new AiAgentRunRequest(null, "hi", null, null, null),
                new org.springframework.mock.web.MockHttpServletResponse());
        assertThat(runtime.cancelled).isEmpty();

        fireTimeout(emitter);

        assertThat(runtime.cancelled).containsExactly("run-stub");
    }

    @Test
    void emitterErrorCancelsRunSoBackgroundToolsStop() throws Exception {
        SseEmitter emitter = controller.createRun(new AiAgentRunRequest(null, "hi", null, null, null),
                new org.springframework.mock.web.MockHttpServletResponse());
        assertThat(runtime.cancelled).isEmpty();

        fireError(emitter, new IOException("Broken pipe"));

        assertThat(runtime.cancelled).containsExactly("run-stub");
    }

    @Test
    void emitterCompletionCancelsRunSoBackgroundToolsStop() throws Exception {
        SseEmitter emitter = controller.createRun(new AiAgentRunRequest(null, "hi", null, null, null),
                new org.springframework.mock.web.MockHttpServletResponse());
        assertThat(runtime.cancelled).isEmpty();

        fireCompletion(emitter);

        assertThat(runtime.cancelled).containsExactly("run-stub");
    }

    /**
     * standalone MockMvc 不会模拟容器超时，直接触发 emitter 内部已注册的超时回调来验证接线
     * （与 {@code emitterTimeoutLeavesHeadroomOverRunTimeoutSoTerminalEventAlwaysArrives} 一样绕过 MVC 流程）。
     */
    private static void fireTimeout(SseEmitter emitter) throws Exception {
        Field field = ResponseBodyEmitter.class.getDeclaredField("timeoutCallback");
        field.setAccessible(true);
        ((Runnable) field.get(emitter)).run();
    }

    /** 同上：容器写失败才会走 onError，MockMvc 模拟不了，直接触发已注册的错误回调。 */
    private static void fireError(SseEmitter emitter, Throwable failure) throws Exception {
        Field field = ResponseBodyEmitter.class.getDeclaredField("errorCallback");
        field.setAccessible(true);
        @SuppressWarnings("unchecked")
        Consumer<Throwable> callback = (Consumer<Throwable>) field.get(emitter);
        callback.accept(failure);
    }

    /** 同上：直接触发 onCompletion，避免只依赖 MockMvc 异步上下文对容器行为的模拟。 */
    private static void fireCompletion(SseEmitter emitter) throws Exception {
        Field field = ResponseBodyEmitter.class.getDeclaredField("completionCallback");
        field.setAccessible(true);
        ((Runnable) field.get(emitter)).run();
    }
}
