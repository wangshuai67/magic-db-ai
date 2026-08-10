package com.magicsqlai.service.agent;

import com.magicsqlai.dto.agent.AiAgentEvent;
import com.magicsqlai.dto.agent.AiChatMessage;
import com.magicsqlai.dto.agent.AiChatRequest;
import com.magicsqlai.dto.agent.AiChatResponse;
import com.magicsqlai.dto.agent.AiToolCall;
import com.magicsqlai.service.LlmGatewayService;
import com.magicsqlai.vo.TokenUsageVO;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Consumer;
import java.util.function.Function;

/**
 * Agent 单测共用替身：脚本化 Gateway + 内存事件出口。全部不走网络。
 */
final class AiAgentTestSupport {

    private AiAgentTestSupport() {
    }

    /**
     * 内存事件出口，记录全部事件供断言。
     */
    static final class RecordingTransport implements AiAgentEventTransport {
        private final List<AiAgentEvent> events = new CopyOnWriteArrayList<>();
        private volatile boolean completed;

        @Override
        public void send(AiAgentEvent event) {
            events.add(event);
        }

        @Override
        public void complete() {
            completed = true;
        }

        List<AiAgentEvent> events() {
            return Collections.unmodifiableList(events);
        }

        boolean isCompleted() {
            return completed;
        }

        List<String> eventNames() {
            return events.stream().map(AiAgentEvent::event).toList();
        }

        AiAgentEvent last() {
            return events.get(events.size() - 1);
        }

        AiAgentEvent firstOf(String name) {
            return events.stream().filter(e -> name.equals(e.event())).findFirst()
                    .orElseThrow(() -> new AssertionError("没有事件 " + name + "，实际: " + eventNames()));
        }

        List<AiAgentEvent> allOf(String name) {
            return events.stream().filter(e -> name.equals(e.event())).toList();
        }

        long countOf(String name) {
            return events.stream().filter(e -> name.equals(e.event())).count();
        }
    }

    /**
     * 脚本化 Gateway：按调用次序返回预置响应，超出脚本长度时返回最后一条。
     */
    static final class ScriptedGateway implements LlmGatewayService {
        private final List<Function<AiChatRequest, AiChatResponse>> script = new ArrayList<>();
        private final List<AiChatRequest> requests = new CopyOnWriteArrayList<>();
        private int cursor;

        ScriptedGateway then(AiChatResponse response) {
            script.add(request -> response);
            return this;
        }

        ScriptedGateway then(Function<AiChatRequest, AiChatResponse> handler) {
            script.add(handler);
            return this;
        }

        ScriptedGateway thenThrow(RuntimeException error) {
            script.add(request -> {
                throw error;
            });
            return this;
        }

        @Override
        public synchronized AiChatResponse chat(AiChatRequest request) {
            requests.add(request);
            if (script.isEmpty()) {
                throw new IllegalStateException("脚本为空");
            }
            int index = Math.min(cursor++, script.size() - 1);
            return script.get(index).apply(request);
        }

        List<AiChatRequest> requests() {
            return Collections.unmodifiableList(requests);
        }

        int callCount() {
            return requests.size();
        }

        @Override
        public String chat(String systemPrompt, String userPrompt) {
            throw new UnsupportedOperationException();
        }

        @Override
        public String chat(String systemPrompt, String userPrompt, String provider) {
            throw new UnsupportedOperationException();
        }

        @Override
        public ChatResult chatWithUsage(String systemPrompt, String userPrompt, String provider) {
            throw new UnsupportedOperationException();
        }

        @Override
        public ChatResult chatWithUsage(String systemPrompt, String userPrompt, String provider,
                                        Integer maxTokens, Double temperature) {
            throw new UnsupportedOperationException();
        }

        @Override
        public void chatStream(String systemPrompt, String userPrompt, String provider, Double temperature,
                               Consumer<String> onToken, Runnable onComplete, Consumer<Throwable> onError) {
            throw new UnsupportedOperationException();
        }

        @Override
        public String[] listProviders() {
            return new String[]{"test"};
        }

        @Override
        public String defaultProvider() {
            return "test";
        }
    }

    static AiChatResponse answer(String content) {
        return new AiChatResponse(AiChatMessage.assistant(content),
                usage(10, 20), "stop", "test", "test-model");
    }

    static AiChatResponse toolCalls(AiToolCall... calls) {
        return new AiChatResponse(AiChatMessage.assistantToolCalls(null, List.of(calls)),
                usage(30, 5), AiChatResponse.FINISH_TOOL_CALLS, "test", "test-model");
    }

    static AiChatResponse empty() {
        return new AiChatResponse(AiChatMessage.assistant("   "), usage(1, 0), "stop", "test", "test-model");
    }

    static AiToolCall call(String id, String name, String arguments) {
        return new AiToolCall(id, name, arguments);
    }

    static TokenUsageVO usage(int prompt, int completion) {
        TokenUsageVO vo = new TokenUsageVO();
        vo.setPromptTokens(prompt);
        vo.setCompletionTokens(completion);
        vo.setTotalTokens(prompt + completion);
        return vo;
    }
}
