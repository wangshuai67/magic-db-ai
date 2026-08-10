package com.magicsqlai.service.agent;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.AiAgentProperties;
import com.magicsqlai.dto.agent.AiAgentErrorCode;
import com.magicsqlai.dto.agent.AiAgentEvent;
import com.magicsqlai.dto.agent.AiAgentEventType;
import com.magicsqlai.dto.agent.AiAgentRunRequest;
import com.magicsqlai.dto.agent.AiAgentRunStatus;
import com.magicsqlai.dto.agent.AiToolCall;
import com.magicsqlai.dto.agent.AiToolDefinition;
import com.magicsqlai.service.SqlExecutorService;
import com.magicsqlai.service.agent.impl.AiAgentRuntimeServiceImpl;
import com.magicsqlai.service.tool.AiTool;
import com.magicsqlai.service.tool.AiToolArgumentException;
import com.magicsqlai.service.tool.AiToolContext;
import com.magicsqlai.service.tool.AiToolErrorCode;
import com.magicsqlai.service.tool.AiToolExecutionContext;
import com.magicsqlai.service.tool.AiToolRegistry;
import com.magicsqlai.service.tool.AiToolResult;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static com.magicsqlai.service.agent.AiAgentTestSupport.RecordingTransport;
import static com.magicsqlai.service.agent.AiAgentTestSupport.ScriptedGateway;
import static com.magicsqlai.service.agent.AiAgentTestSupport.answer;
import static com.magicsqlai.service.agent.AiAgentTestSupport.call;
import static com.magicsqlai.service.agent.AiAgentTestSupport.empty;
import static com.magicsqlai.service.agent.AiAgentTestSupport.toolCalls;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

/**
 * Agent Runtime 主循环单测（开发指导 §12 阶段 C 用例）。
 *
 * <p>全部使用脚本化 Gateway 与内存工具替身，不起 Spring 容器、不走网络、不连数据库。
 * 超时相关用例使用可控 Clock 与 latch，不用 sleep。
 */
class AiAgentRuntimeServiceTest {

    private static final long DS_A = 1L;
    private static final long DS_B = 2L;

    private AiAgentProperties properties;
    private AiAgentRunRegistry runRegistry;
    private ExecutorService runExecutor;
    private ExecutorService toolExecutor;
    private SqlExecutorService sqlExecutorService;
    private MutableClock clock;

    @BeforeEach
    void setUp() {
        properties = new AiAgentProperties();
        runRegistry = new AiAgentRunRegistry();
        runExecutor = Executors.newCachedThreadPool();
        toolExecutor = Executors.newCachedThreadPool();
        sqlExecutorService = mock(SqlExecutorService.class);
        clock = new MutableClock(1_000_000L);
    }

    @AfterEach
    void tearDown() {
        runExecutor.shutdownNow();
        toolExecutor.shutdownNow();
    }

    // ------------------------------------------------------------- 基本回合

