package com.magicsqlai.service.agent;

import com.magicsqlai.dto.agent.AiAgentEvent;
import com.magicsqlai.dto.agent.AiAgentEventType;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;

import static com.magicsqlai.service.agent.AiAgentTestSupport.RecordingTransport;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * 事件信封与终态唯一性（开发指导 §9.3）。
 */
class AiAgentEventSinkTest {

    @Test
    void eventIdStartsAtOneAndIncrementsPerEvent() {
        RecordingTransport transport = new RecordingTransport();
        AiAgentEventSink sink = new AiAgentEventSink("conv-1", "run-1", transport);

        sink.emit(AiAgentEventType.RUN_CREATED, Map.of("a", 1));
        sink.emit(AiAgentEventType.TURN_STARTED, 2, Map.of("turn", 2));

        assertThat(transport.events()).extracting(AiAgentEvent::eventId).containsExactly(1L, 2L);
        assertThat(transport.events()).extracting(AiAgentEvent::runId).containsOnly("run-1");
        assertThat(transport.events()).extracting(AiAgentEvent::conversationId).containsOnly("conv-1");
        assertThat(transport.events().get(1).turn()).isEqualTo(2);
        assertThat(transport.events().get(0).timestamp()).isPositive();
    }

    @Test
    void onlyFirstTerminalEventIsEmittedAndTransportIsCompleted() {
        RecordingTransport transport = new RecordingTransport();
        AiAgentEventSink sink = new AiAgentEventSink("conv-1", "run-1", transport);

        assertThat(sink.emit(AiAgentEventType.RUN_COMPLETED, Map.of("status", "COMPLETED"))).isTrue();
        assertThat(sink.emit(AiAgentEventType.RUN_CANCELLED, Map.of("status", "CANCELLED"))).isFalse();
        assertThat(sink.emit(AiAgentEventType.RUN_FAILED, Map.of("status", "FAILED"))).isFalse();
        // 终态之后的普通事件同样丢弃，前端不会在收到终态后又看到新步骤
        assertThat(sink.emit(AiAgentEventType.TOOL_STARTED, Map.of())).isFalse();

        assertThat(transport.eventNames()).containsExactly(AiAgentEventType.RUN_COMPLETED);
        assertThat(transport.isCompleted()).isTrue();
        assertThat(sink.isTerminated()).isTrue();
    }

    @Test
    void concurrentEmitsProduceUniqueMonotonicIdsAndSingleTerminal() throws Exception {
        RecordingTransport transport = new RecordingTransport();
        AiAgentEventSink sink = new AiAgentEventSink("conv-1", "run-1", transport);
        ExecutorService pool = Executors.newFixedThreadPool(8);
        try {
            List<java.util.concurrent.Callable<Boolean>> tasks = IntStream.range(0, 64)
                    .<java.util.concurrent.Callable<Boolean>>mapToObj(i -> () -> i % 8 == 0
                            ? sink.emit(AiAgentEventType.RUN_COMPLETED, Map.of("i", i))
                            : sink.emit(AiAgentEventType.TOOL_COMPLETED, Map.of("i", i)))
                    .toList();
            pool.invokeAll(tasks);
        } finally {
            pool.shutdownNow();
            assertThat(pool.awaitTermination(5, TimeUnit.SECONDS)).isTrue();
        }

        List<Long> ids = transport.events().stream().map(AiAgentEvent::eventId).sorted().toList();
        assertThat(ids).doesNotHaveDuplicates();
        assertThat(transport.events().stream().filter(e -> AiAgentEventType.isTerminal(e.event())).count())
                .isEqualTo(1);
    }

    @Test
    void transportFailureDoesNotBreakRuntime() {
        AiAgentEventTransport exploding = new AiAgentEventTransport() {
            @Override
            public void send(AiAgentEvent event) {
                throw new IllegalStateException("客户端已断开");
            }

            @Override
            public void complete() {
            }
        };
        AiAgentEventSink sink = new AiAgentEventSink("conv-1", "run-1", exploding);

        assertThat(sink.emit(AiAgentEventType.RUN_STARTED, Map.of())).isTrue();
        assertThat(sink.emit(AiAgentEventType.RUN_FAILED, Map.of())).isTrue();
        assertThat(sink.isTerminated()).isTrue();
        assertThat(sink.emittedCount()).isEqualTo(2L);
    }

    @Test
    void eventDataIsImmutableSnapshot() {
        java.util.Map<String, Object> mutable = new java.util.HashMap<>();
        mutable.put("k", "v");
        AiAgentEvent event = new AiAgentEvent(1L, AiAgentEventType.RUN_STARTED, "c", "r", 0, 1L, mutable);
        mutable.put("k", "changed");

        assertThat(event.data()).containsEntry("k", "v");
        assertThat(new AiAgentEvent(1L, "x", "c", "r", 0, 1L, null).data()).isEmpty();
    }
}
