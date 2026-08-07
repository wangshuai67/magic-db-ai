package com.magicsqlai.service.agent;

import com.magicsqlai.dto.agent.AiAgentEvent;
import com.magicsqlai.dto.agent.AiAgentEventType;
import lombok.extern.slf4j.Slf4j;

import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * 单个 run 的事件出口。
 *
 * <p>负责三件事，其余组件不再重复实现：
 * <ol>
 *   <li>eventId 在 run 内严格单调递增（多线程并发发事件也不会重号）</li>
 *   <li>终态事件只允许发出一次，之后所有事件（含第二个终态）都被丢弃</li>
 *   <li>发出终态事件后自动 complete 传输</li>
 * </ol>
 */
@Slf4j
public class AiAgentEventSink {

    private final String conversationId;
    private final String runId;
    private final AiAgentEventTransport transport;
    private final AtomicLong sequence = new AtomicLong();
    private final AtomicBoolean terminated = new AtomicBoolean(false);

    public AiAgentEventSink(String conversationId, String runId, AiAgentEventTransport transport) {
        this.conversationId = conversationId;
        this.runId = runId;
        this.transport = transport;
    }

    /**
     * 发出一个事件。
     *
     * @return true 表示已发出；false 表示 run 已进入终态，事件被丢弃
     */
    public boolean emit(String event, int turn, Map<String, Object> data) {
        boolean terminal = AiAgentEventType.isTerminal(event);
        if (terminal) {
            // CAS 保证并发下只有第一个终态事件能通过：取消与正常完成竞争时不会双终态
            if (!terminated.compareAndSet(false, true)) {
                log.debug("run {} 已有终态事件，丢弃重复终态 {}", runId, event);
                return false;
            }
        } else if (terminated.get()) {
            log.debug("run {} 已进入终态，丢弃后续事件 {}", runId, event);
            return false;
        }

        AiAgentEvent envelope = new AiAgentEvent(
                sequence.incrementAndGet(),
                event,
                conversationId,
                runId,
                turn,
                System.currentTimeMillis(),
                data
        );
        try {
            transport.send(envelope);
        } catch (RuntimeException e) {
            // 客户端断开不应影响 Runtime 状态收尾
            log.debug("run {} 事件发送失败 {}: {}", runId, event, e.getMessage());
        }
        if (terminal) {
            transport.complete();
        }
        return true;
    }

    public boolean emit(String event, Map<String, Object> data) {
        return emit(event, 0, data);
    }

    /** 是否已发出终态事件 */
    public boolean isTerminated() {
        return terminated.get();
    }

    /** 已发出的事件数量（等于最后一个 eventId） */
    public long emittedCount() {
        return sequence.get();
    }
}
