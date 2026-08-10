package com.magicsqlai.service.agent;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.dto.agent.AiAgentEvent;
import com.magicsqlai.dto.agent.AiAgentEventType;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * SSE 事件出口（开发指导 §9.3）。
 *
 * <p>容器侧的 {@code ResponseBodyEmitter.Handler} 是包私有接口，测试用动态代理注入到 emitter，
 * 接住所有出站片段，从而验证真正的 SSE 报文格式（id/event 名/单行 UTF-8 JSON），
 * 以及 IO 失败后的关闭与 complete 幂等。
 */
class SseAgentEventTransportTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    /** 代替 servlet 容器接住出站片段，可切换为「下一次 send 抛 IO 异常」。 */
    private static final class CapturingWire implements InvocationHandler {
        final List<ResponseBodyEmitter.DataWithMediaType> sent = new ArrayList<>();
        int sendCalls;
        int completions;
        int errorCompletions;
        IOException failNextSend;

        @Override
        public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
            switch (method.getName()) {
                case "send" -> {
                    sendCalls++;
                    if (failNextSend != null) {
                        IOException failure = failNextSend;
                        failNextSend = null;
                        throw failure;
                    }
                    if (args[0] instanceof Set<?> batch) {
                        for (Object item : batch) {
                            sent.add((ResponseBodyEmitter.DataWithMediaType) item);
                        }
                    } else {
                        sent.add(new ResponseBodyEmitter.DataWithMediaType(args[0], (MediaType) args[1]));
                    }
                }
                case "complete" -> completions++;
                case "completeWithError" -> errorCompletions++;
                case "onTimeout", "onError", "onCompletion" -> {
                    // initialize 时 emitter 会把回调链过来，这里不关心
                }
                case "toString" -> {
                    return "CapturingWire";
                }
                default -> throw new UnsupportedOperationException(method.getName());
            }
            return null;
        }
    }

    /** 让 transport.complete() 走 emitter.completeWithError 路径，验证 transport 自己的关闭幂等。 */
    private static final class ErrorCompletingEmitter extends SseEmitter {
        @Override
        public void complete() {
            completeWithError(new IOException("Broken pipe"));
        }
    }

    /** 把代理 handler 装进 emitter（initialize 是包私有方法，只能反射）。 */
    private static CapturingWire wireUp(SseEmitter emitter) throws Exception {
        Class<?> handlerType = Class.forName(
                "org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter$Handler");
        CapturingWire wire = new CapturingWire();
        Object proxy = Proxy.newProxyInstance(handlerType.getClassLoader(), new Class<?>[]{handlerType}, wire);
        Method initialize = ResponseBodyEmitter.class.getDeclaredMethod("initialize", handlerType);
        initialize.setAccessible(true);
        initialize.invoke(emitter, proxy);
        return wire;
    }

    private static AiAgentEvent chineseEvent() {
        return new AiAgentEvent(7L, AiAgentEventType.RUN_STARTED, "conv-1", "run-1", 0, 123L,
                AiAgentEvent.data("status", "RUNNING", "message", "已连接数据源 sales"));
    }

    @Test
    void sendWritesSseIdEventNameAndSingleLineUtf8Json() throws Exception {
        SseEmitter emitter = new SseEmitter();
        CapturingWire wire = wireUp(emitter);
        SseAgentEventTransport transport = new SseAgentEventTransport(emitter, MAPPER);
        AiAgentEvent event = chineseEvent();
        String json = MAPPER.writeValueAsString(event);

        transport.send(event);

        // 完整 SSE 帧：id + event 名 + data 行 + 空行，顺序与 SSE 规范一致，前端按 id 去重
        StringBuilder wireText = new StringBuilder();
        for (ResponseBodyEmitter.DataWithMediaType part : wire.sent) {
            wireText.append(part.getData());
        }
        assertThat(wireText.toString())
                .isEqualTo("id:7\nevent:" + AiAgentEventType.RUN_STARTED + "\ndata:" + json + "\n\n");
        // envelope 必须单行：SSE 的 data 字段不允许内嵌换行，否则前端解析会断帧
        assertThat(json).doesNotContain("\n").doesNotContain("\r");
        // data 片段的 mediaType 显式带 UTF-8，中文才不会落到容器默认字符集变成 ?
        ResponseBodyEmitter.DataWithMediaType dataPart = wire.sent.stream()
                // Spring 会把 "data:" 前缀和 JSON payload 拆成两个出站片段；
                // charset 挂在真正的 JSON 片段上，而不是前缀片段上。
                .filter(part -> json.equals(part.getData()))
                .findFirst().orElseThrow();
        assertThat(dataPart.getMediaType()).isEqualTo(
                new MediaType(MediaType.APPLICATION_JSON, StandardCharsets.UTF_8));
        // 模拟容器按该字符集写字节，再按 SSE 规范的 UTF-8 读回，中文必须完好
        String roundTripped = new String(wireText.toString().getBytes(StandardCharsets.UTF_8),
                StandardCharsets.UTF_8);
        assertThat(roundTripped).contains("已连接数据源 sales");
    }

    @Test
    void ioFailureClosesTransportAndDropsLaterEvents() throws Exception {
        SseEmitter emitter = new SseEmitter();
        CapturingWire wire = wireUp(emitter);
        SseAgentEventTransport transport = new SseAgentEventTransport(emitter, MAPPER);
        wire.failNextSend = new IOException("Broken pipe");

        // 客户端断开：send 吞掉 IO 异常并标记关闭，不能把异常甩回 Runtime 打断收尾
        transport.send(chineseEvent());
        transport.send(chineseEvent());
        transport.send(chineseEvent());

        // 后续事件直接丢弃，不再触碰 emitter（断开的流每写一次都只是又一次失败）
        assertThat(wire.sendCalls).isEqualTo(1);
        assertThat(wire.sent).isEmpty();
    }

    @Test
    void completeIsIdempotentAndDropsLateEvents() throws Exception {
        SseEmitter emitter = new SseEmitter();
        CapturingWire wire = wireUp(emitter);
        SseAgentEventTransport transport = new SseAgentEventTransport(emitter, MAPPER);

        transport.complete();
        transport.complete();

        // 重复 complete 只关一次：容器对重复 complete 会抛 IllegalStateException
        assertThat(wire.completions).isEqualTo(1);
        // 关闭后的迟到事件丢弃，不能写进已关闭的流
        transport.send(chineseEvent());
        assertThat(wire.sent).isEmpty();
    }

    @Test
    void completeWithErrorPathIsIdempotentAndDropsLateEvents() throws Exception {
        SseEmitter emitter = new ErrorCompletingEmitter();
        CapturingWire wire = wireUp(emitter);
        SseAgentEventTransport transport = new SseAgentEventTransport(emitter, MAPPER);

        transport.complete();
        transport.complete();

        // 即使 emitter 的关闭实现走 completeWithError，transport 的 CAS 也只允许一次完成调用
        assertThat(wire.errorCompletions).isEqualTo(1);
        assertThat(wire.completions).isZero();
        transport.send(chineseEvent());
        assertThat(wire.sendCalls).isZero();
    }
}
