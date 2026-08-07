package com.magicsqlai.dto.agent;

/**
 * run 状态机（开发指导 §7.0）。
 *
 * <pre>
 * CREATED → RUNNING → WAITING_MODEL ↔ RUNNING_TOOLS → COMPLETED
 *                  ↘ CANCELLING → CANCELLED
 *                  ↘ FAILED
 * </pre>
 *
 * 终态（COMPLETED / FAILED / CANCELLED）不可回退。
 */
public enum AiAgentRunStatus {

    CREATED,
    RUNNING,
    WAITING_MODEL,
    RUNNING_TOOLS,
    CANCELLING,
    COMPLETED,
    FAILED,
    CANCELLED;

    public boolean isTerminal() {
        return this == COMPLETED || this == FAILED || this == CANCELLED;
    }
}
