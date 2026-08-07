package com.magicsqlai.service.agent.impl;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.AiAgentProperties;
import com.magicsqlai.dto.agent.AiAgentErrorCode;
import com.magicsqlai.dto.agent.AiAgentEvent;
import com.magicsqlai.dto.agent.AiAgentEventType;
import com.magicsqlai.dto.agent.AiAgentRunRequest;
import com.magicsqlai.dto.agent.AiAgentRunStatus;
import com.magicsqlai.dto.agent.AiChatMessage;
import com.magicsqlai.dto.agent.AiChatRequest;
import com.magicsqlai.dto.agent.AiChatResponse;
import com.magicsqlai.dto.agent.AiToolCall;
import com.magicsqlai.dto.agent.AiToolDefinition;
import com.magicsqlai.service.LlmGatewayService;
import com.magicsqlai.service.SqlExecutorService;
import com.magicsqlai.service.agent.AiAgentEventSink;
import com.magicsqlai.service.agent.AiAgentEventTransport;
import com.magicsqlai.service.agent.AiAgentRun;
import com.magicsqlai.service.agent.AiAgentRunRegistry;
import com.magicsqlai.service.agent.AiAgentRuntimeService;
import com.magicsqlai.service.agent.AiAgentToolLoopDetector;
import com.magicsqlai.service.tool.AiToolContext;
import com.magicsqlai.service.tool.AiToolErrorCode;
import com.magicsqlai.service.tool.AiToolExecutionContext;
import com.magicsqlai.service.tool.AiToolRegistry;
import com.magicsqlai.service.tool.AiToolResult;
import com.magicsqlai.service.tool.AiToolSanitizer;
import com.magicsqlai.service.tool.impl.ExecuteSelectAiTool;
import com.magicsqlai.vo.TokenUsageVO;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Agent Runtime 主循环实现（开发指导 §7）。
 *
 * <p>不改写 {@code AiOrchestratorServiceImpl}，只在 {@link AiToolRegistry} 与
 * {@link LlmGatewayService#chat} 之上组装状态机；本类不接触 JDBC。
 */
@Slf4j
@Service
public class AiAgentRuntimeServiceImpl implements AiAgentRuntimeService {

    private final LlmGatewayService llmGatewayService;
    private final AiToolRegistry toolRegistry;
    private final AiAgentRunRegistry runRegistry;
    private final AiAgentProperties properties;
    private final ExecutorService runExecutor;
    private final ExecutorService modelExecutor;
    private final ExecutorService toolExecutor;
    private final SqlExecutorService sqlExecutorService;
    private static final String TOOL_TIMEOUT_ERROR = "TOOL_TIMEOUT";
    private static final int MAX_CONTEXT_SQL_CHARS = 4_000;
    private static final int MAX_CONTEXT_VALUE_CHARS = 1_000;
    private static final int MAX_CONVERSATION_ID_CHARS = 256;
    private static final int MAX_SCOPE_VALUE_CHARS = 256;
    private static final int MAX_HISTORY_CONTENT_CHARS = 12_000;
    private static final int MAX_CONVERSATION_STATES = 256;
    private static final long CONVERSATION_STATE_TTL_MS = TimeUnit.MINUTES.toMillis(30);

    private final ObjectMapper objectMapper;
    private final Clock clock;
    private final Map<String, Set<String>> activeSqlExecutionIds = new ConcurrentHashMap<>();
    private final Map<ConversationKey, ConversationState> conversationStates = new ConcurrentHashMap<>();

    // 有多个构造，必须显式标注注入点，否则 Spring 会去找默认构造并在启动期直接失败
    @Autowired
    public AiAgentRuntimeServiceImpl(LlmGatewayService llmGatewayService,
                                     AiToolRegistry toolRegistry,
                                     AiAgentRunRegistry runRegistry,
                                     AiAgentProperties properties,
                                     @Qualifier("aiAgentRunExecutor") ExecutorService runExecutor,
                                     @Qualifier("aiAgentModelExecutor") ExecutorService modelExecutor,
                                     @Qualifier("aiAgentToolExecutor") ExecutorService toolExecutor,
                                     SqlExecutorService sqlExecutorService) {
        this(llmGatewayService, toolRegistry, runRegistry, properties, runExecutor, modelExecutor, toolExecutor,
                sqlExecutorService, new ObjectMapper(), Clock.systemUTC());
    }

    /** 兼容旧测试构造：测试线程池通常可扩展，模型调用使用 runExecutor 的独立任务。 */
    public AiAgentRuntimeServiceImpl(LlmGatewayService llmGatewayService,
                                     AiToolRegistry toolRegistry,
                                     AiAgentRunRegistry runRegistry,
                                     AiAgentProperties properties,
                                     ExecutorService runExecutor,
                                     ExecutorService toolExecutor,
                                     ObjectMapper objectMapper,
                                     Clock clock) {
        this(llmGatewayService, toolRegistry, runRegistry, properties, runExecutor, runExecutor, toolExecutor,
                null, objectMapper, clock);
    }

    /** 兼容可注入 SQL 取消服务的旧测试构造。 */
    public AiAgentRuntimeServiceImpl(LlmGatewayService llmGatewayService,
                                     AiToolRegistry toolRegistry,
                                     AiAgentRunRegistry runRegistry,
                                     AiAgentProperties properties,
                                     ExecutorService runExecutor,
                                     ExecutorService toolExecutor,
                                     SqlExecutorService sqlExecutorService,
                                     ObjectMapper objectMapper,
                                     Clock clock) {
        this(llmGatewayService, toolRegistry, runRegistry, properties, runExecutor, runExecutor, toolExecutor,
                sqlExecutorService, objectMapper, clock);
    }

    /** 测试用完整构造：模型、工具与 run 执行设施可分别注入。 */
    public AiAgentRuntimeServiceImpl(LlmGatewayService llmGatewayService,
                                     AiToolRegistry toolRegistry,
                                     AiAgentRunRegistry runRegistry,
                                     AiAgentProperties properties,
                                     ExecutorService runExecutor,
                                     ExecutorService modelExecutor,
                                     ExecutorService toolExecutor,
                                     SqlExecutorService sqlExecutorService,
                                     ObjectMapper objectMapper,
                                     Clock clock) {
        this.llmGatewayService = llmGatewayService;
        this.toolRegistry = toolRegistry;
        this.runRegistry = runRegistry;
        this.properties = properties;
        this.runExecutor = runExecutor;
        this.modelExecutor = modelExecutor;
        this.toolExecutor = toolExecutor;
        this.sqlExecutorService = sqlExecutorService;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    @Override
    public AiAgentRun start(AiAgentRunRequest request, AiAgentEventTransport transport) {
        AiAgentRun run = createRun(request, transport);
        try {
            runExecutor.submit(() -> runLoopSafely(run, request));
        } catch (RejectedExecutionException e) {
            // RUN_CREATED 已使用真实 runId 发出；提交失败也必须以同一 runId 收敛成唯一终态。
            fail(run, AiAgentErrorCode.INTERNAL_ERROR, "AI 助手执行线程池已满，请稍后重试", 0);
            runRegistry.remove(run.getRunId());
        }
        return run;
    }

    @Override
    public AiAgentRun execute(AiAgentRunRequest request, AiAgentEventTransport transport) {
        AiAgentRun run = createRun(request, transport);
        runLoopSafely(run, request);
        return run;
    }

    @Override
    public boolean cancel(String runId) {
        Set<String> activeIds = activeSqlExecutionIds.get(runId);
        List<String> sqlExecutionIds = activeIds == null ? List.of() : List.copyOf(activeIds);
        boolean accepted = runRegistry.cancel(runId);
        if (accepted) {
            sqlExecutionIds.forEach(this::cancelSqlExecution);
        }
        return accepted;
    }

    // ------------------------------------------------------------------ 创建

    private AiAgentRun createRun(AiAgentRunRequest request, AiAgentEventTransport transport) {
        if (request == null) {
            throw new BusinessException("请求体不能为空");
        }
        String prompt = request.trimmedPrompt();
        if (prompt == null || prompt.isEmpty()) {
            throw new BusinessException("请输入你的问题");
        }
        if (prompt.length() > properties.getMaxPromptChars()) {
            throw new BusinessException("输入过长，请精简到 " + properties.getMaxPromptChars() + " 字符以内");
        }

        String conversationId = request.conversationId() != null && !request.conversationId().isBlank()
                ? request.conversationId().trim()
                : "conv-" + UUID.randomUUID();
        requireBoundedInput("会话 ID", conversationId, MAX_CONVERSATION_ID_CHARS);
        AiAgentRunRequest.AiAgentRunContext context = request.contextOrEmpty();
        requireBoundedInput("数据库名", context.databaseName(), MAX_SCOPE_VALUE_CHARS);
        requireBoundedInput("schema 名", context.schemaName(), MAX_SCOPE_VALUE_CHARS);

        String runId = "run-" + UUID.randomUUID();
        AiAgentEventSink sink = new AiAgentEventSink(conversationId, runId, transport);
        AiAgentRun run = new AiAgentRun(
                runId,
                conversationId,
                context,
                prompt,
                request.provider(),
                properties.resolveMaxTurns(request.maxTurns()),
                clock.millis(),
                properties.getRunTimeoutMs(),
                sink
        );
        if (!runRegistry.tryRegister(run, properties.getMaxConcurrentRuns())) {
            throw new BusinessException("AI 助手当前并发已满，请稍后重试");
        }
        sink.emit(AiAgentEventType.RUN_CREATED, AiAgentEvent.data(
                "maxTurns", run.getMaxTurns(),
                "dataSourceId", run.getContext().dataSourceId(),
                "databaseName", run.getContext().databaseName(),
                "schemaName", run.getContext().schemaName(),
                "workbenchTabId", run.getContext().workbenchTabId(),
                "toolCount", properties.isToolsEnabled() ? toolRegistry.size() : 0
        ));
        return run;
    }

    // ------------------------------------------------------------------ 主循环

    private void runLoopSafely(AiAgentRun run, AiAgentRunRequest request) {
        ConversationKey conversationKey = ConversationKey.from(run);
        ConversationState conversation = acquireConversation(conversationKey);
        boolean locked = false;
        try {
            locked = lockConversation(run, conversation);
            if (!locked) {
                return;
            }
            String answer = runLoop(run, conversation.snapshot(properties.getMaxHistoryMessages() - 2));
            if (answer != null && run.currentStatus() == AiAgentRunStatus.COMPLETED) {
                conversation.commit(run.getPrompt(), answer, properties.getMaxHistoryMessages() - 2, clock.millis());
            }
        } catch (RuntimeException e) {
            log.error("Agent run {} 未捕获异常 type={} message={}", run.getRunId(),
                    e.getClass().getName(), AiToolSanitizer.sanitize(e.getMessage()));
            if (!checkCancelled(run, 0) && !checkTimeout(run, 0)) {
                fail(run, AiAgentErrorCode.INTERNAL_ERROR, "AI 助手内部错误", 0);
            }
        } finally {
            if (locked) {
                conversation.lock.unlock();
            }
            releaseConversation(conversationKey, conversation);
            if (!run.getSink().isTerminated()
                    && !checkCancelled(run, 0)
                    && !checkTimeout(run, 0)) {
                // 兜底：任何路径漏掉终态事件时补一个，避免前端永久 pending
                fail(run, AiAgentErrorCode.INTERNAL_ERROR, "AI 助手异常结束", 0);
            }
            runRegistry.remove(run.getRunId());
        }
    }

    private String runLoop(AiAgentRun run, List<AiChatMessage> history) {
        AiAgentEventSink sink = run.getSink();
        List<AiChatMessage> messages = new ArrayList<>();
        messages.add(AiChatMessage.system(buildSystemPrompt(run)));
        messages.addAll(history);
        messages.add(AiChatMessage.user(run.getPrompt()));

        List<AiToolDefinition> tools = properties.isToolsEnabled() ? toolRegistry.definitions() : List.of();
        AiAgentToolLoopDetector loopDetector = new AiAgentToolLoopDetector(properties.getToolLoopThreshold());
        TokenUsageAccumulator usage = new TokenUsageAccumulator();

        if (checkCancelled(run, 0) || checkTimeout(run, 0)) {
            return null;
        }
        if (!run.advanceStatus(AiAgentRunStatus.RUNNING)) {
            checkCancelled(run, 0);
            return null;
        }
        sink.emit(AiAgentEventType.RUN_STARTED, AiAgentEvent.data("maxTurns", run.getMaxTurns()));

        int toolCallTotal = 0;
        int repairsLeft = properties.getAnswerRepairCount();

        for (int turn = 1; turn <= run.getMaxTurns(); turn++) {
            if (checkCancelled(run, turn) || checkTimeout(run, turn)) {
                return null;
            }
            sink.emit(AiAgentEventType.TURN_STARTED, turn, AiAgentEvent.data("turn", turn));

            int compacted = compactIfNeeded(messages);
            if (compacted > 0) {
                sink.emit(AiAgentEventType.CONTEXT_COMPACTED, turn, AiAgentEvent.data(
                        "droppedMessages", compacted,
                        "remainingMessages", messages.size()
                ));
            }

            run.advanceStatus(AiAgentRunStatus.WAITING_MODEL);
            sink.emit(AiAgentEventType.MODEL_STARTED, turn, AiAgentEvent.data(
                    "messageCount", messages.size(),
                    "toolCount", tools.size()
            ));

            AiChatResponse response;
            ModelFuture modelFuture;
            try {
                modelFuture = submitModel(run, new AiChatRequest(
                        List.copyOf(messages), tools.isEmpty() ? null : tools,
                        tools.isEmpty() ? null : AiChatRequest.TOOL_CHOICE_AUTO,
                        run.getProvider(), null, null
                ));
            } catch (RuntimeException e) {
                if (checkCancelled(run, turn) || checkTimeout(run, turn)) {
                    return null;
                }
                fail(run, classifyProviderError(e), AiToolSanitizer.sanitize(e.getMessage()), turn);
                return null;
            }
            try {
                long remaining = run.remainingMillis(clock.millis());
                if (remaining <= 0L) {
                    modelFuture.cancel(true);
                    checkTimeout(run, turn);
                    return null;
                }
                response = modelFuture.get(remaining, TimeUnit.MILLISECONDS);
            } catch (TimeoutException e) {
                modelFuture.cancel(true);
                if (!checkCancelled(run, turn)) {
                    fail(run, AiAgentErrorCode.RUN_TIMEOUT,
                            "AI 助手执行超时（" + properties.getRunTimeoutMs() + "ms）", turn);
                }
                return null;
            } catch (CancellationException e) {
                if (!checkCancelled(run, turn) && !checkTimeout(run, turn)) {
                    fail(run, AiAgentErrorCode.INTERNAL_ERROR, "模型调用已中止", turn);
                }
                return null;
            } catch (InterruptedException e) {
                modelFuture.cancel(true);
                Thread.currentThread().interrupt();
                if (!checkCancelled(run, turn) && !checkTimeout(run, turn)) {
                    fail(run, AiAgentErrorCode.INTERNAL_ERROR, "模型调用等待被中断", turn);
                }
                return null;
            } catch (ExecutionException e) {
                Throwable cause = e.getCause() != null ? e.getCause() : e;
                if (checkCancelled(run, turn) || checkTimeout(run, turn)) {
                    return null;
                }
                fail(run, classifyProviderError(cause), AiToolSanitizer.sanitize(cause.getMessage()), turn);
                return null;
            } finally {
                run.unregisterModel(modelFuture);
            }

            String partialContent = response != null && response.hasContent()
                    ? response.message().content() : null;
            if (checkCancelled(run, turn, partialContent) || checkTimeout(run, turn)) {
                return null;
            }
            if (response == null) {
                fail(run, AiAgentErrorCode.INTERNAL_ERROR, "模型未返回响应", turn);
                return null;
            }
            usage.add(response.usage());
            List<AiToolCall> toolCalls = response.hasToolCalls() ? response.message().toolCalls() : List.of();
            sink.emit(AiAgentEventType.MODEL_COMPLETED, turn, AiAgentEvent.data(
                    "finishReason", response.finishReason(),
                    "provider", response.provider(),
                    "model", response.model(),
                    "toolCallCount", toolCalls.size(),
                    "hasContent", response.hasContent(),
                    "promptTokens", response.usage() == null ? null : response.usage().getPromptTokens(),
                    "completionTokens", response.usage() == null ? null : response.usage().getCompletionTokens()
            ));

            if (!toolCalls.isEmpty()) {
                if (toolCalls.size() > properties.getMaxToolCallsPerTurn()) {
                    toolCalls = toolCalls.subList(0, properties.getMaxToolCallsPerTurn());
                }
                messages.add(AiChatMessage.assistantToolCalls(partialContent, toolCalls));

                run.advanceStatus(AiAgentRunStatus.RUNNING_TOOLS);
                ToolPhaseOutcome outcome = runTools(run, turn, toolCalls, loopDetector, messages);
                toolCallTotal += outcome.executed();
                if (outcome.terminated()) {
                    return null;
                }
                continue;
            }

            if (!response.hasContent()) {
                if (repairsLeft > 0) {
                    repairsLeft--;
                    messages.add(AiChatMessage.user("上一条回复为空。请基于已获得的工具结果直接给出中文结论。"));
                    continue;
                }
                fail(run, AiAgentErrorCode.INTERNAL_ERROR, "模型未返回有效内容", turn);
                return null;
            }

            String answer = response.message().content();
            if (checkCancelled(run, turn, answer) || checkTimeout(run, turn)) {
                return null;
            }
            if (!run.advanceStatus(AiAgentRunStatus.COMPLETED)) {
                checkCancelled(run, turn, answer);
                return null;
            }
            sink.emit(AiAgentEventType.MESSAGE_COMPLETED, turn, AiAgentEvent.data(
                    "role", AiChatMessage.ROLE_ASSISTANT,
                    "content", answer
            ));
            sink.emit(AiAgentEventType.RUN_COMPLETED, turn, AiAgentEvent.data(
                    "status", AiAgentRunStatus.COMPLETED.name(),
                    "turns", turn,
                    "toolCalls", toolCallTotal,
                    "promptTokens", usage.promptTokens,
                    "completionTokens", usage.completionTokens,
                    "totalTokens", usage.totalTokens,
                    "durationMs", clock.millis() - run.getStartedAtMillis()
            ));
            return answer;
        }

        fail(run, AiAgentErrorCode.MAX_TURNS_EXCEEDED,
                "已达到最大轮次 " + run.getMaxTurns() + "，仍未得到最终答案", run.getMaxTurns());
        return null;
    }

    // ------------------------------------------------------------------ 模型调用

    private ModelFuture submitModel(AiAgentRun run, AiChatRequest request) {
        ModelFuture future = new ModelFuture(() -> llmGatewayService.chat(request));
        Thread submittingThread = Thread.currentThread();
        run.registerModel(future);
        try {
            modelExecutor.execute(() -> {
                // CallerRunsPolicy 不得把同步 Gateway 调用退化到持有会话锁的 run 线程。
                if (Thread.currentThread() == submittingThread) {
                    future.completeExceptionally(new RejectedExecutionException(
                            "模型执行线程池已满，请稍后重试"));
                } else {
                    future.run();
                }
            });
            return future;
        } catch (RuntimeException e) {
            run.unregisterModel(future);
            future.cancel(false);
            throw e;
        }
    }

    private static final class ModelFuture extends FutureTask<AiChatResponse> {
        private volatile Thread runner;

        private ModelFuture(Callable<AiChatResponse> callable) {
            super(callable);
        }

        @Override
        public void run() {
            runner = Thread.currentThread();
            try {
                super.run();
            } finally {
                runner = null;
            }
        }

        @Override
        public boolean cancel(boolean mayInterruptIfRunning) {
            // 测试 Gateway 可能在 provider 回调内部请求取消并立即返回部分内容；
            // 不能由执行线程取消自己，否则 FutureTask 会丢掉刚返回的部分响应。
            if (runner == Thread.currentThread()) {
                return false;
            }
            return super.cancel(mayInterruptIfRunning);
        }

        private void completeExceptionally(Throwable error) {
            setException(error);
        }
    }

    // ------------------------------------------------------------------ 工具阶段

    private record ToolPhaseOutcome(boolean terminated, int executed) {
    }

    private ToolPhaseOutcome runTools(AiAgentRun run,
                                      int turn,
                                      List<AiToolCall> toolCalls,
                                      AiAgentToolLoopDetector loopDetector,
                                      List<AiChatMessage> messages) {
        List<PreparedCall> prepared = new ArrayList<>(toolCalls.size());
        for (AiToolCall call : toolCalls) {
            JsonNode arguments = parseArguments(call.arguments());
            String name = call.name();

            if (name == null || !toolRegistry.contains(name)) {
                messages.add(toolMessage(call, AiToolResult.error(
                        AiToolErrorCode.TOOL_NOT_FOUND, "工具不存在: " + name)));
                emitToolFailed(run, turn, call, arguments, AiAgentErrorCode.TOOL_NOT_FOUND,
                        "工具不存在: " + name, 0L);
                continue;
            }
            if (loopDetector.record(name, arguments)) {
                fail(run, AiAgentErrorCode.TOOL_LOOP_DETECTED,
                        "工具 " + name + " 以相同参数重复调用达到 " + properties.getToolLoopThreshold() + " 次，已终止", turn);
                return new ToolPhaseOutcome(true, 0);
            }
            String executionId = ExecuteSelectAiTool.NAME.equals(name)
                    ? "agent-sql-" + UUID.randomUUID()
                    : null;
            prepared.add(new PreparedCall(prepared.size(), call, name, arguments, executionId));
        }
        if (prepared.isEmpty()) {
            return new ToolPhaseOutcome(false, 0);
        }
        if (checkCancelled(run, turn)) {
            return new ToolPhaseOutcome(true, 0);
        }

        // 结果按 prepared 下标存放：模型可能给出重复甚至为 null 的 toolCallId，用 id 做 key 会互相覆盖
        AiToolResult[] results = new AiToolResult[prepared.size()];
        List<PreparedCall> parallel = new ArrayList<>();
        List<PreparedCall> serial = new ArrayList<>();
        for (PreparedCall call : prepared) {
            boolean parallelSafe = toolRegistry.definition(call.toolName())
                    .map(AiToolDefinition::parallelSafe)
                    .orElse(false);
            (parallelSafe ? parallel : serial).add(call);
        }

        int executed = 0;
        // 并行批：按 maxParallelTools 分片，片内并发、片间串行，绝不为单次调用新建线程池
        for (int i = 0; i < parallel.size() && !run.isCancelled(); i += properties.getMaxParallelTools()) {
            List<PreparedCall> slice = parallel.subList(i, Math.min(parallel.size(), i + properties.getMaxParallelTools()));
            Map<PreparedCall, SubmittedTool> futures = new LinkedHashMap<>();
            for (PreparedCall call : slice) {
                if (run.isCancelled()) {
                    break;
                }
                emitToolStarted(run, turn, call);
                SubmittedTool submitted = submitTool(run, call);
                run.registerTool(submitted.future());
                futures.put(call, submitted);
            }
            for (Map.Entry<PreparedCall, SubmittedTool> entry : futures.entrySet()) {
                executed++;
                PreparedCall call = entry.getKey();
                results[call.index()] = awaitTool(run, turn, call, entry.getValue());
            }
        }

        for (PreparedCall call : serial) {
            if (run.isCancelled()) {
                break;
            }
            emitToolStarted(run, turn, call);
            SubmittedTool submitted = submitTool(run, call);
            run.registerTool(submitted.future());
            executed++;
            results[call.index()] = awaitTool(run, turn, call, submitted);
        }

        // 按模型给出的调用顺序回填 tool 消息，缺失的补一条取消说明，保持 tool_call_id 一一对应
        for (PreparedCall call : prepared) {
            AiToolResult result = results[call.index()];
            if (result == null) {
                result = AiToolResult.error(AiToolErrorCode.RUN_CANCELLED, "run 已取消，该工具未执行");
            }
            messages.add(toolMessage(call.call(), result));
        }

        if (run.isCancelled()) {
            cancelRun(run, turn, null);
            return new ToolPhaseOutcome(true, executed);
        }
        if (checkTimeout(run, turn)) {
            return new ToolPhaseOutcome(true, executed);
        }
        return new ToolPhaseOutcome(false, executed);
    }

    private SubmittedTool submitTool(AiAgentRun run, PreparedCall call) {
        long submittedAt = clock.millis();
        long deadline = Math.min(run.getDeadlineMillis(), submittedAt + properties.getToolTimeoutMs());
        ToolFuture future = new ToolFuture(() -> {
            if (run.isCancelled()) {
                return AiToolResult.error(AiToolErrorCode.RUN_CANCELLED, "run 已取消，未启动工具");
            }
            if (clock.millis() >= deadline) {
                return AiToolResult.error(TOOL_TIMEOUT_ERROR, "工具排队已耗尽执行预算");
            }
            return invokeTool(run, call, deadline);
        });
        Thread submittingThread = Thread.currentThread();
        trackSqlExecution(run.getRunId(), call.executionId());
        try {
            toolExecutor.execute(() -> {
                // CallerRunsPolicy 会在 run 线程调用 wrapper；这里只快速失败，绝不在主循环同步跑工具。
                if (Thread.currentThread() == submittingThread) {
                    future.complete(AiToolResult.error(AiToolErrorCode.TOOL_EXECUTION_FAILED,
                            "工具执行线程池已满，请稍后重试"));
                } else {
                    future.run();
                }
            });
            return new SubmittedTool(future, submittedAt, deadline);
        } catch (RuntimeException e) {
            untrackSqlExecution(run.getRunId(), call.executionId());
            throw e;
        }
    }

    private AiToolResult invokeTool(AiAgentRun run, PreparedCall call, long deadline) throws Exception {
        // 所有工具都接收同一份提交时预算；只有 execute_select 额外携带可取消的 executionId。
        return AiToolExecutionContext.withSqlExecution(
                call.executionId(), resolveToolTimeoutSecs(deadline),
                () -> toolRegistry.invoke(call.toolName(), toolContext(run), call.arguments()));
    }

    private int resolveToolTimeoutSecs(long deadline) {
        long budgetMs = Math.max(1L, deadline - clock.millis());
        return (int) Math.max(1L, Math.min(Integer.MAX_VALUE, (budgetMs + 999L) / 1000L));
    }

    private AiToolResult awaitTool(AiAgentRun run, int turn, PreparedCall call, SubmittedTool submitted) {
        Future<AiToolResult> future = submitted.future();
        long budget = submitted.deadlineMillis() - clock.millis();
        try {
            if (budget <= 0L) {
                return timeoutTool(run, turn, call, submitted, 0L);
            }
            AiToolResult result = future.get(budget, TimeUnit.MILLISECONDS);
            long duration = clock.millis() - submitted.submittedAtMillis();
            if (result == null) {
                result = AiToolResult.error(AiToolErrorCode.TOOL_EXECUTION_FAILED, "工具未返回结果");
            }
            if (result.ok()) {
                emitToolCompleted(run, turn, call, result, duration);
            } else {
                emitToolFailed(run, turn, call, call.arguments(),
                        mapToolErrorCode(result.errorCode()), result.errorMessage(), duration);
            }
            return result;
        } catch (TimeoutException e) {
            return timeoutTool(run, turn, call, submitted, budget);
        } catch (CancellationException e) {
            cancelSqlExecution(call.executionId());
            return AiToolResult.error(AiToolErrorCode.RUN_CANCELLED, "run 已取消，工具执行中断");
        } catch (InterruptedException e) {
            cancelSqlExecution(call.executionId());
            Thread.currentThread().interrupt();
            return AiToolResult.error(AiToolErrorCode.RUN_CANCELLED, "run 已取消，工具执行中断");
        } catch (ExecutionException e) {
            long duration = clock.millis() - submitted.submittedAtMillis();
            String message = AiToolSanitizer.sanitize(
                    e.getCause() != null ? e.getCause().getMessage() : e.getMessage());
            emitToolFailed(run, turn, call, call.arguments(),
                    AiAgentErrorCode.TOOL_EXECUTION_FAILED, message, duration);
            return AiToolResult.error(AiToolErrorCode.TOOL_EXECUTION_FAILED, message);
        } finally {
            run.unregisterTool(future);
            untrackSqlExecution(run.getRunId(), call.executionId());
        }
    }

    private AiToolResult timeoutTool(AiAgentRun run, int turn, PreparedCall call,
                                     SubmittedTool submitted, long remainingBudget) {
        cancelSqlExecution(call.executionId());
        submitted.future().cancel(true);
        long duration = clock.millis() - submitted.submittedAtMillis();
        AiToolResult result = AiToolResult.error(TOOL_TIMEOUT_ERROR,
                "工具执行超时（预算 " + properties.getToolTimeoutMs() + "ms）");
        emitToolFailed(run, turn, call, call.arguments(), AiAgentErrorCode.TOOL_TIMEOUT,
                result.errorMessage(), duration);
        return result;
    }

    private void trackSqlExecution(String runId, String executionId) {
        if (executionId != null) {
            activeSqlExecutionIds.computeIfAbsent(runId, ignored -> ConcurrentHashMap.newKeySet()).add(executionId);
        }
    }

    private void untrackSqlExecution(String runId, String executionId) {
        if (executionId == null) {
            return;
        }
        Set<String> executionIds = activeSqlExecutionIds.get(runId);
        if (executionIds != null) {
            executionIds.remove(executionId);
            if (executionIds.isEmpty()) {
                activeSqlExecutionIds.remove(runId, executionIds);
            }
        }
    }

    private void cancelSqlExecution(String executionId) {
        if (executionId == null || sqlExecutorService == null) {
            return;
        }
        try {
            sqlExecutorService.cancelExecution(executionId);
        } catch (RuntimeException e) {
            log.warn("Agent SQL 取消失败 executionId={} type={} message={}", executionId,
                    e.getClass().getName(), AiToolSanitizer.sanitize(e.getMessage()));
        }
    }

    private record PreparedCall(int index, AiToolCall call, String toolName, JsonNode arguments,
                                String executionId) {
    }

    private record SubmittedTool(Future<AiToolResult> future, long submittedAtMillis, long deadlineMillis) {
    }

    private static final class ToolFuture extends FutureTask<AiToolResult> {
        private ToolFuture(Callable<AiToolResult> callable) {
            super(callable);
        }

        private void complete(AiToolResult result) {
            set(result);
        }
    }

    // ------------------------------------------------------------------ 终态与事件

    private boolean checkCancelled(AiAgentRun run, int turn) {
        return checkCancelled(run, turn, null);
    }

    private boolean checkCancelled(AiAgentRun run, int turn, String partialContent) {
        if (!run.isCancelled()) {
            return false;
        }
        cancelRun(run, turn, partialContent);
        return true;
    }

    private void cancelRun(AiAgentRun run, int turn, String partialContent) {
        if (!run.advanceStatus(AiAgentRunStatus.CANCELLED)) {
            return;
        }
        if (partialContent != null && !partialContent.isBlank()) {
            run.getSink().emit(AiAgentEventType.MESSAGE_COMPLETED, turn, AiAgentEvent.data(
                    "role", AiChatMessage.ROLE_ASSISTANT,
                    "content", partialContent,
                    "partial", true
            ));
        }
        run.getSink().emit(AiAgentEventType.RUN_CANCELLED, turn, AiAgentEvent.data(
                "status", AiAgentRunStatus.CANCELLED.name(),
                "errorCode", AiAgentErrorCode.RUN_CANCELLED.code(),
                "turns", turn,
                "durationMs", clock.millis() - run.getStartedAtMillis()
        ));
    }

    private boolean checkTimeout(AiAgentRun run, int turn) {
        if (!run.isExpired(clock.millis())) {
            return false;
        }
        fail(run, AiAgentErrorCode.RUN_TIMEOUT,
                "AI 助手执行超时（" + properties.getRunTimeoutMs() + "ms）", turn);
        return true;
    }

    private void fail(AiAgentRun run, AiAgentErrorCode code, String message, int turn) {
        if (run.isCancelled()) {
            cancelRun(run, turn, null);
            return;
        }
        if (!run.advanceStatus(AiAgentRunStatus.FAILED)) {
            if (run.isCancelled()) {
                cancelRun(run, turn, null);
            }
            return;
        }
        String safeMessage = message == null || message.isBlank()
                ? "AI 助手执行失败" : AiToolSanitizer.sanitizeText(message, 500);
        run.getSink().emit(AiAgentEventType.RUN_FAILED, turn, AiAgentEvent.data(
                "status", AiAgentRunStatus.FAILED.name(),
                "errorCode", code.code(),
                "errorMessage", safeMessage,
                "turns", turn,
                "durationMs", clock.millis() - run.getStartedAtMillis()
        ));
    }

    private void emitToolStarted(AiAgentRun run, int turn, PreparedCall call) {
        run.getSink().emit(AiAgentEventType.TOOL_STARTED, turn, AiAgentEvent.data(
                "toolCallId", call.call().id(),
                "toolName", call.toolName(),
                "argumentsSummary", summarizeArguments(call.arguments())
        ));
    }

    private void emitToolCompleted(AiAgentRun run, int turn, PreparedCall call, AiToolResult result, long durationMs) {
        run.getSink().emit(AiAgentEventType.TOOL_COMPLETED, turn, AiAgentEvent.data(
                "toolCallId", call.call().id(),
                "toolName", call.toolName(),
                "argumentsSummary", summarizeArguments(call.arguments()),
                "durationMs", durationMs,
                "resultSummary", AiToolSanitizer.sanitizeText(result.summary(), 500),
                "truncated", result.truncated()
        ));
        AiAgentArtifactAssembler.assemble(call.toolName(), result).ifPresent(artifact ->
                run.getSink().emit(AiAgentEventType.ARTIFACT_COMPLETED, turn, AiAgentEvent.data(
                        "toolCallId", call.call().id(),
                        "toolName", call.toolName(),
                        "artifactType", artifact.type(),
                        "artifact", artifact,
                        "truncated", artifact.truncated()
                )));
    }

    private void emitToolFailed(AiAgentRun run, int turn, AiToolCall call, JsonNode arguments,
                                AiAgentErrorCode code, String message, long durationMs) {
        run.getSink().emit(AiAgentEventType.TOOL_FAILED, turn, AiAgentEvent.data(
                "toolCallId", call.id(),
                "toolName", call.name(),
                "argumentsSummary", summarizeArguments(arguments),
                "durationMs", durationMs,
                "errorCode", code.code(),
                "errorMessage", message == null || message.isBlank()
                        ? "工具执行失败" : AiToolSanitizer.sanitizeText(message, 500),
                "truncated", false
        ));
    }

    private void emitToolFailed(AiAgentRun run, int turn, PreparedCall call, JsonNode arguments,
                                AiAgentErrorCode code, String message, long durationMs) {
        emitToolFailed(run, turn, call.call(), arguments, code, message, durationMs);
    }

    // ------------------------------------------------------------------ 辅助

    private AiToolContext toolContext(AiAgentRun run) {
        AiAgentRunRequest.AiAgentRunContext ctx = run.getContext();
        return new AiToolContext(
                run.getRunId(),
                run.getConversationId(),
                ctx.dataSourceId(),
                ctx.databaseName(),
                ctx.schemaName(),
                ctx.workbenchTabId(),
                run::isCancelled,
                run.getDeadlineMillis()
        );
    }

    private String buildSystemPrompt(AiAgentRun run) {
        AiAgentRunRequest.AiAgentRunContext ctx = run.getContext();
        StringBuilder sb = new StringBuilder(properties.getSystemPrompt());
        sb.append("\n当前上下文：");
        sb.append(ctx.dataSourceId() == null ? "未选择数据源" : "数据源已选择");
        appendContext(sb, "数据库", ctx.databaseName(), MAX_CONTEXT_VALUE_CHARS);
        appendContext(sb, "schema", ctx.schemaName(), MAX_CONTEXT_VALUE_CHARS);
        appendContext(sb, "当前 SQL", ctx.currentSql(), MAX_CONTEXT_SQL_CHARS);
        appendContext(sb, "结果摘要", ctx.resultSummary(), MAX_CONTEXT_VALUE_CHARS);
        appendContext(sb, "错误摘要", ctx.errorSummary(), MAX_CONTEXT_VALUE_CHARS);
        appendContext(sb, "选中对象", ctx.selectedObject(), MAX_CONTEXT_VALUE_CHARS);
        return sb.toString();
    }

    private void appendContext(StringBuilder target, String label, Object value, int maxChars) {
        if (value == null) {
            return;
        }
        String raw;
        try {
            raw = value instanceof String text
                    ? text
                    : objectMapper.writeValueAsString(
                            sanitizeArgumentNode(objectMapper.valueToTree(value), null));
        } catch (Exception e) {
            raw = String.valueOf(value);
        }
        String sanitized = AiToolSanitizer.sanitizeText(raw, maxChars);
        if (sanitized != null && !sanitized.isBlank()) {
            target.append("\n- ").append(label).append(": ").append(sanitized);
        }
    }

    private JsonNode parseArguments(String raw) {
        if (raw == null || raw.isBlank()) {
            return objectMapper.createObjectNode();
        }
        try {
            JsonNode node = objectMapper.readTree(raw);
            return node == null || !node.isObject() ? objectMapper.createObjectNode() : node;
        } catch (Exception e) {
            // 模型给的不是合法 JSON：交给工具层按缺参报 TOOL_ARGUMENT_INVALID
            return objectMapper.createObjectNode();
        }
    }

    /**
     * 参数摘要：只保留 key 与短值，长文本（例如 SQL）截断。日志与 SSE 都用这份摘要。
     */
    String summarizeArguments(JsonNode arguments) {
        if (arguments == null || !arguments.isObject() || arguments.isEmpty()) {
            return "{}";
        }
        StringBuilder sb = new StringBuilder("{");
        boolean first = true;
        var fields = arguments.fields();
        while (fields.hasNext()) {
            var entry = fields.next();
            if (!first) {
                sb.append(", ");
            }
            first = false;
            JsonNode safe = sanitizeArgumentNode(entry.getValue(), entry.getKey());
            String value = safe.isTextual() ? safe.asText() : safe.toString();
            value = AiToolSanitizer.sanitizeText(value, 120);
            sb.append(entry.getKey()).append('=').append(value);
            if (sb.length() > 400) {
                sb.append(", ...");
                break;
            }
        }
        return sb.append('}').toString();
    }

    private JsonNode sanitizeArgumentNode(JsonNode value, String fieldName) {
        if (AiToolSanitizer.isSensitiveName(fieldName)) {
            return objectMapper.getNodeFactory().textNode("***");
        }
        if (value == null || value.isNull()) {
            return objectMapper.getNodeFactory().nullNode();
        }
        if (value.isObject()) {
            ObjectNode copy = objectMapper.createObjectNode();
            value.fields().forEachRemaining(entry ->
                    copy.set(entry.getKey(), sanitizeArgumentNode(entry.getValue(), entry.getKey())));
            return copy;
        }
        if (value.isArray()) {
            var copy = objectMapper.createArrayNode();
            value.forEach(item -> copy.add(sanitizeArgumentNode(item, fieldName)));
            return copy;
        }
        if (value.isTextual()) {
            return objectMapper.getNodeFactory().textNode(AiToolSanitizer.sanitizeText(value.asText(), 120));
        }
        return value.deepCopy();
    }

    private AiChatMessage toolMessage(AiToolCall call, AiToolResult result) {
        return AiChatMessage.tool(call.id(), call.name(),
                toolRegistry.renderForModel(result, properties.getMaxToolResultChars()));
    }

    /**
     * 历史压缩：固定保留 system，其余保留最近消息；若切到 tool 消息则丢到下一组协议边界。
     *
     * @return 被丢弃的消息数，0 表示未压缩
     */
    private int compactIfNeeded(List<AiChatMessage> messages) {
        int limit = properties.getMaxHistoryMessages();
        if (messages.size() <= limit) {
            return 0;
        }
        List<AiChatMessage> head = new ArrayList<>(messages.subList(0, Math.min(1, messages.size())));
        int keepTail = Math.max(2, limit - head.size());
        List<AiChatMessage> tail = new ArrayList<>(
                messages.subList(Math.max(head.size(), messages.size() - keepTail), messages.size()));
        while (!tail.isEmpty() && AiChatMessage.ROLE_TOOL.equals(tail.get(0).role())) {
            tail.remove(0);
        }
        int dropped = messages.size() - head.size() - tail.size();
        if (dropped <= 0) {
            return 0;
        }
        messages.clear();
        messages.addAll(head);
        messages.addAll(tail);
        return dropped;
    }

    private AiAgentErrorCode mapToolErrorCode(String toolErrorCode) {
        if (toolErrorCode == null) {
            return AiAgentErrorCode.TOOL_EXECUTION_FAILED;
        }
        return switch (toolErrorCode) {
            case "TOOL_NOT_FOUND" -> AiAgentErrorCode.TOOL_NOT_FOUND;
            case "TOOL_ARGUMENT_INVALID", "INVALID_REQUEST" -> AiAgentErrorCode.TOOL_ARGUMENT_INVALID;
            case "RUN_CANCELLED" -> AiAgentErrorCode.RUN_CANCELLED;
            case TOOL_TIMEOUT_ERROR -> AiAgentErrorCode.TOOL_TIMEOUT;
            default -> AiAgentErrorCode.TOOL_EXECUTION_FAILED;
        };
    }

    /**
     * 提供商错误分类（§7.5）。Gateway 把底层异常包成 BusinessException，
     * 因此这里同时看消息文本和 cause 链。
     */
    AiAgentErrorCode classifyProviderError(Throwable error) {
        String text = collectMessages(error).toLowerCase();
        if (text.contains("401") || text.contains("403") || text.contains("unauthorized")
                || text.contains("api key") || text.contains("apikey") || text.contains("invalid_api_key")) {
            return AiAgentErrorCode.PROVIDER_AUTH;
        }
        if (text.contains("429") || text.contains("rate limit") || text.contains("too many requests")
                || text.contains("quota")) {
            return AiAgentErrorCode.PROVIDER_RATE_LIMIT;
        }
        if (text.contains("timeout") || text.contains("timed out") || text.contains("connect")
                || text.contains("unreachable")) {
            return AiAgentErrorCode.PROVIDER_TIMEOUT;
        }
        if (text.contains("context length") || text.contains("context_length")
                || text.contains("maximum context") || text.contains("too many tokens")) {
            return AiAgentErrorCode.CONTEXT_LENGTH;
        }
        if (error instanceof BusinessException) {
            return AiAgentErrorCode.INTERNAL_ERROR;
        }
        return AiAgentErrorCode.INTERNAL_ERROR;
    }

    private static String collectMessages(Throwable error) {
        StringBuilder sb = new StringBuilder();
        Throwable current = error;
        int depth = 0;
        while (current != null && depth++ < 5) {
            sb.append(current.getClass().getSimpleName()).append(' ');
            if (current.getMessage() != null) {
                sb.append(current.getMessage()).append(' ');
            }
            current = current.getCause() == current ? null : current.getCause();
        }
        return sb.toString();
    }

    private static void requireBoundedInput(String label, String value, int maxChars) {
        if (value != null && value.length() > maxChars) {
            throw new BusinessException(label + "过长，请精简到 " + maxChars + " 字符以内");
        }
    }

    private ConversationState acquireConversation(ConversationKey key) {
        long now = clock.millis();
        evictConversationStates(now);
        ConversationState state = conversationStates.compute(key, (ignored, existing) -> {
            ConversationState selected = existing == null ? new ConversationState(now) : existing;
            selected.retain(now);
            return selected;
        });
        evictConversationStates(now);
        return state;
    }

    private boolean lockConversation(AiAgentRun run, ConversationState conversation) {
        while (true) {
            if (checkCancelled(run, 0) || checkTimeout(run, 0)) {
                return false;
            }
            long waitMillis = Math.min(50L, Math.max(1L, run.remainingMillis(clock.millis())));
            try {
                if (conversation.lock.tryLock(waitMillis, TimeUnit.MILLISECONDS)) {
                    return true;
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                if (!checkCancelled(run, 0) && !checkTimeout(run, 0)) {
                    fail(run, AiAgentErrorCode.INTERNAL_ERROR, "等待会话执行权时被中断", 0);
                }
                return false;
            }
        }
    }

    private void releaseConversation(ConversationKey key, ConversationState state) {
        long now = clock.millis();
        state.release(now);
        evictConversationStates(now);
    }

    private void evictConversationStates(long now) {
        conversationStates.forEach((key, state) -> {
            if (state.isIdle() && now - state.lastAccessMillis() >= CONVERSATION_STATE_TTL_MS) {
                conversationStates.remove(key, state);
            }
        });
        while (conversationStates.size() > MAX_CONVERSATION_STATES) {
            Map.Entry<ConversationKey, ConversationState> oldest = null;
            for (Map.Entry<ConversationKey, ConversationState> entry : conversationStates.entrySet()) {
                if (!entry.getValue().isIdle()) {
                    continue;
                }
                if (oldest == null
                        || entry.getValue().lastAccessMillis() < oldest.getValue().lastAccessMillis()) {
                    oldest = entry;
                }
            }
            if (oldest == null || !conversationStates.remove(oldest.getKey(), oldest.getValue())) {
                return;
            }
        }
    }

    private static String boundedHistoryContent(String value) {
        if (value == null || value.length() <= MAX_HISTORY_CONTENT_CHARS) {
            return value;
        }
        return value.substring(0, MAX_HISTORY_CONTENT_CHARS) + "...[已裁剪]";
    }

    private record ConversationKey(String conversationId, Long dataSourceId, String databaseName,
                                   String schemaName) {
        private static ConversationKey from(AiAgentRun run) {
            AiAgentRunRequest.AiAgentRunContext context = run.getContext();
            return new ConversationKey(run.getConversationId(), context.dataSourceId(),
                    normalized(context.databaseName()), normalized(context.schemaName()));
        }

        private static String normalized(String value) {
            return value == null || value.isBlank() ? null : value.trim();
        }
    }

    private record HistoryPair(String user, String assistant) {
    }

    private static final class ConversationState {
        private final ReentrantLock lock = new ReentrantLock(true);
        private final Deque<HistoryPair> history = new ArrayDeque<>();
        private final AtomicInteger references = new AtomicInteger();
        private volatile long lastAccessMillis;

        private ConversationState(long now) {
            lastAccessMillis = now;
        }

        private void retain(long now) {
            references.incrementAndGet();
            lastAccessMillis = now;
        }

        private void release(long now) {
            lastAccessMillis = now;
            references.decrementAndGet();
        }

        private boolean isIdle() {
            return references.get() == 0;
        }

        private long lastAccessMillis() {
            return lastAccessMillis;
        }

        private List<AiChatMessage> snapshot(int maxMessages) {
            int maxPairs = Math.max(1, maxMessages / 2);
            int skip = Math.max(0, history.size() - maxPairs);
            List<AiChatMessage> messages = new ArrayList<>(Math.min(history.size(), maxPairs) * 2);
            int index = 0;
            for (HistoryPair pair : history) {
                if (index++ < skip) {
                    continue;
                }
                messages.add(AiChatMessage.user(pair.user()));
                messages.add(AiChatMessage.assistant(pair.assistant()));
            }
            return messages;
        }

        private void commit(String user, String assistant, int maxMessages, long now) {
            int maxPairs = Math.max(1, maxMessages / 2);
            history.addLast(new HistoryPair(
                    boundedHistoryContent(user), boundedHistoryContent(assistant)));
            while (history.size() > maxPairs) {
                history.removeFirst();
            }
            lastAccessMillis = now;
        }
    }

    private static final class TokenUsageAccumulator {
        private int promptTokens;
        private int completionTokens;
        private int totalTokens;

        void add(TokenUsageVO usage) {
            if (usage == null) {
                return;
            }
            if (usage.getPromptTokens() != null) {
                promptTokens += usage.getPromptTokens();
            }
            if (usage.getCompletionTokens() != null) {
                completionTokens += usage.getCompletionTokens();
            }
            if (usage.getTotalTokens() != null) {
                totalTokens += usage.getTotalTokens();
            }
        }
    }
}
