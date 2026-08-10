package com.magicsqlai.mcp;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.GlobalExceptionHandler;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * MCP Streamable HTTP 传输层行为矩阵。
 *
 * <p>用 standalone MockMvc：装 McpController + McpExceptionHandler + GlobalExceptionHandler，
 * 全局处理器必须一起挂上，否则框架兜底会掩盖真实的 advice 优先级问题，
 * 不起 Spring 上下文——这些断言全是协议/状态码语义，跟数据库无关。</p>
 */
class McpControllerTest {

    private static final String PATH = "/api/mcp";
    private static final String COMBINED_ACCEPT = "application/json, text/event-stream";

    private final ObjectMapper objectMapper = new ObjectMapper();
    private McpProperties properties;
    private McpToolService toolService;
    private McpProtocolService protocolService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        properties = new McpProperties();
        toolService = mock(McpToolService.class);
        when(toolService.listTools()).thenReturn(List.of(
                new McpToolDefinition("sql.execute_select", "read", objectMapper.createObjectNode(),
                        McpToolAccess.READ),
                new McpToolDefinition("sql.execute_update", "write", objectMapper.createObjectNode(),
                        McpToolAccess.WRITE)));
        when(toolService.findTool(any())).thenReturn(java.util.Optional.empty());
        protocolService = new McpProtocolService(toolService, properties, objectMapper);
        rebuild();
    }

    private void rebuild() {
        McpOriginPolicy originPolicy = new McpOriginPolicy(properties);
        McpController controller = new McpController(protocolService, toolService, properties,
                originPolicy, objectMapper);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                // 必须同时挂上全局处理器：它会把异常包成 HTTP 200 + Result，
                // 只挂 MCP 处理器的话，框架兜底行为会掩盖真实的优先级问题（DELETE 曾因此假绿）。
                .setControllerAdvice(new McpExceptionHandler(objectMapper), new GlobalExceptionHandler())
                .addPlaceholderValue("app.mcp.path", PATH)
                .build();
    }

    // === GET: Accept 协商 ===

    @Test
    void getWithJsonAcceptReturnsInfo() throws Exception {
        mockMvc.perform(get(PATH).accept(MediaType.APPLICATION_JSON))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.name").value("magic-sql-ai-mcp"))
                .andExpect(jsonPath("$.transport").value("streamable-http"))
                .andExpect(jsonPath("$.tools").value(2));
    }

    @Test
    void getWithoutAcceptReturnsInfo() throws Exception {
        mockMvc.perform(get(PATH))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transport").value("streamable-http"));
    }

    @Test
    void getWithWildcardAcceptReturnsInfo() throws Exception {
        mockMvc.perform(get(PATH).header(HttpHeaders.ACCEPT, "*/*"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.endpoint").value(PATH));
    }

    @Test
    void getWithEventStreamAcceptReturns405() throws Exception {
        // 本服务端没有 SSE 响应流，明确 405 比挂住客户端好。
        mockMvc.perform(get(PATH).header(HttpHeaders.ACCEPT, "text/event-stream"))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(header().string(HttpHeaders.ALLOW, "POST"))
                .andExpect(jsonPath("$.error.code").value(-32600));
    }

    @Test
    void getWithCombinedAcceptContainingEventStreamReturns405() throws Exception {
        mockMvc.perform(get(PATH).header(HttpHeaders.ACCEPT, COMBINED_ACCEPT))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(header().string(HttpHeaders.ALLOW, "POST"));
    }

    @Test
    void infoToolCountMatchesVisibleToolsWhenWriteDisabled() throws Exception {
        when(toolService.listTools()).thenReturn(List.of(
                new McpToolDefinition("sql.execute_select", "read", objectMapper.createObjectNode(),
                        McpToolAccess.READ)));

        mockMvc.perform(get(PATH))
                .andExpect(status().isOk())
                // info.tools 必须跟 tools/list 可见数量一致，否则设置页和客户端显示两个数字。
                .andExpect(jsonPath("$.tools").value(1));
    }

    @Test
    void infoReportsWriteEnabledFlag() throws Exception {
        properties.setWriteEnabled(false);
        rebuild();

        mockMvc.perform(get(PATH))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.writeEnabled").value(false));
    }

    // === POST: Accept 与 Content-Type ===

    @Test
    void postWithCombinedAcceptIsNotRejected() throws Exception {
        // MCP 客户端普遍发这个组合值，声明 produces 会让它变 406。
        mockMvc.perform(post(PATH)
                        .header(HttpHeaders.ACCEPT, COMBINED_ACCEPT)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.result").exists());
    }

    @Test
    void postWithEventStreamOnlyAcceptStillReturnsJson() throws Exception {
        // 响应体永远是 JSON；Accept 不影响 POST 的处理方式。
        mockMvc.perform(post(PATH)
                        .header(HttpHeaders.ACCEPT, "text/event-stream")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON));
    }

    @Test
    void postWithNonJsonContentTypeReturns415() throws Exception {
        mockMvc.perform(post(PATH)
                        .contentType(MediaType.TEXT_PLAIN)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}"))
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(jsonPath("$.error.code").value(-32600));
    }

    @Test
    void postWithMalformedJsonReturnsParseError() throws Exception {
        mockMvc.perform(post(PATH)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{not json"))
                .andExpect(status().isBadRequest())
                // 全局 handler 会返回 HTTP 200 + Result 包装，客户端解析不了，
                // 所以 MCP 必须有自己的 handler。
                .andExpect(jsonPath("$.jsonrpc").value("2.0"))
                .andExpect(jsonPath("$.error.code").value(-32700));
    }

    // === 批量与 notification ===

    @Test
    void emptyBatchArrayReturnsInvalidRequest() throws Exception {
        // 旧实现返回 202（把空数组当成「全是通知」），规范要求 -32600。
        mockMvc.perform(post(PATH)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("[]"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value(-32600))
                .andExpect(jsonPath("$.id").isEmpty());
    }

    @Test
    void batchResponsesKeepRequestOrder() throws Exception {
        mockMvc.perform(post(PATH)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                [{"jsonrpc":"2.0","id":"a","method":"ping"},
                                 {"jsonrpc":"2.0","id":"b","method":"ping"},
                                 {"jsonrpc":"2.0","id":"c","method":"ping"}]
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value("a"))
                .andExpect(jsonPath("$[1].id").value("b"))
                .andExpect(jsonPath("$[2].id").value("c"));
    }

    @Test
    void batchOfOnlyNotificationsReturns202WithEmptyBody() throws Exception {
        mockMvc.perform(post(PATH)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                [{"jsonrpc":"2.0","method":"notifications/initialized"},
                                 {"jsonrpc":"2.0","method":"notifications/cancelled"}]
                                """))
                .andExpect(status().isAccepted())
                .andExpect(content().string(""));
    }

    @Test
    void batchMixingNotificationAndRequestReturnsOnlyRequestResponses() throws Exception {
        mockMvc.perform(post(PATH)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                [{"jsonrpc":"2.0","method":"notifications/initialized"},
                                 {"jsonrpc":"2.0","id":"only","method":"ping"}]
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value("only"));
    }

    @Test
    void singleNotificationReturns202WithEmptyBody() throws Exception {
        mockMvc.perform(post(PATH)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}"))
                .andExpect(status().isAccepted())
                .andExpect(content().string(""));
    }

    @Test
    void batchElementThatIsNotAnObjectBecomesInvalidRequestEntry() throws Exception {
        mockMvc.perform(post(PATH)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("[\"nonsense\",{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}]"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].error.code").value(-32600))
                .andExpect(jsonPath("$[1].result").exists());
    }

    @Test
    void nonObjectNonArrayBodyReturnsInvalidRequest() throws Exception {
        mockMvc.perform(post(PATH)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("\"just a string\""))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value(-32600));
    }

    @Test
    void bodyWithoutMethodReturnsInvalidRequest() throws Exception {
        mockMvc.perform(post(PATH)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.error.code").value(-32600))
                .andExpect(jsonPath("$.id").value(1));
    }

    // === MCP-Protocol-Version 头 ===

    @Test
    void missingProtocolVersionHeaderIsAccepted() throws Exception {
        // 规范要求：缺失该头按 LEGACY_DEFAULT 处理，不能拒绝。
        mockMvc.perform(post(PATH)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}"))
                .andExpect(status().isOk());
    }

    @Test
    void everySupportedProtocolVersionHeaderIsAccepted() throws Exception {
        for (String version : McpProtocolVersions.SUPPORTED) {
            mockMvc.perform(post(PATH)
                            .header("MCP-Protocol-Version", version)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}"))
                    .andExpect(status().isOk());
        }
    }

    @Test
    void unsupportedProtocolVersionHeaderReturns400WithSupportedList() throws Exception {
        mockMvc.perform(post(PATH)
                        .header("MCP-Protocol-Version", "1999-01-01")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value(-32600))
                .andExpect(jsonPath("$.error.message",
                        org.hamcrest.Matchers.containsString(McpProtocolVersions.LATEST)));
    }

    @Test
    void initializeIsNotRejectedForUnsupportedVersionHeader() throws Exception {
        // initialize 阶段版本还没协商完，头里的值不作为拒绝依据。
        mockMvc.perform(post(PATH)
                        .header("MCP-Protocol-Version", "1999-01-01")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.result.protocolVersion").value(McpProtocolVersions.LATEST));
    }

    // === 开关 / 令牌 / Origin ===

    @Test
    void disabledEndpointReturns404ForBothMethods() throws Exception {
        properties.setEnabled(false);
        rebuild();

        mockMvc.perform(get(PATH)).andExpect(status().isNotFound());
        mockMvc.perform(post(PATH)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}"))
                .andExpect(status().isNotFound());
    }

    @Test
    void missingTokenReturns401WhenTokenConfigured() throws Exception {
        properties.setAuthToken("s3cret");
        rebuild();

        mockMvc.perform(post(PATH)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().exists(HttpHeaders.WWW_AUTHENTICATE))
                // 响应体不回显收到的令牌。
                .andExpect(content().string(org.hamcrest.Matchers.not(
                        org.hamcrest.Matchers.containsString("s3cret"))));
    }

    @Test
    void bearerTokenIsAccepted() throws Exception {
        properties.setAuthToken("s3cret");
        rebuild();

        mockMvc.perform(post(PATH)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer s3cret")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}"))
                .andExpect(status().isOk());
    }

    @Test
    void xMcpTokenHeaderIsAccepted() throws Exception {
        properties.setAuthToken("s3cret");
        rebuild();

        mockMvc.perform(get(PATH).header("X-MCP-Token", "s3cret"))
                .andExpect(status().isOk());
    }

    @Test
    void wrongTokenReturns401() throws Exception {
        properties.setAuthToken("s3cret");
        rebuild();

        mockMvc.perform(get(PATH).header("X-MCP-Token", "wrong"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void requestWithoutOriginIsAllowed() throws Exception {
        // Claude Code / Codex CLI 不发 Origin，拒绝会直接打死这些客户端。
        mockMvc.perform(post(PATH)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}"))
                .andExpect(status().isOk());
    }

    @Test
    void nullOriginIsAllowed() throws Exception {
        // Electron 打包后渲染进程走 file://，浏览器发字面量 null。
        mockMvc.perform(post(PATH)
                        .header(HttpHeaders.ORIGIN, "null")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}"))
                .andExpect(status().isOk());
    }

    @Test
    void loopbackOriginOnAnyPortIsAllowed() throws Exception {
        for (String origin : List.of("http://localhost:3000", "http://127.0.0.1:5173",
                "http://localhost:61234")) {
            mockMvc.perform(get(PATH).header(HttpHeaders.ORIGIN, origin))
                    .andExpect(status().isOk());
        }
    }

    @Test
    void spoofedLocalhostOriginIsRejected() throws Exception {
        // contains("localhost") 式的判断会放行这个域名。
        mockMvc.perform(get(PATH).header(HttpHeaders.ORIGIN, "http://localhost.evil.com"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error.code").value(-32600));
    }

    @Test
    void remoteOriginIsRejected() throws Exception {
        mockMvc.perform(post(PATH)
                        .header(HttpHeaders.ORIGIN, "https://evil.example.com")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}"))
                .andExpect(status().isForbidden());
    }

    @Test
    void originCheckCanBeDisabled() throws Exception {
        properties.setOriginCheckEnabled(false);
        rebuild();

        mockMvc.perform(get(PATH).header(HttpHeaders.ORIGIN, "https://evil.example.com"))
                .andExpect(status().isOk());
    }

    @Test
    void unsupportedHttpMethodReturns405() throws Exception {
        mockMvc.perform(delete(PATH))
                .andExpect(status().isMethodNotAllowed());
    }

    /**
     * DELETE 必须返回 JSON-RPC 错误体，而不是全局处理器的 {@code Result}。
     * 只声明 GET/POST 时异常在映射阶段抛出，会被全局处理器包成 HTTP 200，客户端解析失败。
     */
    @Test
    void unsupportedHttpMethodReturnsJsonRpcBodyNotGlobalResult() throws Exception {
        mockMvc.perform(delete(PATH))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(header().string(HttpHeaders.ALLOW, "GET, POST"))
                .andExpect(jsonPath("$.jsonrpc").value("2.0"))
                .andExpect(jsonPath("$.error.code").value(McpProtocolException.INVALID_REQUEST))
                .andExpect(jsonPath("$.error.message").value(org.hamcrest.Matchers.containsString("DELETE")))
                .andExpect(jsonPath("$.code").doesNotExist())
                .andExpect(jsonPath("$.traceId").doesNotExist());
    }

    @Test
    void putAndPatchAlsoReturnJsonRpc405() throws Exception {
        mockMvc.perform(put(PATH))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(jsonPath("$.error.code").value(McpProtocolException.INVALID_REQUEST))
                .andExpect(jsonPath("$.code").doesNotExist());

        mockMvc.perform(patch(PATH))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(jsonPath("$.error.code").value(McpProtocolException.INVALID_REQUEST))
                .andExpect(jsonPath("$.code").doesNotExist());
    }
}
