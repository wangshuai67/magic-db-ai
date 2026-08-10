package com.magicsqlai.service.tool;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.dto.agent.AiToolDefinition;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * {@link AiToolRegistry} 单元测试。
 *
 * <p>覆盖阶段 B 必测项：工具名唯一、未注册工具拒绝、cancel 前置检查、参数异常映射、
 * 结果裁剪、异常脱敏。
 */
class AiToolRegistryTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    // ── 注册 ────────────────────────────────────────────────────────────────

    @Test
    void shouldRejectDuplicateToolNames() {
        IllegalStateException error = assertThrows(IllegalStateException.class,
                () -> new AiToolRegistry(List.of(new StubTool("dup"), new StubTool("dup"))));
        assertTrue(error.getMessage().contains("dup"), error.getMessage());
    }

    @Test
    void shouldRejectToolWithoutName() {
        assertThrows(IllegalStateException.class,
                () -> new AiToolRegistry(List.of(new StubTool("  "))));
    }

    @Test
    void shouldExposeDefinitionsInRegistrationOrder() {
        AiToolRegistry registry = new AiToolRegistry(
                List.of(new StubTool("a.first"), new StubTool("b.second")));

        List<AiToolDefinition> definitions = registry.definitions();
        assertEquals(2, registry.size());
        assertEquals("a.first", definitions.get(0).name());
        assertEquals("b.second", definitions.get(1).name());
        assertTrue(registry.contains("a.first"));
        assertFalse(registry.contains("missing"));
        assertTrue(registry.definition("b.second").isPresent());
        assertTrue(registry.definition(null).isEmpty());
    }

    @Test
    void shouldTolerateEmptyToolList() {
        assertEquals(0, new AiToolRegistry(null).size());
        assertEquals(0, new AiToolRegistry(List.of()).size());
    }

    // ── 调用 ────────────────────────────────────────────────────────────────

    @Test
    void shouldRejectUnregisteredTool() {
        AiToolRegistry registry = new AiToolRegistry(List.of(new StubTool("known")));

        AiToolResult result = registry.invoke("unknown", AiToolContext.of(1L, "db", null), null);

        assertFalse(result.ok());
        assertEquals(AiToolErrorCode.TOOL_NOT_FOUND, result.errorCode());
        assertTrue(result.errorMessage().contains("unknown"));
    }

    @Test
    void shouldRejectNullToolName() {
        AiToolRegistry registry = new AiToolRegistry(List.of(new StubTool("known")));

        AiToolResult result = registry.invoke(null, AiToolContext.of(1L, null, null), null);

        assertEquals(AiToolErrorCode.TOOL_NOT_FOUND, result.errorCode());
    }

    @Test
    void shouldNotStartToolWhenRunAlreadyCancelled() {
        AtomicInteger invocations = new AtomicInteger();
        StubTool tool = new StubTool("cancel.check");
        tool.onExecute = args -> {
            invocations.incrementAndGet();
            return AiToolResult.ok(Map.of("k", "v"), "ok");
        };
        AiToolRegistry registry = new AiToolRegistry(List.of(tool));
        AtomicBoolean cancelled = new AtomicBoolean(true);
        AiToolContext context = new AiToolContext("run-1", "conv-1", 1L, "db", null, null,
                cancelled::get, null);

        AiToolResult result = registry.invoke("cancel.check", context, null);

        assertFalse(result.ok());
        assertEquals(AiToolErrorCode.RUN_CANCELLED, result.errorCode());
        assertEquals(0, invocations.get(), "已取消的 run 不应启动工具");
    }

    @Test
    void shouldRunToolWhenNotCancelled() {
        StubTool tool = new StubTool("cancel.check");
        tool.onExecute = args -> AiToolResult.ok(Map.of("k", "v"), "done");
        AiToolRegistry registry = new AiToolRegistry(List.of(tool));
        AiToolContext context = new AiToolContext("run-1", "conv-1", 1L, "db", null, null,
                () -> false, null);

        AiToolResult result = registry.invoke("cancel.check", context, null);

        assertTrue(result.ok());
        assertEquals("done", result.summary());
    }

    @Test
    void shouldMapArgumentExceptionToArgumentInvalid() {
        StubTool tool = new StubTool("arg.tool");
        tool.onExecute = args -> {
            throw new AiToolArgumentException("缺少必填参数 tableName");
        };
        AiToolRegistry registry = new AiToolRegistry(List.of(tool));

        AiToolResult result = registry.invoke("arg.tool", AiToolContext.of(1L, null, null), null);

        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, result.errorCode());
        assertEquals("缺少必填参数 tableName", result.errorMessage());
    }

    @Test
    void shouldMapBusinessExceptionToExecutionFailed() {
        StubTool tool = new StubTool("biz.tool");
        tool.onExecute = args -> {
            throw new BusinessException("数据源不存在");
        };
        AiToolRegistry registry = new AiToolRegistry(List.of(tool));

        AiToolResult result = registry.invoke("biz.tool", AiToolContext.of(1L, null, null), null);

        assertEquals(AiToolErrorCode.TOOL_EXECUTION_FAILED, result.errorCode());
        assertEquals("数据源不存在", result.errorMessage());
    }

    @Test
    void shouldNotLeakPasswordOrConnectionStringOnFailure() {
        StubTool tool = new StubTool("leak.tool");
        tool.onExecute = args -> {
            throw new IllegalStateException(
                    "connect failed jdbc:mysql://192.0.2.1:3306/sales?user=root&password=Sup3rS3cret"
                            + " apiKey=sk-abcdef123456 Authorization: Bearer tok_abc.def-123");
        };
        AiToolRegistry registry = new AiToolRegistry(List.of(tool));

        AiToolResult result = registry.invoke("leak.tool", AiToolContext.of(1L, null, null), null);

        assertFalse(result.ok());
        String message = result.errorMessage();
        assertFalse(message.contains("Sup3rS3cret"), message);
        assertFalse(message.contains("sk-abcdef123456"), message);
        assertFalse(message.contains("tok_abc.def-123"), message);
        assertFalse(message.contains("jdbc:mysql://"), message);
    }

    @Test
    void shouldFailWhenToolReturnsNull() {
        StubTool tool = new StubTool("null.tool");
        tool.onExecute = args -> null;
        AiToolRegistry registry = new AiToolRegistry(List.of(tool));

        AiToolResult result = registry.invoke("null.tool", AiToolContext.of(1L, null, null), null);

        assertEquals(AiToolErrorCode.TOOL_EXECUTION_FAILED, result.errorCode());
    }

    // ── 裁剪 ────────────────────────────────────────────────────────────────

    @Test
    void shouldPreserveOversizedStructuredDataForArtifactPath() {
        StubTool tool = new StubTool("big.tool", 500);
        tool.onExecute = args -> AiToolResult.ok(Map.of("payload", "x".repeat(5_000)), "big");
        AiToolRegistry registry = new AiToolRegistry(List.of(tool));

        AiToolResult result = registry.invoke("big.tool", AiToolContext.of(1L, null, null), null);

        assertTrue(result.ok());
        assertFalse(result.truncated(), "模型字符上限不得污染原始结果的领域裁剪标记");
        assertTrue(result.originalChars() > 5_000);
        assertEquals(result.originalChars(), result.returnedChars());
        assertEquals(5_000, String.valueOf(result.data().get("payload")).length());
        assertFalse(result.data().containsKey("truncatedJson"));
        assertTrue(registry.renderForModel(result, 500).length() <= 500);
    }

    @Test
    void shouldPreserveLargeDomainDataAndRenderSanitizedBoundedJsonForAllArtifactTools() throws Exception {
        for (String toolName : List.of(
                "metadata.tables", "metadata.table_detail", "sql.execute_select", "sql.explain")) {
            Map<String, Object> data = new LinkedHashMap<>();
            data.put("user_password", "db-secret");
            data.put("apiKeyValue", "sk-private-key-12345678");
            data.put("nested", Map.of("authorization", "Bearer model-secret-token"));
            data.put("domainField", toolName);
            data.put("largePayload", "x".repeat(13_000));
            StubTool tool = new StubTool(toolName);
            tool.onExecute = args -> AiToolResult.ok(data, "summary sk-summary-secret-12345678");
            AiToolRegistry registry = new AiToolRegistry(List.of(tool));

            AiToolResult result = registry.invoke(toolName, AiToolContext.of(1L, null, null), null);

            assertEquals(13_000, String.valueOf(result.data().get("largePayload")).length(), toolName);
            assertFalse(result.data().containsKey("truncatedJson"), toolName);
            assertFalse(result.truncated(), toolName);

            String rendered = registry.renderForModel(result, 12_000);
            assertTrue(rendered.length() <= 12_000, toolName + ": " + rendered.length());
            JsonNode json = objectMapper.readTree(rendered);
            assertTrue(json.path("ok").asBoolean(), toolName);
            assertTrue(json.path("truncated").asBoolean(), toolName);
            assertEquals("***", json.path("data").path("user_password").asText(), toolName);
            assertEquals("***", json.path("data").path("apiKeyValue").asText(), toolName);
            assertEquals("***", json.path("data").path("nested").path("authorization").asText(), toolName);
            assertEquals(toolName, json.path("data").path("domainField").asText(), toolName);
            assertFalse(rendered.contains("db-secret"), toolName);
            assertFalse(rendered.contains("model-secret-token"), toolName);
            assertFalse(rendered.contains("sk-private-key-12345678"), toolName);
            assertFalse(rendered.contains("sk-summary-secret-12345678"), toolName);
        }
    }

    @Test
    void shouldNotTrimSmallResult() {
        StubTool tool = new StubTool("small.tool", 500);
        tool.onExecute = args -> AiToolResult.ok(Map.of("payload", "short"), "small");
        AiToolRegistry registry = new AiToolRegistry(List.of(tool));

        AiToolResult result = registry.invoke("small.tool", AiToolContext.of(1L, null, null), null);

        assertFalse(result.truncated());
        assertEquals(result.originalChars(), result.returnedChars());
        assertEquals("short", result.data().get("payload"));
    }

    @Test
    void shouldPreserveDomainLevelTruncationFlag() {
        StubTool tool = new StubTool("domain.tool", 10_000);
        tool.onExecute = args -> AiToolResult.ok(Map.of("rows", List.of(1, 2)), "domain")
                .withTruncation(true, 0, 0);
        AiToolRegistry registry = new AiToolRegistry(List.of(tool));

        AiToolResult result = registry.invoke("domain.tool", AiToolContext.of(1L, null, null), null);

        assertTrue(result.truncated(), "工具自己做的领域裁剪标记不能被覆盖");
    }

    // ── 序列化 ──────────────────────────────────────────────────────────────

    @Test
    void shouldRenderSuccessResultForModel() throws Exception {
        AiToolRegistry registry = new AiToolRegistry(List.of());
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("tables", List.of("orders"));

        JsonNode json = objectMapper.readTree(
                registry.renderForModel(AiToolResult.ok(data, "1 张表").withTruncation(false, 20, 20)));

        assertTrue(json.get("ok").asBoolean());
        assertEquals("orders", json.get("data").get("tables").get(0).asText());
        assertEquals("1 张表", json.get("summary").asText());
        assertFalse(json.get("truncated").asBoolean());
        assertNull(json.get("truncationNotice"));
    }

    @Test
    void shouldTellModelWhenResultTruncated() throws Exception {
        AiToolRegistry registry = new AiToolRegistry(List.of());
        AiToolResult result = AiToolResult.ok(Map.of("k", "v"), "s").withTruncation(true, 9_000, 500);

        JsonNode json = objectMapper.readTree(registry.renderForModel(result));

        assertTrue(json.get("truncated").asBoolean());
        assertEquals(9_000, json.get("originalChars").asInt());
        assertEquals(500, json.get("returnedChars").asInt());
        assertNotNull(json.get("truncationNotice"));
    }

    @Test
    void shouldRenderErrorResultForModel() throws Exception {
        AiToolRegistry registry = new AiToolRegistry(List.of());

        JsonNode json = objectMapper.readTree(registry.renderForModel(
                AiToolResult.error(AiToolErrorCode.TOOL_ARGUMENT_INVALID, "缺少必填参数 sql")));

        assertFalse(json.get("ok").asBoolean());
        assertEquals(AiToolErrorCode.TOOL_ARGUMENT_INVALID, json.get("errorCode").asText());
        assertEquals("缺少必填参数 sql", json.get("errorMessage").asText());
        assertNull(json.get("data"));
    }

    @Test
    void shouldRenderNullResultAsFailure() throws Exception {
        AiToolRegistry registry = new AiToolRegistry(List.of());

        JsonNode json = objectMapper.readTree(registry.renderForModel(null));

        assertFalse(json.get("ok").asBoolean());
    }

    // ── 上下文 ──────────────────────────────────────────────────────────────

    @Test
    void contextShouldReportCancellationAndDeadline() {
        AiToolContext noLimits = AiToolContext.of(7L, "db", "public");
        assertFalse(noLimits.cancelled());
        assertEquals(Long.MAX_VALUE, noLimits.remainingMillis());
        assertFalse(noLimits.expired());
        assertEquals(7L, noLimits.dataSourceId());

        AiToolContext expired = new AiToolContext("r", "c", 1L, null, null, null,
                () -> true, System.currentTimeMillis() - 1_000);
        assertTrue(expired.cancelled());
        assertTrue(expired.expired());
        assertTrue(expired.remainingMillis() < 0);
    }

    // ── stub ────────────────────────────────────────────────────────────────

    /** 可编排的假工具，避免测试 Registry 时依赖真实数据库。 */
    private static final class StubTool implements AiTool {
        private final String name;
        private final int maxResultChars;
        private ThrowingFunction onExecute = args -> AiToolResult.ok(Map.of(), "stub");

        StubTool(String name) {
            this(name, AiToolDefinition.DEFAULT_MAX_RESULT_CHARS);
        }

        StubTool(String name, int maxResultChars) {
            this.name = name;
            this.maxResultChars = maxResultChars;
        }

        @Override
        public AiToolDefinition definition() {
            return new AiToolDefinition(name, "stub tool", Map.of("type", "object"),
                    true, true, AiToolDefinition.DEFAULT_TIMEOUT_MS, maxResultChars);
        }

        @Override
        public AiToolResult execute(AiToolContext context, JsonNode arguments) throws Exception {
            return onExecute.apply(arguments);
        }
    }

    private interface ThrowingFunction {
        AiToolResult apply(JsonNode arguments) throws Exception;
    }
}
