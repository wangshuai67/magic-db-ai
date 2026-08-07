package com.magicsqlai.service.agent;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.dto.agent.AiAgentEvent;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * SSE 事件出口。
 *
 * <p>与既有 AI 流式接口一致：payload 序列化成单行 JSON，事件名放在 SSE 的 {@code event} 字段，
 * 同时把 {@code eventId} 写进 SSE 的 {@code id}，便于前端按 runId + eventId 去重。
 */
@Slf4j
public class SseAgentEventTransport implements AiAgentEventTransport {

    private static final MediaType JSON_UTF8 = new MediaType(MediaType.APPLICATION_JSON, StandardCharsets.UTF_8);

    private final SseEmitter emitter;
    private final ObjectMapper objectMapper;
    private final AtomicBoolean closed = new AtomicBoolean(false);

    public SseAgentEventTransport(SseEmitter emitter, ObjectMapper objectMapper) {
        this.emitter = emitter;
        this.objectMapper = objectMapper;
    }

    @Override
    public void send(AiAgentEvent event) {
        if (closed.get()) {
            return;
        }
        try {
            emitter.send(SseEmitter.event()
                    .id(String.valueOf(event.eventId()))
                    .name(event.event())
                    // 显式带上 charset：事件里的错误提示和工具摘要是中文，
                    // 否则字符集取决于容器里 StringHttpMessageConverter 的默认值，中文会变成 ?
                    .data(objectMapper.writeValueAsString(event), JSON_UTF8));
        } catch (IOException | IllegalStateException e) {
            // 客户端断开：标记关闭，后续事件直接丢弃，不影响 Runtime 收尾
            closed.set(true);
            log.debug("SSE 发送失败，客户端可能已断开: {}", e.getMessage());
        } catch (Exception e) {
            closed.set(true);
            log.warn("SSE 事件序列化失败: {}", e.getMessage());
        }
    }

    @Override
    public void complete() {
        if (closed.compareAndSet(false, true)) {
            try {
                emitter.complete();
            } catch (Exception e) {
                log.debug("SSE 关闭失败: {}", e.getMessage());
            }
        }
    }
}
