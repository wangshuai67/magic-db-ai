package com.magicsqlai.dto.agent;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * SSE 事件信封（开发指导 §9.3）。
 *
 * <p>{@code eventId} 在同一个 run 内严格单调递增，前端按 {@code runId + eventId} 去重。
 *
 * @param eventId        run 内单调递增序号，从 1 开始
 * @param event          事件名，取值见 {@link AiAgentEventType}
 * @param conversationId 会话 ID
 * @param runId          run ID
 * @param turn           当前轮次，run 级事件为 0
 * @param timestamp      服务端时间戳（毫秒）
 * @param data           事件负载，不含任何凭据
 */
public record AiAgentEvent(
        long eventId,
        String event,
        String conversationId,
        String runId,
        int turn,
        long timestamp,
        Map<String, Object> data
) {

    public AiAgentEvent {
        data = data == null ? Map.of() : Map.copyOf(data);
    }

    /**
     * 事件负载构造器，保持字段顺序稳定，便于前端与日志比对。
     */
    public static Map<String, Object> data(Object... keyValues) {
        if (keyValues.length % 2 != 0) {
            throw new IllegalArgumentException("data() 需要成对的 key/value");
        }
        Map<String, Object> map = new LinkedHashMap<>();
        for (int i = 0; i < keyValues.length; i += 2) {
            Object key = keyValues[i];
            Object value = keyValues[i + 1];
            if (key != null && value != null) {
                map.put(String.valueOf(key), value);
            }
        }
        return map;
    }
}
