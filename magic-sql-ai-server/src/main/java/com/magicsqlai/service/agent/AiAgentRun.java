package com.magicsqlai.service.agent;

import com.magicsqlai.dto.agent.AiAgentRunRequest;
import com.magicsqlai.dto.agent.AiAgentRunStatus;
import lombok.Getter;

import java.util.Collections;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 单个 run 的运行时状态。
 *
 * <p>连接上下文在构造时快照，之后不可变：工作台切换数据源不会让在跑的 run 漂移。
 * 取消标记是 {@link AtomicBoolean}，Runtime 在每个模型调用与工具启动前检查。
 */
@Getter
public class AiAgentRun {

    private final String runId;
    private final String conversationId;
    private final AiAgentRunRequest.AiAgentRunContext context;
    private final String prompt;
    private final String provider;
    private final int maxTurns;
    private final long startedAtMillis;
    private final long deadlineMillis;
    private final AiAgentEventSink sink;

    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);
    private final AtomicReference<AiAgentRunStatus> status = new AtomicReference<>(AiAgentRunStatus.CREATED);
    /** 当前阻塞中的模型 Future；取消时让 run 线程立即从 Future.get 返回。 */
    private final AtomicReference<Future<?>> inFlightModel = new AtomicReference<>();
    /** 已提交但未完成的工具 Future，取消时尽力打断。 */
    private final Set<Future<?>> inFlightTools = Collections.newSetFromMap(new ConcurrentHashMap<>());

    public AiAgentRun(String runId,
                      String conversationId,
                      AiAgentRunRequest.AiAgentRunContext context,
                      String prompt,
                      String provider,
                      int maxTurns,
                      long startedAtMillis,
                      long runTimeoutMs,
                      AiAgentEventSink sink) {
        this.runId = runId;
        this.conversationId = conversationId;
        this.context = context == null ? AiAgentRunRequest.AiAgentRunContext.empty() : context.snapshot();
        this.prompt = prompt;
        this.provider = provider;
        this.maxTurns = maxTurns;
        this.startedAtMillis = startedAtMillis;
        this.deadlineMillis = startedAtMillis + runTimeoutMs;
        this.sink = sink;
    }

    public AiAgentRunStatus currentStatus() {
        return status.get();
    }

    public boolean isCancelled() {
        AiAgentRunStatus current = status.get();
        return cancelRequested.get()
                || current == AiAgentRunStatus.CANCELLING
                || current == AiAgentRunStatus.CANCELLED;
    }

    /**
     * 推进状态。终态通过同一个 CAS 唯一落定；一旦进入 CANCELLING，只允许推进到 CANCELLED。
     *
     * @return true 表示状态已更新或已经是目标状态
     */
    public boolean advanceStatus(AiAgentRunStatus next) {
        while (true) {
            AiAgentRunStatus current = status.get();
            if (current.isTerminal()) {
                return current == next;
            }
            if (current == next) {
                return true;
            }
            if (current == AiAgentRunStatus.CANCELLING && next != AiAgentRunStatus.CANCELLED) {
                return false;
            }
            if (status.compareAndSet(current, next)) {
                return true;
            }
        }
    }

    /**
     * 请求取消。CANCELLING 与正常终态竞争同一个 status CAS，避免已完成后再留下取消标记。
     *
     * @return true 表示 run 处于可取消状态（含重复取消），false 表示已进入终态
     */
    public boolean requestCancel() {
        while (true) {
            AiAgentRunStatus current = status.get();
            if (current.isTerminal()) {
                return false;
            }
            if (current == AiAgentRunStatus.CANCELLING
                    || status.compareAndSet(current, AiAgentRunStatus.CANCELLING)) {
                cancelRequested.set(true);
                break;
            }
        }
        Future<?> model = inFlightModel.get();
        if (model != null) {
            model.cancel(true);
        }
        for (Future<?> future : inFlightTools) {
            future.cancel(true);
        }
        return true;
    }

    public void registerModel(Future<?> future) {
        inFlightModel.set(future);
        // 注册后再检查一次：避免与 requestCancel 竞态时新提交的模型调用逃过取消。
        if (isCancelled()) {
            future.cancel(true);
        }
    }

    public void unregisterModel(Future<?> future) {
        inFlightModel.compareAndSet(future, null);
    }

    public void registerTool(Future<?> future) {
        inFlightTools.add(future);
        // 注册后再检查一次：避免与 requestCancel 竞态时新提交的任务逃过取消
        if (isCancelled()) {
            future.cancel(true);
        }
    }

    public void unregisterTool(Future<?> future) {
        inFlightTools.remove(future);
    }

    public boolean isExpired(long nowMillis) {
        return nowMillis >= deadlineMillis;
    }

    public long remainingMillis(long nowMillis) {
        return Math.max(0L, deadlineMillis - nowMillis);
    }
}
