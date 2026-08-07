package com.magicsqlai.dto.agent;

import java.util.List;

/**
 * Agent 能力的模型请求。与旧的 systemPrompt + userPrompt 接口并存。
 *
 * @param messages    完整多轮消息，role 顺序由调用方保证
 * @param tools       可见工具；为空时 Gateway 不发送 tools/tool_choice
 * @param toolChoice  auto | none；P0 不做强制指定
 * @param provider    provider key，为空使用默认 provider
 * @param maxTokens   -1 表示不限制，null 使用 provider 默认
 * @param temperature null 使用 provider 默认
 */
public record AiChatRequest(
        List<AiChatMessage> messages,
        List<AiToolDefinition> tools,
        String toolChoice,
        String provider,
        Integer maxTokens,
        Double temperature
) {

    public static final String TOOL_CHOICE_AUTO = "auto";
    public static final String TOOL_CHOICE_NONE = "none";

    public boolean hasTools() {
        return tools != null && !tools.isEmpty();
    }

    public static AiChatRequest of(List<AiChatMessage> messages, String provider) {
        return new AiChatRequest(messages, null, null, provider, null, null);
    }
}
