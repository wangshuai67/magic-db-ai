package com.magicsqlai.dto.agent;

import java.util.List;
import java.util.Set;

/**
 * P0 事件名常量（开发指导 §9.4）。前后端共用同一份取值，前端遇到未知事件必须忽略而不是报错。
 */
public final class AiAgentEventType {

    public static final String RUN_CREATED = "run.created";
    public static final String RUN_STARTED = "run.started";
    public static final String TURN_STARTED = "turn.started";
    public static final String MODEL_STARTED = "model.started";
    public static final String MODEL_COMPLETED = "model.completed";
    public static final String TOOL_STARTED = "tool.started";
    public static final String TOOL_COMPLETED = "tool.completed";
    public static final String ARTIFACT_COMPLETED = "artifact.completed";
    public static final String TOOL_FAILED = "tool.failed";
    public static final String CONTEXT_COMPACTED = "context.compacted";
    public static final String MESSAGE_COMPLETED = "message.completed";
    public static final String RUN_COMPLETED = "run.completed";
    public static final String RUN_FAILED = "run.failed";
    public static final String RUN_CANCELLED = "run.cancelled";

    /** 终态事件：一次 run 只能出现其中一个，且只能出现一次 */
    public static final Set<String> TERMINAL_EVENTS = Set.of(RUN_COMPLETED, RUN_FAILED, RUN_CANCELLED);

    /** P0 全部事件名，按典型出现顺序排列，供 /capabilities 告知前端 */
    public static final List<String> ALL_EVENTS = List.of(
            RUN_CREATED, RUN_STARTED, TURN_STARTED,
            MODEL_STARTED, MODEL_COMPLETED,
            TOOL_STARTED, TOOL_COMPLETED, ARTIFACT_COMPLETED, TOOL_FAILED,
            CONTEXT_COMPACTED, MESSAGE_COMPLETED,
            RUN_COMPLETED, RUN_FAILED, RUN_CANCELLED);

    private AiAgentEventType() {
    }

    public static boolean isTerminal(String event) {
        return TERMINAL_EVENTS.contains(event);
    }
}