    @Test
    void singleTurnAnswerCompletesWithoutTools() {
        ScriptedGateway gateway = new ScriptedGateway().then(answer("共有 3 张表。"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of()).execute(request("有几张表？"), transport);

        assertThat(transport.eventNames()).containsExactly(
                AiAgentEventType.RUN_CREATED,
                AiAgentEventType.RUN_STARTED,
                AiAgentEventType.TURN_STARTED,
                AiAgentEventType.MODEL_STARTED,
                AiAgentEventType.MODEL_COMPLETED,
                AiAgentEventType.MESSAGE_COMPLETED,
                AiAgentEventType.RUN_COMPLETED);
        assertThat(transport.firstOf(AiAgentEventType.MESSAGE_COMPLETED).data())
                .containsEntry("content", "共有 3 张表。");
        assertThat(transport.last().data())
                .containsEntry("status", AiAgentRunStatus.COMPLETED.name())
                .containsEntry("turns", 1)
                .containsEntry("toolCalls", 0);
        assertThat(transport.isCompleted()).isTrue();
        assertThat(gateway.callCount()).isEqualTo(1);
        assertThat(runRegistry.activeCount()).isZero();
    }

    @Test
    void singleToolCallThenAnswerFeedsResultBackToModel() {
        StubTool tool = StubTool.ok("metadata.tables", true, "匹配 2 个表");
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "metadata.tables", "{\"limit\":10}")))
                .then(answer("有 orders 和 users 两张表。"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).execute(request("列出表"), transport);

        assertThat(tool.invocations()).hasSize(1);
        assertThat(transport.eventNames()).containsSubsequence(
                AiAgentEventType.TOOL_STARTED,
                AiAgentEventType.TOOL_COMPLETED,
                AiAgentEventType.MESSAGE_COMPLETED,
                AiAgentEventType.RUN_COMPLETED);
        AiAgentEvent completed = transport.firstOf(AiAgentEventType.TOOL_COMPLETED);
        assertThat(completed.data())
                .containsEntry("toolCallId", "c1")
                .containsEntry("toolName", "metadata.tables")
                .containsEntry("resultSummary", "匹配 2 个表")
                .containsEntry("truncated", false)
                .containsKey("durationMs")
                .containsEntry("argumentsSummary", "{limit=10}");
        assertThat(transport.last().data()).containsEntry("toolCalls", 1).containsEntry("turns", 2);

        // 第二次模型请求必须带上 assistant(tool_calls) + tool 结果消息
        var second = gateway.requests().get(1).messages();
        assertThat(second).hasSize(4);
        assertThat(second.get(2).hasToolCalls()).isTrue();
        assertThat(second.get(3).role()).isEqualTo("tool");
        assertThat(second.get(3).toolCallId()).isEqualTo("c1");
        assertThat(second.get(3).content()).contains("\"ok\":true").contains("匹配 2 个表");
    }

    @Test
    void tableListArtifactComesFromToolDataAndKeepsLegacyEventsCompatible() {
        Map<String, Object> data = new java.util.LinkedHashMap<>();
        data.put("tables", List.of("orders", "jdbc:mysql://admin:secret@db.internal/sales"));
        data.put("count", 2);
        data.put("matchedTotal", 2);
        data.put("databaseName", "sales");
        data.put("schemaName", "public");
        data.put("truncated", false);
        StubTool tool = StubTool.of("metadata.tables", true,
                (ctx, args) -> AiToolResult.ok(data, "匹配 2 个表"));
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "metadata.tables", "{\"limit\":10}")))
                .then(answer("工具完成后的模型结论"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).execute(request("列出表"), transport);

        assertThat(transport.eventNames()).containsSubsequence(
                AiAgentEventType.TOOL_COMPLETED,
                AiAgentEventType.ARTIFACT_COMPLETED,
                AiAgentEventType.MESSAGE_COMPLETED);
        assertThat(AiAgentEventType.ALL_EVENTS).contains(AiAgentEventType.ARTIFACT_COMPLETED);

        AiAgentEvent legacy = transport.firstOf(AiAgentEventType.TOOL_COMPLETED);
        assertThat(legacy.data())
                .containsOnlyKeys("toolCallId", "toolName", "argumentsSummary", "durationMs",
                        "resultSummary", "truncated")
                .containsEntry("toolCallId", "c1")
                .containsEntry("toolName", "metadata.tables")
                .containsEntry("argumentsSummary", "{limit=10}")
                .containsEntry("resultSummary", "匹配 2 个表")
                .containsEntry("truncated", false);
        assertThat(transport.firstOf(AiAgentEventType.MESSAGE_COMPLETED).data())
                .containsEntry("role", "assistant")
                .containsEntry("content", "工具完成后的模型结论");

        AiAgentEvent event = transport.firstOf(AiAgentEventType.ARTIFACT_COMPLETED);
        assertThat(event.data())
                .containsEntry("toolCallId", "c1")
                .containsEntry("toolName", "metadata.tables")
                .containsEntry("artifactType", "table_list")
                .containsEntry("truncated", false);
        JsonNode artifact = artifactOf(event);
        assertThat(artifact.path("type").asText()).isEqualTo("table_list");
        assertThat(artifact.path("tables")).hasSize(2);
        assertThat(artifact.path("tables").get(0).asText()).isEqualTo("orders");
        assertThat(artifact.path("tables").get(1).asText()).isEqualTo("***");
        assertThat(artifact.path("matchedTotal").asInt()).isEqualTo(2);
        assertThat(artifact.toString()).doesNotContain("secret", "db.internal");
    }

    @Test
    void tableDetailArtifactMapsColumnsIndexesAndForeignKeys() {
        Map<String, Object> data = new java.util.LinkedHashMap<>();
        data.put("tableName", "orders");
        data.put("tableComment", "订单表");
        data.put("columns", List.of(Map.of(
                "name", "id", "type", "BIGINT", "nullable", false,
                "primaryKey", true, "autoIncrement", true, "comment", "主键")));
        data.put("columnCount", 1);
        data.put("primaryKeys", List.of("id"));
        data.put("indexes", List.of(Map.of(
                "indexName", "idx_orders_id", "unique", true, "columns", List.of("id"))));
        data.put("foreignKeys", List.of(Map.of(
                "column", "user_id", "referencedTable", "users", "referencedColumn", "id")));
        data.put("truncated", false);
        StubTool tool = StubTool.of("metadata.table_detail", true,
                (ctx, args) -> AiToolResult.ok(data, "orders 有 1 列"));
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "metadata.table_detail", "{\"tableName\":\"orders\"}")))
                .then(answer("结构已读取"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).execute(request("看表结构"), transport);

        AiAgentEvent event = transport.firstOf(AiAgentEventType.ARTIFACT_COMPLETED);
        assertThat(event.data()).containsEntry("artifactType", "table_detail");
        JsonNode artifact = artifactOf(event);
        assertThat(artifact.path("tableName").asText()).isEqualTo("orders");
        assertThat(artifact.path("columns").get(0).path("name").asText()).isEqualTo("id");
        assertThat(artifact.path("columns").get(0).path("primaryKey").asBoolean()).isTrue();
        assertThat(artifact.path("indexes").get(0).path("indexName").asText()).isEqualTo("idx_orders_id");
        assertThat(artifact.path("foreignKeys").get(0).path("referencedTable").asText()).isEqualTo("users");
    }

    @Test
    void queryResultArtifactSanitizesCellsAndAppliesIndependentLimits() {
        List<String> columns = new ArrayList<>();
        columns.add("id");
        columns.add("password");
        columns.add("connection");
        columns.add("api_key");
        for (int i = 4; i < 41; i++) {
            columns.add("column_" + i);
        }
        List<Map<String, Object>> rows = new ArrayList<>();
        Map<String, Object> sensitiveRow = new java.util.LinkedHashMap<>();
        sensitiveRow.put("id", 0);
        sensitiveRow.put("password", 123456);
        sensitiveRow.put("connection", "jdbc:mysql://root:secret@db.internal/app");
        sensitiveRow.put("api_key", "sk-this-is-a-private-key");
        rows.add(sensitiveRow);
        for (int rowIndex = 1; rowIndex < 205; rowIndex++) {
            rows.add(Map.of("id", rowIndex));
        }
        Map<String, Object> data = new java.util.LinkedHashMap<>();
        data.put("columns", columns);
        data.put("rows", rows);
        data.put("rowCount", rows.size());
        data.put("offset", 0);
        data.put("limit", 1000);
        data.put("totalRows", 205L);
        data.put("executionTimeMs", 17L);
        data.put("truncated", false);
        StubTool tool = StubTool.of("sql.execute_select", false,
                (ctx, args) -> AiToolResult.ok(data, "返回 205 行"));
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "sql.execute_select", "{\"sql\":\"select * from users\"}")))
                .then(answer("查询完成"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).execute(request("查询"), transport);

        AiAgentEvent event = transport.firstOf(AiAgentEventType.ARTIFACT_COMPLETED);
        assertThat(event.data())
                .containsEntry("artifactType", "query_result")
                .containsEntry("truncated", true);
        JsonNode artifact = artifactOf(event);
        assertThat(artifact.path("columns")).hasSize(40);
        assertThat(artifact.path("rows")).hasSize(200);
        assertThat(artifact.path("rowCount").asInt()).isEqualTo(200);
        assertThat(artifact.path("totalRows").asLong()).isEqualTo(205L);
        JsonNode firstRow = artifact.path("rows").get(0);
        assertThat(firstRow.path("id").asInt()).isZero();
        assertThat(firstRow.path("password").asText()).isEqualTo("***");
        assertThat(firstRow.path("connection").asText()).isEqualTo("***");
        assertThat(firstRow.path("api_key").asText()).isEqualTo("***");
        assertThat(artifact.toString()).doesNotContain("secret", "private-key", "db.internal");
    }

    @Test
    void explainArtifactMapsPlanAndSanitizesRawText() {
        Map<String, Object> data = new java.util.LinkedHashMap<>();
        data.put("dbType", "MYSQL");
        data.put("nodes", List.of(Map.of(
                "depth", 0, "operation", "Table scan", "table", "orders",
                "accessType", "ALL", "rows", 1200L, "cost", 42.5,
                "extra", "Authorization: Bearer top-secret", "warn", true)));
        data.put("nodeCount", 1);
        data.put("rawText", "password=hunter2; Authorization: Bearer top-secret");
        data.put("truncated", false);
        StubTool tool = StubTool.of("sql.explain", true,
                (ctx, args) -> AiToolResult.ok(data, "执行计划包含 1 个节点"));
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "sql.explain", "{\"sql\":\"select * from orders\"}")))
                .then(answer("计划已分析"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).execute(request("分析计划"), transport);

        AiAgentEvent event = transport.firstOf(AiAgentEventType.ARTIFACT_COMPLETED);
        assertThat(event.data()).containsEntry("artifactType", "explain_plan");
        JsonNode artifact = artifactOf(event);
        assertThat(artifact.path("dbType").asText()).isEqualTo("MYSQL");
        assertThat(artifact.path("nodes").get(0).path("operation").asText()).isEqualTo("Table scan");
        assertThat(artifact.path("nodes").get(0).path("warn").asBoolean()).isTrue();
        assertThat(artifact.toString()).doesNotContain("hunter2", "top-secret");
    }

    @Test
    void sensitiveAliasesDefaultsAndEventSummariesAreSanitized() {
        Map<String, Object> detailData = Map.of(
                "tableName", "orders",
                "columns", List.of(Map.of(
                        "name", "user_password", "type", "VARCHAR", "nullable", true,
                        "default", "sk-default-secret-12345678", "primaryKey", false,
                        "autoIncrement", false, "comment", "credential column")),
                "columnCount", 1,
                "primaryKeys", List.of(),
                "indexes", List.of(),
                "foreignKeys", List.of());
        Map<String, Object> queryData = Map.of(
                "columns", List.of("user_password", "apiKeyValue"),
                "rows", List.of(Map.of(
                        "user_password", "row-secret", "apiKeyValue", "sk-row-secret-12345678")),
                "rowCount", 1,
                "truncated", false);
        StubTool detail = StubTool.of("metadata.table_detail", true,
                (ctx, args) -> AiToolResult.ok(detailData, "detail sk-result-secret-12345678"));
        StubTool query = StubTool.of("sql.execute_select", false,
                (ctx, args) -> AiToolResult.ok(queryData, "Authorization: Bearer summary-secret"));
        StubTool failed = StubTool.of("metadata.tables", true,
                (ctx, args) -> AiToolResult.error(AiToolErrorCode.TOOL_EXECUTION_FAILED,
                        "password=event-secret Authorization: Bearer failed-secret"));
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(
                        call("c1", "metadata.table_detail",
                                "{\"tableName\":\"orders\",\"user_password\":\"argument-secret\"}"),
                        call("c2", "sql.execute_select",
                                "{\"sql\":\"select 1\",\"apiKeyValue\":\"sk-argument-secret-12345678\"}"),
                        call("c3", "metadata.tables", "{}")))
                .then(answer("done"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(detail, query, failed)).execute(request("inspect"), transport);

        assertThat(transport.allOf(AiAgentEventType.TOOL_STARTED))
                .allSatisfy(event -> assertThat(String.valueOf(event.data().get("argumentsSummary")))
                        .doesNotContain("argument-secret", "sk-argument-secret-12345678"));
        assertThat(transport.allOf(AiAgentEventType.TOOL_COMPLETED))
                .allSatisfy(event -> assertThat(String.valueOf(event.data().get("resultSummary")))
                        .doesNotContain("sk-result-secret-12345678", "summary-secret"));
        assertThat(transport.allOf(AiAgentEventType.TOOL_FAILED))
                .allSatisfy(event -> assertThat(String.valueOf(event.data().get("errorMessage")))
                        .doesNotContain("event-secret", "failed-secret"));
        List<AiAgentEvent> artifacts = transport.allOf(AiAgentEventType.ARTIFACT_COMPLETED);
        AiAgentEvent detailEvent = artifacts.stream()
                .filter(event -> "table_detail".equals(event.data().get("artifactType")))
                .findFirst().orElseThrow();
        AiAgentEvent queryEvent = artifacts.stream()
                .filter(event -> "query_result".equals(event.data().get("artifactType")))
                .findFirst().orElseThrow();
        assertThat(artifactOf(detailEvent).path("columns").get(0).path("default").asText()).isEqualTo("***");
        JsonNode row = artifactOf(queryEvent).path("rows").get(0);
        assertThat(row.path("user_password").asText()).isEqualTo("***");
        assertThat(row.path("apiKeyValue").asText()).isEqualTo("***");
    }

    @Test
    void unknownToolDoesNotEmitArtifact() {
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "sql.drop_table", "{}")))
                .then(answer("没有这个能力"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of()).execute(request("删表"), transport);

        assertThat(transport.countOf(AiAgentEventType.ARTIFACT_COMPLETED)).isZero();
        assertThat(transport.countOf(AiAgentEventType.TOOL_FAILED)).isEqualTo(1);
        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
    }

    private static JsonNode artifactOf(AiAgentEvent event) {
        return new ObjectMapper().valueToTree(event.data().get("artifact"));
    }

    @Test
    void multipleToolCallsInOneTurnAllProduceToolMessages() {
        StubTool tables = StubTool.ok("metadata.tables", true, "匹配 2 个表");
        StubTool detail = StubTool.ok("metadata.table_detail", true, "orders 有 8 列");
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(
                        call("c1", "metadata.tables", "{}"),
                        call("c2", "metadata.table_detail", "{\"tableName\":\"orders\"}")))
                .then(answer("orders 是主表。"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tables, detail)).execute(request("看下 orders"), transport);

        assertThat(tables.invocations()).hasSize(1);
        assertThat(detail.invocations()).hasSize(1);
        assertThat(transport.countOf(AiAgentEventType.TOOL_COMPLETED)).isEqualTo(2);
        assertThat(transport.last().data()).containsEntry("toolCalls", 2);

        var second = gateway.requests().get(1).messages();
        assertThat(second.stream().filter(m -> "tool".equals(m.role())).map(m -> m.toolCallId()))
                .containsExactly("c1", "c2");
    }

    @Test
    void parallelSafeToolsRunConcurrently() throws Exception {
        // 两个工具各自等对方到达 barrier；串行执行会超时抛异常，从而暴露"假并行"
        java.util.concurrent.CyclicBarrier barrier = new java.util.concurrent.CyclicBarrier(2);
        StubTool a = StubTool.of("tool.a", true, (ctx, args) -> {
            barrier.await(3, TimeUnit.SECONDS);
            return AiToolResult.ok(Map.of("v", "a"), "a done");
        });
        StubTool b = StubTool.of("tool.b", true, (ctx, args) -> {
            barrier.await(3, TimeUnit.SECONDS);
            return AiToolResult.ok(Map.of("v", "b"), "b done");
        });
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "tool.a", "{}"), call("c2", "tool.b", "{}")))
                .then(answer("并行完成。"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(a, b)).execute(request("并行取数"), transport);

        assertThat(transport.countOf(AiAgentEventType.TOOL_COMPLETED)).isEqualTo(2);
        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
    }

    @Test
    void serialToolsAreNotRunConcurrently() {
        // execute_select 类工具 parallelSafe=false，必须串行；并发进入即计数 >1
        AtomicInteger concurrent = new AtomicInteger();
        AtomicInteger peak = new AtomicInteger();
        ToolBody body = (ctx, args) -> {
            peak.accumulateAndGet(concurrent.incrementAndGet(), Math::max);
            try {
                Thread.sleep(20);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            concurrent.decrementAndGet();
            return AiToolResult.ok(Map.of(), "done");
        };
        StubTool tool = StubTool.of("sql.execute_select", false, body);
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(
                        call("c1", "sql.execute_select", "{\"sql\":\"select 1\"}"),
                        call("c2", "sql.execute_select", "{\"sql\":\"select 2\"}")))
                .then(answer("查询完成。"));

        runtime(gateway, List.of(tool)).execute(request("跑两个查询"), new RecordingTransport());

        assertThat(peak.get()).isEqualTo(1);
        assertThat(tool.invocations()).hasSize(2);
    }

    // ------------------------------------------------------------- 上限与超时

    @Test
    void maxTurnsExceededFailsRun() {
        properties.setMaxTurns(5);
        StubTool tool = StubTool.ok("metadata.tables", true, "ok");
        AtomicInteger seq = new AtomicInteger();
        // 每轮换参数，避免先被死循环检测拦下
        ScriptedGateway gateway = new ScriptedGateway().then(req ->
                toolCalls(call("c" + seq.get(), "metadata.tables", "{\"limit\":" + seq.incrementAndGet() + "}")));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).execute(request("一直查"), transport);

        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_FAILED);
        assertThat(transport.last().data())
                .containsEntry("errorCode", AiAgentErrorCode.MAX_TURNS_EXCEEDED.code())
                .containsEntry("turns", 5);
        assertThat(gateway.callCount()).isEqualTo(5);
        assertThat(tool.invocations()).hasSize(5);
    }

    @Test
    void runTimeoutFailsRunBeforeStartingNextTurn() {
        properties.setRunTimeoutMs(5_000L);
        StubTool tool = StubTool.ok("metadata.tables", true, "ok");
        ScriptedGateway gateway = new ScriptedGateway().then(req -> {
            clock.advance(6_000L);   // 模型返回时 run 已超过 deadline
            return toolCalls(call("c1", "metadata.tables", "{}"));
        }).then(answer("不该走到这里"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).execute(request("慢查询"), transport);

        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_FAILED);
        assertThat(transport.last().data()).containsEntry("errorCode", AiAgentErrorCode.RUN_TIMEOUT.code());
        assertThat(gateway.callCount()).isEqualTo(1);
        assertThat(transport.countOf(AiAgentEventType.RUN_FAILED)).isEqualTo(1);
    }

    @Test
    void singleToolTimeoutIsReportedAndRunContinues() {
        properties.setToolTimeoutMs(150L);
        java.util.concurrent.CountDownLatch release = new java.util.concurrent.CountDownLatch(1);
        List<AiToolExecutionContext.SqlExecution> executions = new CopyOnWriteArrayList<>();
        StubTool slow = StubTool.of("sql.execute_select", false, (ctx, args) -> {
            executions.add(AiToolExecutionContext.currentSqlExecution());
            release.await(5, TimeUnit.SECONDS);   // 超过工具超时预算
            return AiToolResult.ok(Map.of(), "late");
        });
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "sql.execute_select", "{\"sql\":\"select 1\"}")))
                .then(answer("查询超时了，建议加 LIMIT。"));
        RecordingTransport transport = new RecordingTransport();

        try {
            runtime(gateway, List.of(slow)).execute(request("跑个慢查询"), transport);
        } finally {
            release.countDown();
        }

        AiAgentEvent failed = transport.firstOf(AiAgentEventType.TOOL_FAILED);
        assertThat(failed.data())
                .containsEntry("toolCallId", "c1")
                .containsEntry("errorCode", AiAgentErrorCode.TOOL_TIMEOUT.code());
        assertThat(slow.invocations()).hasSize(1); // Runtime 不自动重试超时工具
        assertThat(gateway.callCount()).isEqualTo(2);
        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
        assertThat(transport.events().stream().filter(e -> AiAgentEventType.isTerminal(e.event())).count())
                .isEqualTo(1);
        assertThat(executions).singleElement().satisfies(execution -> {
            assertThat(execution.executionId()).startsWith("agent-sql-");
            assertThat(execution.timeoutSecs()).isEqualTo(1);
        });
        ArgumentCaptor<String> executionIds = ArgumentCaptor.forClass(String.class);
        verify(sqlExecutorService, atLeastOnce()).cancelExecution(executionIds.capture());
        assertThat(executionIds.getAllValues()).containsOnly(executions.get(0).executionId());
        // 超时的工具结果仍要回填给模型，否则 tool_call_id 配不上
        var second = gateway.requests().get(1).messages();
        assertThat(second.get(3).content()).contains("\"ok\":false").contains("超时");
    }

    @Test
    void explainReceivesRuntimeSubmissionBudgetWithoutClaimingSqlCancellationId() {
        properties.setToolTimeoutMs(900L);
        List<AiToolExecutionContext.SqlExecution> executions = new CopyOnWriteArrayList<>();
        StubTool explain = StubTool.of("sql.explain", true, (ctx, args) -> {
            executions.add(AiToolExecutionContext.currentSqlExecution());
            return AiToolResult.ok(Map.of("staticOnly", true), "静态计划");
        });
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "sql.explain", "{\"sql\":\"select 1\"}")))
                .then(answer("计划已分析"));

        runtime(gateway, List.of(explain)).execute(request("分析执行计划"), new RecordingTransport());

        assertThat(executions).singleElement().satisfies(execution -> {
            assertThat(execution.executionId()).isNull();
            assertThat(execution.timeoutSecs()).isEqualTo(1);
        });
    }

    @Test
    void callerRunsPolicyNeverExecutesToolOnRunThread() throws Exception {
        toolExecutor.shutdownNow();
        java.util.concurrent.CountDownLatch workerEntered = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch releaseWorker = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.ThreadPoolExecutor saturated = new java.util.concurrent.ThreadPoolExecutor(
                1, 1, 0L, TimeUnit.MILLISECONDS,
                new java.util.concurrent.ArrayBlockingQueue<>(1),
                new java.util.concurrent.ThreadPoolExecutor.CallerRunsPolicy());
        toolExecutor = saturated;
        saturated.execute(() -> {
            workerEntered.countDown();
            try {
                releaseWorker.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        assertThat(workerEntered.await(5, TimeUnit.SECONDS)).isTrue();
        saturated.execute(() -> { });
        assertThat(saturated.getQueue()).hasSize(1);
        StubTool tool = StubTool.ok("metadata.tables", true, "must-not-run");
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "metadata.tables", "{}")))
                .then(answer("线程池繁忙，请重试"));
        RecordingTransport transport = new RecordingTransport();

        try {
            runtime(gateway, List.of(tool)).execute(request("列出表"), transport);
        } finally {
            releaseWorker.countDown();
        }

        assertThat(tool.invocations()).isEmpty();
        assertThat(transport.firstOf(AiAgentEventType.TOOL_FAILED).data())
                .containsEntry("errorCode", AiAgentErrorCode.TOOL_EXECUTION_FAILED.code());
        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
    }

    @Test
    void queuedToolDoesNotExecuteAfterSubmissionBudgetIsExhausted() throws Exception {
        properties.setToolTimeoutMs(500L);
        toolExecutor.shutdownNow();
        toolExecutor = Executors.newSingleThreadExecutor();
        java.util.concurrent.CountDownLatch workerEntered = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch releaseWorker = new java.util.concurrent.CountDownLatch(1);
        toolExecutor.execute(() -> {
            workerEntered.countDown();
            try {
                releaseWorker.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        });
        assertThat(workerEntered.await(5, TimeUnit.SECONDS)).isTrue();
        StubTool tool = StubTool.ok("metadata.tables", true, "must-not-run");
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "metadata.tables", "{}")))
                .then(answer("工具排队超时"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).start(request("列出表"), transport);
        long eventDeadline = System.currentTimeMillis() + 5_000L;
        while (transport.countOf(AiAgentEventType.TOOL_STARTED) == 0
                && System.currentTimeMillis() < eventDeadline) {
            Thread.sleep(10L);
        }
        assertThat(transport.countOf(AiAgentEventType.TOOL_STARTED)).isEqualTo(1);
        clock.advance(501L);
        releaseWorker.countDown();
        awaitTerminal(transport);
        awaitRegistryEmpty();

        assertThat(tool.invocations()).isEmpty();
        assertThat(transport.firstOf(AiAgentEventType.TOOL_FAILED).data())
                .containsEntry("errorCode", AiAgentErrorCode.TOOL_TIMEOUT.code());
        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
    }

    // ------------------------------------------------------------- 自我修复与失败解释

    @Test
    void argumentErrorIsFedBackSoModelCanRepairItself() {
        StubTool tool = StubTool.of("metadata.table_detail", true, (ctx, args) -> {
            if (!args.hasNonNull("tableName")) {
                throw new AiToolArgumentException("缺少必填参数: tableName");
            }
            return AiToolResult.ok(Map.of("tableName", args.get("tableName").asText()), "orders 有 8 列");
        });
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "metadata.table_detail", "{}")))
                .then(toolCalls(call("c2", "metadata.table_detail", "{\"tableName\":\"orders\"}")))
                .then(answer("orders 有 8 列。"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).execute(request("看 orders 结构"), transport);

        AiAgentEvent failed = transport.firstOf(AiAgentEventType.TOOL_FAILED);
        assertThat(failed.data())
                .containsEntry("errorCode", AiAgentErrorCode.TOOL_ARGUMENT_INVALID.code())
                .containsEntry("errorMessage", "缺少必填参数: tableName");
        // 错误消息必须进入模型上下文，否则模型无从修正
        assertThat(gateway.requests().get(1).messages().get(3).content()).contains("tableName");
        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
        assertThat(transport.last().data()).containsEntry("turns", 3);
    }

    @Test
    void toolExecutionFailureIsExplainedInsteadOfCrashingRun() {
        StubTool tool = StubTool.of("sql.execute_select", false, (ctx, args) ->
                AiToolResult.error(AiToolErrorCode.TOOL_EXECUTION_FAILED, "Unknown column 'order_no'"));
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "sql.execute_select", "{\"sql\":\"select order_no from orders\"}")))
                .then(answer("orders 表没有 order_no 列。"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).execute(request("查 order_no"), transport);

        assertThat(transport.firstOf(AiAgentEventType.TOOL_FAILED).data())
                .containsEntry("errorCode", AiAgentErrorCode.TOOL_EXECUTION_FAILED.code())
                .containsEntry("errorMessage", "Unknown column 'order_no'");
        assertThat(gateway.requests().get(1).messages().get(3).content()).contains("order_no");
        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
    }

    @Test
    void unknownToolIsReportedWithoutFailingRun() {
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "sql.drop_table", "{}")))
                .then(answer("没有这个能力。"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(StubTool.ok("metadata.tables", true, "ok"))).execute(request("删表"), transport);

        assertThat(transport.firstOf(AiAgentEventType.TOOL_FAILED).data())
                .containsEntry("errorCode", AiAgentErrorCode.TOOL_NOT_FOUND.code());
        assertThat(transport.countOf(AiAgentEventType.TOOL_STARTED)).isZero();
        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
    }

    @Test
    void toolLoopIsDetectedEvenWhenModelReordersArgumentKeys() {
        StubTool tool = StubTool.ok("metadata.tables", true, "ok");
        AtomicInteger seq = new AtomicInteger();
        // 同一组参数换 key 顺序，规范化后签名相同，第 3 次必须被拦下
        ScriptedGateway gateway = new ScriptedGateway().then(req -> {
            String args = seq.getAndIncrement() % 2 == 0
                    ? "{\"limit\":10,\"namePattern\":\"ord\"}"
                    : "{\"namePattern\":\"ord\",\"limit\":10}";
            return toolCalls(call("c" + seq.get(), "metadata.tables", args));
        });
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).execute(request("反复查表"), transport);

        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_FAILED);
        assertThat(transport.last().data())
                .containsEntry("errorCode", AiAgentErrorCode.TOOL_LOOP_DETECTED.code());
        assertThat(tool.invocations()).hasSize(2);   // 第 3 次未执行
    }

    @Test
    void emptyAnswerIsRepairedWithinBudgetAndFailsAfterwards() {
        ScriptedGateway repaired = new ScriptedGateway().then(empty()).then(answer("补救成功。"));
        RecordingTransport ok = new RecordingTransport();
        runtime(repaired, List.of()).execute(request("说点什么"), ok);
        assertThat(ok.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
        assertThat(ok.firstOf(AiAgentEventType.MESSAGE_COMPLETED).data())
                .containsEntry("content", "补救成功。");

        properties.setAnswerRepairCount(0);
        ScriptedGateway alwaysEmpty = new ScriptedGateway().then(empty());
        RecordingTransport failed = new RecordingTransport();
        runtime(alwaysEmpty, List.of()).execute(request("说点什么"), failed);
        assertThat(failed.last().event()).isEqualTo(AiAgentEventType.RUN_FAILED);
        assertThat(failed.last().data()).containsEntry("errorCode", AiAgentErrorCode.INTERNAL_ERROR.code());
        assertThat(alwaysEmpty.callCount()).isEqualTo(1);
    }

    @Test
    void cancellationWinsWhenModelThrowsAfterCancelRequest() {
        RecordingTransport transport = new RecordingTransport();
        ScriptedGateway gateway = new ScriptedGateway().then(req -> {
            runRegistry.cancel(runIdOf(transport));
            throw new BusinessException("provider failed after cancellation");
        });

        runtime(gateway, List.of()).execute(request("分析"), transport);

        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_CANCELLED);
        assertThat(transport.countOf(AiAgentEventType.RUN_CANCELLED)).isEqualTo(1);
        assertThat(transport.countOf(AiAgentEventType.RUN_FAILED)).isZero();
        assertThat(transport.countOf(AiAgentEventType.RUN_COMPLETED)).isZero();
    }

    @Test
    void deadlineWinsWhenModelReturnsAnswerAfterRunTimeout() {
        properties.setRunTimeoutMs(1_000L);
        RecordingTransport transport = new RecordingTransport();
        ScriptedGateway gateway = new ScriptedGateway().then(req -> {
            clock.advance(1_001L);
            return answer("late answer");
        });

        runtime(gateway, List.of()).execute(request("慢回答"), transport);

        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_FAILED);
        assertThat(transport.last().data()).containsEntry("errorCode", AiAgentErrorCode.RUN_TIMEOUT.code());
        assertThat(transport.countOf(AiAgentEventType.MESSAGE_COMPLETED)).isZero();
        assertThat(transport.countOf(AiAgentEventType.RUN_COMPLETED)).isZero();
    }

    // ------------------------------------------------------------- 取消语义

    @Test
    void cancelStopsRunFromStartingNewTools() {
        StubTool tool = StubTool.ok("metadata.tables", true, "ok");
        RecordingTransport transport = new RecordingTransport();
        AiAgentRuntimeService runtime = runtime(new ScriptedGateway().then(req -> {
            // 模型返回工具调用的同时取消：工具一个都不该启动
            runRegistry.cancel(runIdOf(transport));
            return toolCalls(call("c1", "metadata.tables", "{}"), call("c2", "metadata.tables", "{\"limit\":5}"));
        }), List.of(tool));

        runtime.execute(request("列出表"), transport);

        assertThat(tool.invocations()).isEmpty();
        assertThat(transport.countOf(AiAgentEventType.TOOL_STARTED)).isZero();
        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_CANCELLED);
        assertThat(transport.countOf(AiAgentEventType.RUN_CANCELLED)).isEqualTo(1);
        assertThat(transport.countOf(AiAgentEventType.RUN_COMPLETED)).isZero();
        assertThat(transport.countOf(AiAgentEventType.RUN_FAILED)).isZero();
    }

    @Test
    void cancelPreservesPartialAssistantContent() {
        RecordingTransport transport = new RecordingTransport();
        AiAgentRuntimeService runtime = runtime(new ScriptedGateway().then(req -> {
            runRegistry.cancel(runIdOf(transport));
            return answer("已经分析了一部分：orders 是主表");
        }), List.of());

        runtime.execute(request("分析"), transport);

        AiAgentEvent message = transport.firstOf(AiAgentEventType.MESSAGE_COMPLETED);
        assertThat(message.data())
                .containsEntry("content", "已经分析了一部分：orders 是主表")
                .containsEntry("partial", true);
        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_CANCELLED);
    }

    @Test
    void repeatedCancelIsIdempotentAndTerminalRunCannotRegress() {
        RecordingTransport transport = new RecordingTransport();
        AiAgentRun run = new AiAgentRun("run-x", "conv-x", AiAgentRunRequest.AiAgentRunContext.empty(),
                "p", null, 12, clock.millis(), 300_000L,
                new AiAgentEventSink("conv-x", "run-x", transport));
        runRegistry.register(run);

        assertThat(runRegistry.cancel("run-x")).isTrue();
        assertThat(runRegistry.cancel("run-x")).isTrue();   // 重复取消幂等
        assertThat(run.currentStatus()).isEqualTo(AiAgentRunStatus.CANCELLING);

        run.advanceStatus(AiAgentRunStatus.CANCELLED);
        assertThat(runRegistry.cancel("run-x")).isFalse();  // 终态不再接受取消
        assertThat(runRegistry.cancel("run-not-exist")).isFalse();

        AiAgentRun completed = new AiAgentRun("run-y", "conv-y", AiAgentRunRequest.AiAgentRunContext.empty(),
                "p", null, 12, clock.millis(), 300_000L,
                new AiAgentEventSink("conv-y", "run-y", transport));
        completed.advanceStatus(AiAgentRunStatus.COMPLETED);
        assertThat(completed.requestCancel()).isFalse();
        assertThat(completed.currentStatus()).isEqualTo(AiAgentRunStatus.COMPLETED);  // 不回退成 CANCELLED
    }

    // ------------------------------------------------------------- 事件契约

    @Test
    void terminalEventIsUniqueAndEventIdsAreStrictlyMonotonic() {
        StubTool tool = StubTool.ok("metadata.tables", true, "ok");
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "metadata.tables", "{}"), call("c2", "metadata.tables", "{\"limit\":3}")))
                .then(answer("完成。"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).execute(request("列表"), transport);

        List<Long> ids = transport.events().stream().map(AiAgentEvent::eventId).toList();
        assertThat(ids).isSorted().doesNotHaveDuplicates();
        assertThat(ids.get(0)).isEqualTo(1L);
        assertThat(ids.get(ids.size() - 1)).isEqualTo((long) ids.size());
        assertThat(transport.events().stream().filter(e -> AiAgentEventType.isTerminal(e.event())).count())
                .isEqualTo(1);
        assertThat(transport.events()).allSatisfy(e -> {
            assertThat(e.runId()).isNotBlank();
            assertThat(e.conversationId()).isNotBlank();
        });
    }

    @Test
    void providerErrorIsClassifiedAndCredentialsAreNotLeaked() {
        ScriptedGateway gateway = new ScriptedGateway().thenThrow(
                new BusinessException("模型调用失败: 401 Unauthorized, Authorization: Bearer sk-secret-123"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of()).execute(request("你好"), transport);

        AiAgentEvent failed = transport.firstOf(AiAgentEventType.RUN_FAILED);
        assertThat(failed.data()).containsEntry("errorCode", AiAgentErrorCode.PROVIDER_AUTH.code());
        assertThat(String.valueOf(failed.data().get("errorMessage")))
                .doesNotContain("sk-secret-123")
                .contains("***");
    }

    @Test
    void invalidRequestIsRejectedBeforeAnyEventIsEmitted() {
        AiAgentRuntimeService runtime = runtime(new ScriptedGateway().then(answer("x")), List.of());
        RecordingTransport transport = new RecordingTransport();

        assertThatThrownBy(() -> runtime.execute(
                new AiAgentRunRequest(null, "   ", null, null, null), transport))
                .isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> runtime.execute(
                new AiAgentRunRequest(null, "x".repeat(9_000), null, null, null), transport))
                .isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> runtime.execute(
                new AiAgentRunRequest("c".repeat(257), "hi", null, null, null), transport))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("会话 ID过长");
        assertThatThrownBy(() -> runtime.execute(new AiAgentRunRequest(
                "conv", "hi", new AiAgentRunRequest.AiAgentRunContext(
                DS_A, "d".repeat(257), "public", "tab"), null, null), transport))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("数据库名过长");
        assertThat(transport.events()).isEmpty();
        assertThat(runRegistry.activeCount()).isZero();
    }

    @Test
    void clientMaxTurnsIsClampedIntoAllowedRange() {
        // 客户端要 999：先收敛到硬上限 30，再不得超过服务端配置（默认 12）
        RecordingTransport capped = new RecordingTransport();
        runtime(new ScriptedGateway().then(answer("ok")), List.of())
                .execute(new AiAgentRunRequest(null, "hi", null, null, 999), capped);
        assertThat(capped.firstOf(AiAgentEventType.RUN_CREATED).data()).containsEntry("maxTurns", 12);

        // 服务端放开到 30 时，客户端才能拿到 30；要 1 则被抬到下限 5
        properties.setMaxTurns(AiAgentProperties.MAX_MAX_TURNS);
        RecordingTransport high = new RecordingTransport();
        runtime(new ScriptedGateway().then(answer("ok")), List.of())
                .execute(new AiAgentRunRequest(null, "hi", null, null, 999), high);
        assertThat(high.firstOf(AiAgentEventType.RUN_CREATED).data())
                .containsEntry("maxTurns", AiAgentProperties.MAX_MAX_TURNS);

        RecordingTransport low = new RecordingTransport();
        runtime(new ScriptedGateway().then(answer("ok")), List.of())
                .execute(new AiAgentRunRequest(null, "hi", null, null, 1), low);
        assertThat(low.firstOf(AiAgentEventType.RUN_CREATED).data())
                .containsEntry("maxTurns", AiAgentProperties.MIN_MAX_TURNS);
    }

    // ------------------------------------------------------------- 上下文快照

    @Test
    void runSnapshotDoesNotDriftWhenAnotherRunUsesADifferentConnection() throws Exception {
        java.util.concurrent.CountDownLatch entered = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch release = new java.util.concurrent.CountDownLatch(1);
        List<Long> seenByA = new CopyOnWriteArrayList<>();
        List<Long> seenByB = new CopyOnWriteArrayList<>();

        StubTool tool = StubTool.of("metadata.tables", true, (ctx, args) -> {
            if (DS_A == ctx.dataSourceId()) {
                seenByA.add(ctx.dataSourceId());
                if (seenByA.size() == 1) {
                    entered.countDown();
                    release.await(5, TimeUnit.SECONDS);   // A 停在工具里，期间 B 用另一个数据源跑完
                }
            } else {
                seenByB.add(ctx.dataSourceId());
            }
            return AiToolResult.ok(Map.of(), "ok");
        });
        AiToolRegistry registry = new AiToolRegistry(List.of(tool));

        ScriptedGateway gatewayA = new ScriptedGateway()
                .then(toolCalls(call("a1", "metadata.tables", "{\"limit\":1}")))
                .then(toolCalls(call("a2", "metadata.tables", "{\"limit\":2}")))
                .then(answer("A 完成"));
        ScriptedGateway gatewayB = new ScriptedGateway()
                .then(toolCalls(call("b1", "metadata.tables", "{\"limit\":9}")))
                .then(answer("B 完成"));

        RecordingTransport transportA = new RecordingTransport();
        RecordingTransport transportB = new RecordingTransport();
        var runtimeA = new AiAgentRuntimeServiceImpl(gatewayA, registry, runRegistry, properties,
                runExecutor, toolExecutor, new ObjectMapper(), clock);
        var runtimeB = new AiAgentRuntimeServiceImpl(gatewayB, registry, runRegistry, properties,
                runExecutor, toolExecutor, new ObjectMapper(), clock);

        var futureA = runExecutor.submit(() -> runtimeA.execute(requestWith(DS_A, "sales"), transportA));
        assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();

        runtimeB.execute(requestWith(DS_B, "analytics"), transportB);
        assertThat(transportB.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);

        release.countDown();
        futureA.get(5, TimeUnit.SECONDS);

        assertThat(transportA.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
        assertThat(seenByA).containsExactly(DS_A, DS_A);   // A 的后续工具仍用创建时的数据源
        assertThat(seenByB).containsExactly(DS_B);
        assertThat(transportA.firstOf(AiAgentEventType.RUN_CREATED).data())
                .containsEntry("dataSourceId", DS_A)
                .containsEntry("databaseName", "sales");
    }

    @Test
    void conversationHistoryIsIsolatedAndOnlyCommitsSuccessfulRuns() {
        ScriptedGateway gateway = new ScriptedGateway()
                .then(answer("A1"))
                .then(answer("B1"))
                .thenThrow(new BusinessException("temporary provider failure"))
                .then(answer("A2"));
        AiAgentRuntimeService runtime = runtime(gateway, List.of());
        AiAgentRunRequest.AiAgentRunContext context = AiAgentRunRequest.AiAgentRunContext.empty();

        runtime.execute(new AiAgentRunRequest("conv-a", "first-a", context, null, null), new RecordingTransport());
        runtime.execute(new AiAgentRunRequest("conv-b", "only-b", context, null, null), new RecordingTransport());
        RecordingTransport failed = new RecordingTransport();
        runtime.execute(new AiAgentRunRequest("conv-a", "failed-a", context, null, null), failed);
        runtime.execute(new AiAgentRunRequest("conv-a", "second-a", context, null, null), new RecordingTransport());

        assertThat(failed.last().event()).isEqualTo(AiAgentEventType.RUN_FAILED);
        assertThat(gateway.requests().get(1).messages())
                .extracting(message -> message.content())
                .doesNotContain("first-a", "A1");
        assertThat(gateway.requests().get(3).messages().subList(1, 4))
                .extracting(message -> message.content())
                .containsExactly("first-a", "A1", "second-a")
                .doesNotContain("failed-a", "only-b", "B1");
    }

    @Test
    void conversationHistoryIsBoundedToConfiguredRecentPairs() {
        properties.setMaxHistoryMessages(8);
        ScriptedGateway gateway = new ScriptedGateway()
                .then(answer("R1")).then(answer("R2")).then(answer("R3"))
                .then(answer("R4")).then(answer("R5"));
        AiAgentRuntimeService runtime = runtime(gateway, List.of());
        AiAgentRunRequest.AiAgentRunContext context = AiAgentRunRequest.AiAgentRunContext.empty();

        for (int i = 1; i <= 5; i++) {
            runtime.execute(new AiAgentRunRequest("bounded", "P" + i, context, null, null),
                    new RecordingTransport());
        }

        var fifthMessages = gateway.requests().get(4).messages();
        assertThat(fifthMessages).hasSize(8);
        assertThat(fifthMessages.subList(1, fifthMessages.size()))
                .extracting(message -> message.content())
                .containsExactly("P2", "R2", "P3", "R3", "P4", "R4", "P5")
                .doesNotContain("P1", "R1");
    }

    @Test
    void conversationHistoryIsBoundToDataSourceDatabaseAndSchemaScope() {
        ScriptedGateway gateway = new ScriptedGateway()
                .then(answer("scope-a"))
                .then(answer("scope-b"))
                .then(answer("scope-c"))
                .then(answer("scope-d"))
                .then(answer("scope-a-2"));
        AiAgentRuntimeService runtime = runtime(gateway, List.of());

        runtime.execute(new AiAgentRunRequest("shared-scope", "prompt-a",
                new AiAgentRunRequest.AiAgentRunContext(DS_A, "sales", "public", "tab-a"),
                null, null), new RecordingTransport());
        runtime.execute(new AiAgentRunRequest("shared-scope", "prompt-b",
                new AiAgentRunRequest.AiAgentRunContext(DS_B, "sales", "public", "tab-b"),
                null, null), new RecordingTransport());
        runtime.execute(new AiAgentRunRequest("shared-scope", "prompt-c",
                new AiAgentRunRequest.AiAgentRunContext(DS_A, "analytics", "public", "tab-c"),
                null, null), new RecordingTransport());
        runtime.execute(new AiAgentRunRequest("shared-scope", "prompt-d",
                new AiAgentRunRequest.AiAgentRunContext(DS_A, "sales", "audit", "tab-d"),
                null, null), new RecordingTransport());
        runtime.execute(new AiAgentRunRequest("shared-scope", "prompt-a-2",
                new AiAgentRunRequest.AiAgentRunContext(DS_A, "sales", "public", "tab-e"),
                null, null), new RecordingTransport());

        for (int i = 1; i <= 3; i++) {
            assertThat(gateway.requests().get(i).messages())
                    .extracting(message -> message.content())
                    .doesNotContain("prompt-a", "scope-a");
        }
        assertThat(gateway.requests().get(4).messages().subList(1, 4))
                .extracting(message -> message.content())
                .containsExactly("prompt-a", "scope-a", "prompt-a-2")
                .doesNotContain("scope-b", "scope-c", "scope-d");
    }

    @Test
    void expiredConversationStateIsNotReused() {
        ScriptedGateway gateway = new ScriptedGateway().then(answer("old-answer")).then(answer("new-answer"));
        AiAgentRuntimeService runtime = runtime(gateway, List.of());
        AiAgentRunRequest request = new AiAgentRunRequest("expiring", "old-prompt",
                new AiAgentRunRequest.AiAgentRunContext(DS_A, "sales", "public", "tab"), null, null);

        runtime.execute(request, new RecordingTransport());
        clock.advance(TimeUnit.MINUTES.toMillis(31));
        runtime.execute(new AiAgentRunRequest("expiring", "new-prompt", request.context(), null, null),
                new RecordingTransport());

        assertThat(gateway.requests().get(1).messages())
                .extracting(message -> message.content())
                .contains("new-prompt")
                .doesNotContain("old-prompt", "old-answer");
    }

    @Test
    void conversationStateCacheAndStoredAssistantContentAreBounded() throws Exception {
        String oversizedAnswer = "x".repeat(20_000) + "HISTORY_TAIL";
        ScriptedGateway historyGateway = new ScriptedGateway()
                .then(answer(oversizedAnswer)).then(answer("done"));
        AiAgentRuntimeServiceImpl historyRuntime = (AiAgentRuntimeServiceImpl) runtime(historyGateway, List.of());
        AiAgentRunRequest.AiAgentRunContext context = new AiAgentRunRequest.AiAgentRunContext(
                DS_A, "sales", "public", "tab");
        historyRuntime.execute(new AiAgentRunRequest("bounded-content", "first", context, null, null),
                new RecordingTransport());
        historyRuntime.execute(new AiAgentRunRequest("bounded-content", "second", context, null, null),
                new RecordingTransport());

        String storedAssistant = historyGateway.requests().get(1).messages().get(2).content();
        assertThat(storedAssistant).endsWith("...[已裁剪]")
                .doesNotContain("HISTORY_TAIL");
        assertThat(storedAssistant.length()).isLessThan(12_100);

        ScriptedGateway cacheGateway = new ScriptedGateway().then(answer("ok"));
        AiAgentRuntimeServiceImpl cacheRuntime = (AiAgentRuntimeServiceImpl) runtime(cacheGateway, List.of());
        for (int i = 0; i < 270; i++) {
            clock.advance(1L);
            cacheRuntime.execute(new AiAgentRunRequest("cache-" + i, "p" + i, context, null, null),
                    new RecordingTransport());
        }
        java.lang.reflect.Field statesField = AiAgentRuntimeServiceImpl.class
                .getDeclaredField("conversationStates");
        statesField.setAccessible(true);
        Map<?, ?> states = (Map<?, ?>) statesField.get(cacheRuntime);
        assertThat(states).hasSizeLessThanOrEqualTo(256);
    }

    @Test
    void extendedContextIsImmutableBoundedAndSanitized() {
        List<Object> resultRows = new ArrayList<>();
        resultRows.add("before-snapshot");
        Map<String, Object> resultSummary = new java.util.LinkedHashMap<>();
        resultSummary.put("rows", resultRows);
        resultSummary.put("apiKeyValue", "sk-result-secret-12345678");
        Map<String, Object> selectedObject = new java.util.LinkedHashMap<>();
        selectedObject.put("name", "orders-before");
        selectedObject.put("user_password", "selected-secret");
        AiAgentRunRequest.AiAgentRunContext context = new AiAgentRunRequest.AiAgentRunContext(
                DS_A, "sales", "public", "tab-1",
                "select 1; password=sql-secret " + "x".repeat(5_000) + "SQL_TAIL_SHOULD_BE_TRUNCATED",
                resultSummary, Map.of("message", "Authorization: Bearer error-secret-token"), selectedObject);

        resultRows.add("after-snapshot");
        selectedObject.put("name", "orders-after");
        resultSummary.put("newField", "after-snapshot");
        ScriptedGateway gateway = new ScriptedGateway().then(answer("ok"));

        runtime(gateway, List.of()).execute(
                new AiAgentRunRequest("context-conv", "inspect", context, null, null),
                new RecordingTransport());

        String systemPrompt = gateway.requests().get(0).messages().get(0).content();
        assertThat(systemPrompt)
                .contains("orders-before", "before-snapshot")
                .doesNotContain("orders-after", "after-snapshot", "selected-secret", "sql-secret",
                        "sk-result-secret-12345678", "error-secret-token", "SQL_TAIL_SHOULD_BE_TRUNCATED");
        assertThat(systemPrompt.length()).isLessThan(8_000);
    }

    @Test
    void legacyContextJsonLeavesExtendedFieldsEmpty() throws Exception {
        String json = "{\"conversationId\":\"legacy\",\"prompt\":\"hi\",\"context\":{"
                + "\"dataSourceId\":1,\"databaseName\":\"sales\","
                + "\"schemaName\":\"public\",\"workbenchTabId\":\"tab-old\"}}";

        AiAgentRunRequest legacy = new ObjectMapper().readValue(json, AiAgentRunRequest.class);

        assertThat(legacy.context().dataSourceId()).isEqualTo(1L);
        assertThat(legacy.context().currentSql()).isNull();
        assertThat(legacy.context().resultSummary()).isNull();
        assertThat(legacy.context().errorSummary()).isNull();
        assertThat(legacy.context().selectedObject()).isNull();
    }

    @Test
    void concurrentRunsInSameConversationAreSerializedAndSeeCommittedHistory() throws Exception {
        java.util.concurrent.CountDownLatch firstEntered = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch releaseFirst = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch secondEntered = new java.util.concurrent.CountDownLatch(1);
        ScriptedGateway gateway = new ScriptedGateway()
                .then(req -> {
                    firstEntered.countDown();
                    try {
                        releaseFirst.await(5, TimeUnit.SECONDS);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                    return answer("first-answer");
                })
                .then(req -> {
                    secondEntered.countDown();
                    return answer("second-answer");
                });
        AiAgentRuntimeService runtime = runtime(gateway, List.of());
        AiAgentRunRequest.AiAgentRunContext context = AiAgentRunRequest.AiAgentRunContext.empty();
        RecordingTransport firstTransport = new RecordingTransport();
        RecordingTransport secondTransport = new RecordingTransport();

        runtime.start(new AiAgentRunRequest("shared-conv", "first-prompt", context, null, null), firstTransport);
        assertThat(firstEntered.await(5, TimeUnit.SECONDS)).isTrue();
        runtime.start(new AiAgentRunRequest("shared-conv", "second-prompt", context, null, null), secondTransport);
        try {
            assertThat(secondEntered.await(150, TimeUnit.MILLISECONDS)).isFalse();
        } finally {
            releaseFirst.countDown();
        }
        awaitTerminal(firstTransport);
        awaitTerminal(secondTransport);
        awaitRegistryEmpty();

        assertThat(secondEntered.getCount()).isZero();
        assertThat(gateway.requests().get(1).messages().subList(1, 4))
                .extracting(message -> message.content())
                .containsExactly("first-prompt", "first-answer", "second-prompt");
        assertThat(firstTransport.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
        assertThat(secondTransport.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
    }

    // ------------------------------------------------------------- 并发与分片上限

    @Test
    void productionModelExecutorIsBoundedAndNeverFallsBackToCallerThread() throws Exception {
        ExecutorService executor = new com.magicsqlai.config.AiAgentExecutorConfig(properties)
                .aiAgentModelExecutor();
        java.util.concurrent.CountDownLatch allEntered = new java.util.concurrent.CountDownLatch(
                properties.getMaxConcurrentRuns());
        java.util.concurrent.CountDownLatch release = new java.util.concurrent.CountDownLatch(1);
        try {
            for (int i = 0; i < properties.getMaxConcurrentRuns(); i++) {
                executor.execute(() -> {
                    allEntered.countDown();
                    try {
                        release.await(5, TimeUnit.SECONDS);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                });
            }
            assertThat(allEntered.await(5, TimeUnit.SECONDS)).isTrue();
            assertThatThrownBy(() -> executor.execute(() -> {
                throw new AssertionError("不得退化到调用线程");
            })).isInstanceOf(java.util.concurrent.RejectedExecutionException.class);
            java.util.concurrent.ThreadPoolExecutor pool =
                    (java.util.concurrent.ThreadPoolExecutor) executor;
            assertThat(pool.getMaximumPoolSize()).isEqualTo(properties.getMaxConcurrentRuns());
            assertThat(pool.getQueue()).isEmpty();
        } finally {
            release.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void ninthConcurrentRunIsRejectedBeforeAnyEvent() {
        // 占满 8 个活动 run（直接注册 RUNNING 状态的 run，等价于 8 个并发在跑）
        for (int i = 0; i < properties.getMaxConcurrentRuns(); i++) {
            String runId = "run-hold-" + i;
            AiAgentRun held = new AiAgentRun(runId, "conv-hold-" + i, AiAgentRunRequest.AiAgentRunContext.empty(),
                    "p", null, 12, clock.millis(), 300_000L,
                    new AiAgentEventSink("conv-hold-" + i, runId, new RecordingTransport()));
            held.advanceStatus(AiAgentRunStatus.RUNNING);
            runRegistry.register(held);
        }
        RecordingTransport transport = new RecordingTransport();

        assertThatThrownBy(() -> runtime(new ScriptedGateway().then(answer("x")), List.of())
                .execute(request("第 9 个"), transport))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("并发已满");
        // 拒绝发生在创建阶段：RUN_CREATED 都没发，不能有任何事件泄漏给这次请求的 transport
        assertThat(transport.events()).isEmpty();
        assertThat(runRegistry.activeCount()).isEqualTo(properties.getMaxConcurrentRuns());
    }

    @Test
    void simultaneousContendersForLastSlotProduceOneRunAndOneEventlessRejection() throws Exception {
        properties.setMaxConcurrentRuns(1);
        java.util.concurrent.CountDownLatch modelEntered = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch releaseModel = new java.util.concurrent.CountDownLatch(1);
        ScriptedGateway gateway = new ScriptedGateway().then(request -> {
            modelEntered.countDown();
            try {
                releaseModel.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return answer("winner");
        });
        AiAgentRuntimeService runtime = runtime(gateway, List.of());
        RecordingTransport firstTransport = new RecordingTransport();
        RecordingTransport secondTransport = new RecordingTransport();
        java.util.concurrent.CountDownLatch ready = new java.util.concurrent.CountDownLatch(2);
        java.util.concurrent.CountDownLatch startRace = new java.util.concurrent.CountDownLatch(1);
        ExecutorService contenders = Executors.newFixedThreadPool(2);

        try {
            java.util.concurrent.Future<Object> first = contenders.submit(() -> {
                ready.countDown();
                startRace.await(5, TimeUnit.SECONDS);
                try {
                    return runtime.start(new AiAgentRunRequest(
                            "slot-a", "a", AiAgentRunRequest.AiAgentRunContext.empty(), null, null),
                            firstTransport);
                } catch (RuntimeException e) {
                    return e;
                }
            });
            java.util.concurrent.Future<Object> second = contenders.submit(() -> {
                ready.countDown();
                startRace.await(5, TimeUnit.SECONDS);
                try {
                    return runtime.start(new AiAgentRunRequest(
                            "slot-b", "b", AiAgentRunRequest.AiAgentRunContext.empty(), null, null),
                            secondTransport);
                } catch (RuntimeException e) {
                    return e;
                }
            });
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            startRace.countDown();
            Object firstResult = first.get(5, TimeUnit.SECONDS);
            Object secondResult = second.get(5, TimeUnit.SECONDS);
            assertThat(List.of(firstResult, secondResult).stream().filter(AiAgentRun.class::isInstance).count())
                    .isEqualTo(1);
            assertThat(List.of(firstResult, secondResult).stream().filter(BusinessException.class::isInstance).count())
                    .isEqualTo(1);
            assertThat(modelEntered.await(5, TimeUnit.SECONDS)).isTrue();
            assertThat(firstTransport.countOf(AiAgentEventType.RUN_CREATED)
                    + secondTransport.countOf(AiAgentEventType.RUN_CREATED)).isEqualTo(1);
            RecordingTransport rejected = firstResult instanceof BusinessException
                    ? firstTransport : secondTransport;
            RecordingTransport accepted = firstResult instanceof AiAgentRun
                    ? firstTransport : secondTransport;
            assertThat(rejected.events()).isEmpty();
            assertThat(runRegistry.activeCount()).isEqualTo(1);
            assertThat(accepted.events()).allSatisfy(event -> assertThat(event.runId()).isNotBlank());

            releaseModel.countDown();
            awaitTerminal(accepted);
            awaitRegistryEmpty();
        } finally {
            releaseModel.countDown();
            contenders.shutdownNow();
        }
    }

    @Test
    void runExecutorRejectionUsesCreatedRunIdForItsSingleTerminal() throws Exception {
        java.util.concurrent.CountDownLatch executorOccupied = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch releaseExecutor = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.ThreadPoolExecutor rejectingExecutor = new java.util.concurrent.ThreadPoolExecutor(
                1, 1, 0L, TimeUnit.MILLISECONDS, new java.util.concurrent.SynchronousQueue<>(),
                new java.util.concurrent.ThreadPoolExecutor.AbortPolicy());
        rejectingExecutor.submit(() -> {
            executorOccupied.countDown();
            releaseExecutor.await(5, TimeUnit.SECONDS);
            return null;
        });
        assertThat(executorOccupied.await(5, TimeUnit.SECONDS)).isTrue();
        RecordingTransport transport = new RecordingTransport();
        AiAgentRuntimeService runtime = new AiAgentRuntimeServiceImpl(
                new ScriptedGateway().then(answer("不应调用")), new AiToolRegistry(List.of()),
                runRegistry, properties, rejectingExecutor, toolExecutor,
                sqlExecutorService, new ObjectMapper(), clock);

        try {
            AiAgentRun run = runtime.start(request("提交失败"), transport);

            assertThat(transport.eventNames()).containsExactly(
                    AiAgentEventType.RUN_CREATED, AiAgentEventType.RUN_FAILED);
            assertThat(transport.events()).allSatisfy(event -> assertThat(event.runId()).isEqualTo(run.getRunId()));
            assertThat(transport.events().stream().filter(event ->
                    AiAgentEventType.isTerminal(event.event())).count()).isEqualTo(1);
            assertThat(runRegistry.activeCount()).isZero();
        } finally {
            releaseExecutor.countDown();
            rejectingExecutor.shutdownNow();
        }
    }

    @Test
    void parallelToolsAreSlicedByMaxParallelTools() {
        properties.setMaxParallelTools(4);
        AtomicInteger concurrent = new AtomicInteger();
        AtomicInteger peak = new AtomicInteger();
        StubTool tool = StubTool.of("metadata.tables", true, (ctx, args) -> {
            peak.accumulateAndGet(concurrent.incrementAndGet(), Math::max);
            try {
                Thread.sleep(30);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            concurrent.decrementAndGet();
            return AiToolResult.ok(Map.of(), "done");
        });
        // 同轮 5 个 parallelSafe 调用（参数各不相同，避免先被死循环检测拦下）
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(
                        call("c1", "metadata.tables", "{\"limit\":1}"),
                        call("c2", "metadata.tables", "{\"limit\":2}"),
                        call("c3", "metadata.tables", "{\"limit\":3}"),
                        call("c4", "metadata.tables", "{\"limit\":4}"),
                        call("c5", "metadata.tables", "{\"limit\":5}")))
                .then(answer("查完了。"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).execute(request("查 5 次"), transport);

        // 片内并发、片间串行：峰值不得超过 maxParallelTools，且 5 个全部执行
        assertThat(peak.get()).isLessThanOrEqualTo(4).isGreaterThanOrEqualTo(2);
        assertThat(tool.invocations()).hasSize(5);
        assertThat(transport.countOf(AiAgentEventType.TOOL_COMPLETED)).isEqualTo(5);
        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
    }

    @Test
    void toolCallsBeyondMaxPerTurnAreTruncatedToFirstEight() {
        // 锚定当前实现语义：超出 maxToolCallsPerTurn=8 是"截断执行前 8 个"，
        // 不是指导文档措辞的"整轮拒绝"
        StubTool tool = StubTool.ok("metadata.tables", true, "ok");
        List<AiToolCall> calls = new ArrayList<>();
        for (int i = 1; i <= 10; i++) {
            calls.add(call("c" + i, "metadata.tables", "{\"limit\":" + i + "}"));
        }
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(calls.toArray(new AiToolCall[0])))
                .then(answer("查完了。"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).execute(request("查 10 次"), transport);

        // 模型实际给了 10 个，事件如实上报；执行层只放前 8 个
        assertThat(transport.firstOf(AiAgentEventType.MODEL_COMPLETED).data())
                .containsEntry("toolCallCount", 10);
        assertThat(tool.invocations()).hasSize(8);
        assertThat(transport.allOf(AiAgentEventType.TOOL_STARTED).stream()
                .map(e -> e.data().get("toolCallId")).toList())
                .containsExactly("c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8");
        assertThat(transport.countOf(AiAgentEventType.TOOL_COMPLETED)).isEqualTo(8);
        // 回填给模型的 assistant(tool_calls) 与 tool 消息都只有前 8 个，c9/c10 不得出现
        var second = gateway.requests().get(1).messages();
        assertThat(second.get(2).toolCalls().stream().map(AiToolCall::id).toList())
                .containsExactly("c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8");
        assertThat(second.stream().filter(m -> "tool".equals(m.role())).count()).isEqualTo(8);
        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
        assertThat(transport.last().data()).containsEntry("toolCalls", 8);
    }

    // ------------------------------------------------------------- 取消语义（阻塞中）

    @Test
    void cancelDuringToolExecutionInterruptsFutureAndSkipsRemainingTools() throws Exception {
        java.util.concurrent.CountDownLatch toolEntered = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch releaseTool = new java.util.concurrent.CountDownLatch(1);
        AtomicInteger interrupted = new AtomicInteger();
        StubTool tool = StubTool.of("sql.execute_select", false, (ctx, args) -> {
            toolEntered.countDown();
            try {
                releaseTool.await(10, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                interrupted.incrementAndGet();   // Future.cancel(true) 打断阻塞中的工具线程
                Thread.currentThread().interrupt();
            }
            return AiToolResult.ok(Map.of(), "done");
        });
        // 同轮两个串行工具：取消时第二个绝不能启动
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(
                        call("c1", "sql.execute_select", "{\"sql\":\"select 1\"}"),
                        call("c2", "sql.execute_select", "{\"sql\":\"select 2\"}")))
                .then(answer("不该走到这里"));
        RecordingTransport transport = new RecordingTransport();
        AiAgentRuntimeService runtime = runtime(gateway, List.of(tool));

        AiAgentRun run = runtime.start(request("跑两个查询"), transport);
        assertThat(toolEntered.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(runtime.cancel(run.getRunId())).isTrue();
        awaitTerminal(transport);
        releaseTool.countDown();
        awaitRegistryEmpty();

        assertThat(interrupted.get()).isEqualTo(1);
        assertThat(tool.invocations()).hasSize(1);
        assertThat(gateway.callCount()).isEqualTo(1);
        assertThat(transport.countOf(AiAgentEventType.TOOL_STARTED)).isEqualTo(1);
        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_CANCELLED);
        assertThat(transport.events().stream().filter(e -> AiAgentEventType.isTerminal(e.event())).count())
                .isEqualTo(1);
        assertThat(transport.countOf(AiAgentEventType.RUN_COMPLETED)).isZero();
        assertThat(transport.countOf(AiAgentEventType.RUN_FAILED)).isZero();
        ArgumentCaptor<String> executionIds = ArgumentCaptor.forClass(String.class);
        verify(sqlExecutorService, atLeastOnce()).cancelExecution(executionIds.capture());
        assertThat(executionIds.getAllValues()).allMatch(id -> id.startsWith("agent-sql-"));
        assertThat(executionIds.getAllValues()).containsOnly(executionIds.getValue());
    }

    @Test
    void cancelDuringModelCallEndsWithSingleCancelledTerminal() throws Exception {
        java.util.concurrent.CountDownLatch modelEntered = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch releaseModel = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch secondModelEntered = new java.util.concurrent.CountDownLatch(1);
        AtomicInteger calls = new AtomicInteger();
        com.magicsqlai.service.LlmGatewayService gateway = mock(com.magicsqlai.service.LlmGatewayService.class);
        org.mockito.Mockito.when(gateway.chat(
                org.mockito.ArgumentMatchers.any(com.magicsqlai.dto.agent.AiChatRequest.class)))
                .thenAnswer(invocation -> {
                    if (calls.incrementAndGet() == 1) {
                        modelEntered.countDown();
                        while (releaseModel.getCount() > 0) {
                            try {
                                releaseModel.await(5, TimeUnit.SECONDS);
                            } catch (InterruptedException ignored) {
                                // 模拟底层 HTTP/provider 吞掉 interrupt，继续占用有界后台线程。
                            }
                        }
                        return answer("迟到且不得发布的内容");
                    }
                    secondModelEntered.countDown();
                    return answer("第二次调用正常完成");
                });
        AiAgentRuntimeService runtime = new AiAgentRuntimeServiceImpl(
                gateway, new AiToolRegistry(List.of()), runRegistry, properties,
                runExecutor, toolExecutor, sqlExecutorService, new ObjectMapper(), clock);
        AiAgentRunRequest firstRequest = new AiAgentRunRequest(
                "shared-cancel", "first", new AiAgentRunRequest.AiAgentRunContext(
                DS_A, "sales", "public", "tab-1"), null, null);
        AiAgentRunRequest secondRequest = new AiAgentRunRequest(
                "shared-cancel", "second", new AiAgentRunRequest.AiAgentRunContext(
                DS_A, "sales", "public", "tab-2"), null, null);
        RecordingTransport firstTransport = new RecordingTransport();
        RecordingTransport secondTransport = new RecordingTransport();

        AiAgentRun first = runtime.start(firstRequest, firstTransport);
        assertThat(modelEntered.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(runtime.cancel(first.getRunId())).isTrue();
        awaitTerminal(firstTransport);
        awaitRegistryEmpty();

        runtime.start(secondRequest, secondTransport);
        try {
            assertThat(secondModelEntered.await(1, TimeUnit.SECONDS)).isTrue();
            awaitTerminal(secondTransport);
        } finally {
            releaseModel.countDown();
        }
        awaitRegistryEmpty();

        assertThat(firstTransport.last().event()).isEqualTo(AiAgentEventType.RUN_CANCELLED);
        assertThat(firstTransport.events().stream().filter(e -> AiAgentEventType.isTerminal(e.event())).count())
                .isEqualTo(1);
        assertThat(firstTransport.countOf(AiAgentEventType.MESSAGE_COMPLETED)).isZero();
        assertThat(firstTransport.countOf(AiAgentEventType.RUN_COMPLETED)).isZero();
        assertThat(secondTransport.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
        assertThat(calls.get()).isEqualTo(2);
    }

    @Test
    void runTimeoutReleasesRegistryWhileInterruptIgnoringProviderFinishesInBoundedPool() throws Exception {
        properties.setRunTimeoutMs(1_000L);
        java.util.concurrent.CountDownLatch modelEntered = new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch releaseModel = new java.util.concurrent.CountDownLatch(1);
        com.magicsqlai.service.LlmGatewayService gateway = mock(com.magicsqlai.service.LlmGatewayService.class);
        org.mockito.Mockito.when(gateway.chat(
                org.mockito.ArgumentMatchers.any(com.magicsqlai.dto.agent.AiChatRequest.class)))
                .thenAnswer(invocation -> {
                    modelEntered.countDown();
                    while (releaseModel.getCount() > 0) {
                        try {
                            releaseModel.await(5, TimeUnit.SECONDS);
                        } catch (InterruptedException ignored) {
                            // 模拟无法硬杀的底层请求。
                        }
                    }
                    return answer("超时后的迟到响应");
                });
        AiAgentRuntimeService runtime = new AiAgentRuntimeServiceImpl(
                gateway, new AiToolRegistry(List.of()), runRegistry, properties,
                runExecutor, toolExecutor, sqlExecutorService, new ObjectMapper(), Clock.systemUTC());
        RecordingTransport transport = new RecordingTransport();

        try {
            runtime.start(request("慢模型"), transport);
            assertThat(modelEntered.await(5, TimeUnit.SECONDS)).isTrue();
            awaitTerminal(transport);
            awaitRegistryEmpty();

            assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_FAILED);
            assertThat(transport.last().data()).containsEntry(
                    "errorCode", AiAgentErrorCode.RUN_TIMEOUT.code());
            assertThat(transport.events().stream().filter(e -> AiAgentEventType.isTerminal(e.event())).count())
                    .isEqualTo(1);
            assertThat(transport.countOf(AiAgentEventType.RUN_COMPLETED)).isZero();
        } finally {
            releaseModel.countDown();
        }
    }

    // ------------------------------------------------------------- 异常兜底

    @Test
    void uncaughtExceptionInAsyncStartCleansRegistryAndEmitsTerminal() {
        StubTool tool = StubTool.ok("metadata.tables", true, "ok");
        // 工具注册表在工具阶段抛未捕获异常：runLoopSafely 必须兜底终态并释放 registry
        AiToolRegistry broken = new AiToolRegistry(List.of(tool)) {
            @Override
            public boolean contains(String name) {
                throw new IllegalStateException("模拟注册表内部损坏");
            }
        };
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "metadata.tables", "{}")))
                .then(answer("不该走到这里"));
        RecordingTransport transport = new RecordingTransport();
        AiAgentRuntimeService runtime = new AiAgentRuntimeServiceImpl(gateway, broken, runRegistry, properties,
                runExecutor, toolExecutor, new ObjectMapper(), clock);

        runtime.start(request("列出表"), transport);
        awaitTerminal(transport);
        awaitRegistryEmpty();

        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_FAILED);
        assertThat(transport.last().data())
                .containsEntry("errorCode", AiAgentErrorCode.INTERNAL_ERROR.code());
        assertThat(transport.events().stream().filter(e -> AiAgentEventType.isTerminal(e.event())).count())
                .isEqualTo(1);
        assertThat(transport.isCompleted()).isTrue();
    }

    // ------------------------------------------------------------- 参数解析

    @Test
    void invalidJsonArgumentsAreFedBackAsArgumentErrorAndRunContinues() {
        // 非法 JSON 被解析层收敛为 {}（见 AiAgentRuntimeServiceImpl.parseArguments 注释），
        // 由工具层按缺参报 TOOL_ARGUMENT_INVALID 回填给模型，run 不因此中断
        StubTool tool = StubTool.of("metadata.table_detail", true, (ctx, args) -> {
            if (!args.hasNonNull("tableName")) {
                throw new AiToolArgumentException("缺少必填参数: tableName");
            }
            return AiToolResult.ok(Map.of("tableName", args.get("tableName").asText()), "orders 有 8 列");
        });
        ScriptedGateway gateway = new ScriptedGateway()
                .then(toolCalls(call("c1", "metadata.table_detail", "{这不是合法 JSON")))
                .then(answer("orders 有 8 列。"));
        RecordingTransport transport = new RecordingTransport();

        runtime(gateway, List.of(tool)).execute(request("看 orders 结构"), transport);

        assertThat(transport.firstOf(AiAgentEventType.TOOL_STARTED).data())
                .containsEntry("argumentsSummary", "{}");
        assertThat(transport.firstOf(AiAgentEventType.TOOL_FAILED).data())
                .containsEntry("errorCode", AiAgentErrorCode.TOOL_ARGUMENT_INVALID.code());
        // 参数错误必须进入模型上下文，模型才能自我修正
        assertThat(gateway.requests().get(1).messages().get(3).content()).contains("tableName");
        assertThat(transport.last().event()).isEqualTo(AiAgentEventType.RUN_COMPLETED);
    }

    // ------------------------------------------------------------- registry 清理

    @Test
    void everyFailureTerminalLeavesRegistryEmpty() {
        StubTool tool = StubTool.ok("metadata.tables", true, "ok");

        // MAX_TURNS_EXCEEDED
        properties.setMaxTurns(5);
        AtomicInteger seq = new AtomicInteger();
        ScriptedGateway looping = new ScriptedGateway().then(req ->
                toolCalls(call("c" + seq.get(), "metadata.tables", "{\"limit\":" + seq.incrementAndGet() + "}")));
        RecordingTransport maxTurns = new RecordingTransport();
        runtime(looping, List.of(tool)).execute(request("一直查"), maxTurns);
        assertThat(maxTurns.last().event()).isEqualTo(AiAgentEventType.RUN_FAILED);
        assertThat(maxTurns.last().data())
                .containsEntry("errorCode", AiAgentErrorCode.MAX_TURNS_EXCEEDED.code());
        assertThat(runRegistry.activeCount()).isZero();

        // RUN_TIMEOUT
        properties.setRunTimeoutMs(5_000L);
        ScriptedGateway slow = new ScriptedGateway().then(req -> {
            clock.advance(6_000L);
            return toolCalls(call("c1", "metadata.tables", "{}"));
        });
        RecordingTransport timeout = new RecordingTransport();
        runtime(slow, List.of(tool)).execute(request("慢查询"), timeout);
        assertThat(timeout.last().event()).isEqualTo(AiAgentEventType.RUN_FAILED);
        assertThat(timeout.last().data()).containsEntry("errorCode", AiAgentErrorCode.RUN_TIMEOUT.code());
        assertThat(runRegistry.activeCount()).isZero();

        // RUN_CANCELLED
        RecordingTransport cancelled = new RecordingTransport();
        ScriptedGateway cancellable = new ScriptedGateway().then(req -> {
            runRegistry.cancel(runIdOf(cancelled));
            return answer("部分内容");
        });
        runtime(cancellable, List.of(tool)).execute(request("分析"), cancelled);
        assertThat(cancelled.last().event()).isEqualTo(AiAgentEventType.RUN_CANCELLED);
        assertThat(runRegistry.activeCount()).isZero();

        // TOOL_LOOP_DETECTED
        ScriptedGateway repeat = new ScriptedGateway().then(req ->
                toolCalls(call("c" + seq.get(), "metadata.tables", "{\"limit\":7}")));
        RecordingTransport looped = new RecordingTransport();
        runtime(repeat, List.of(tool)).execute(request("反复查"), looped);
        assertThat(looped.last().event()).isEqualTo(AiAgentEventType.RUN_FAILED);
        assertThat(looped.last().data())
                .containsEntry("errorCode", AiAgentErrorCode.TOOL_LOOP_DETECTED.code());
        assertThat(runRegistry.activeCount()).isZero();
    }

    // ------------------------------------------------------------- helpers

    private AiAgentRuntimeService runtime(ScriptedGateway gateway, List<AiTool> tools) {
        return new AiAgentRuntimeServiceImpl(gateway, new AiToolRegistry(tools), runRegistry, properties,
                runExecutor, toolExecutor, sqlExecutorService, new ObjectMapper(), clock);
    }

    private static String runIdOf(RecordingTransport transport) {
        return transport.firstOf(AiAgentEventType.RUN_CREATED).runId();
    }

    /**
     * 异步路径（start）等待终态事件，轮询代替 sleep 猜测。
     */
    private static void awaitTerminal(RecordingTransport transport) {
        long deadline = System.currentTimeMillis() + 5_000L;
        while (System.currentTimeMillis() < deadline) {
            if (transport.events().stream().anyMatch(e -> AiAgentEventType.isTerminal(e.event()))) {
                return;
            }
            try {
                Thread.sleep(10);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        throw new AssertionError("等待终态事件超时，实际: " + transport.eventNames());
    }

    /**
     * 终态事件发出后 registry 清理由 finally 完成，断言前必须等它落地。
     */
    private void awaitRegistryEmpty() {
        long deadline = System.currentTimeMillis() + 5_000L;
        while (runRegistry.activeCount() > 0 && System.currentTimeMillis() < deadline) {
            try {
                Thread.sleep(10);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        assertThat(runRegistry.activeCount()).isZero();
    }

    private AiAgentRunRequest request(String prompt) {
        return requestWith(DS_A, "sales", prompt);
    }

    private AiAgentRunRequest requestWith(Long dataSourceId, String database) {
        return requestWith(dataSourceId, database, "查询");
    }

    private AiAgentRunRequest requestWith(Long dataSourceId, String database, String prompt) {
        return new AiAgentRunRequest(null, prompt,
                new AiAgentRunRequest.AiAgentRunContext(dataSourceId, database, null, "tab-1"), null, null);
    }

    /**
     * 可控时钟：超时用例通过显式 advance 推进，不使用 sleep。
     */
    private static final class MutableClock extends Clock {
        private long millis;

        MutableClock(long millis) {
            this.millis = millis;
        }

        void advance(long delta) {
            millis += delta;
        }

        @Override
        public long millis() {
            return millis;
        }

        @Override
        public Instant instant() {
            return Instant.ofEpochMilli(millis);
        }

        @Override
        public ZoneId getZone() {
            return ZoneId.of("UTC");
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }
    }

    /**
     * 可编程工具替身，记录每次调用看到的上下文与参数。
     */
    private static final class StubTool implements AiTool {
        private final AiToolDefinition definition;
        private final ToolBody body;
        private final List<AiToolContext> invocations = new CopyOnWriteArrayList<>();

        private StubTool(AiToolDefinition definition, ToolBody body) {
            this.definition = definition;
            this.body = body;
        }

        static StubTool ok(String name, boolean parallelSafe, String summary) {
            return of(name, parallelSafe, (ctx, args) -> AiToolResult.ok(Map.of("ok", true), summary));
        }

        static StubTool of(String name, boolean parallelSafe, ToolBody body) {
            return new StubTool(AiToolDefinition.readOnly(name, name + " 描述",
                    Map.of("type", "object", "properties", Map.of()), parallelSafe), body);
        }

        List<AiToolContext> invocations() {
            return new ArrayList<>(invocations);
        }

        @Override
        public AiToolDefinition definition() {
            return definition;
        }

        @Override
        public AiToolResult execute(AiToolContext context, JsonNode arguments) throws Exception {
            invocations.add(context);
            return body.run(context, arguments);
        }
    }

    @FunctionalInterface
    private interface ToolBody {
        AiToolResult run(AiToolContext context, JsonNode arguments) throws Exception;
    }
}
