package com.magicsqlai.dto.agent;

import java.util.List;

/**
 * 协议无关的统一会话消息。
 *
 * <p>约束：</p>
 * <ul>
 *   <li>assistant 可以只有 {@code toolCalls} 而没有 {@code content}；</li>
 *   <li>tool 消息必须带 {@code toolCallId}；</li>
 *   <li>不得把工具结果伪装成 user message。</li>
 * </ul>
 *
 * @param id         消息 ID（可为空，Runtime 负责分配）
 * @param role       system | user | assistant | tool
 * @param content    文本内容，assistant 纯工具调用时可为 null
 * @param name       tool 消息可携带工具名
 * @param toolCallId tool 消息对应的工具调用 ID
 * @param toolCalls  assistant 发起的工具调用列表
 */
public record AiChatMessage(
        String id,
        String role,
        String content,
        String name,
        String toolCallId,
        List<AiToolCall> toolCalls
) {

    public static final String ROLE_SYSTEM = "system";
    public static final String ROLE_USER = "user";
    public static final String ROLE_ASSISTANT = "assistant";
    public static final String ROLE_TOOL = "tool";

    public static AiChatMessage system(String content) {
        return new AiChatMessage(null, ROLE_SYSTEM, content, null, null, null);
    }

    public static AiChatMessage user(String content) {
        return new AiChatMessage(null, ROLE_USER, content, null, null, null);
    }

    public static AiChatMessage assistant(String content) {
        return new AiChatMessage(null, ROLE_ASSISTANT, content, null, null, null);
    }

    public static AiChatMessage assistantToolCalls(String content, List<AiToolCall> toolCalls) {
        return new AiChatMessage(null, ROLE_ASSISTANT, content, null, null, toolCalls);
    }

    /**
     * 工具执行结果消息。{@code toolCallId} 必须与发起调用一致。
     */
    public static AiChatMessage tool(String toolCallId, String toolName, String content) {
        return new AiChatMessage(null, ROLE_TOOL, content, toolName, toolCallId, null);
    }

    public boolean hasToolCalls() {
        return toolCalls != null && !toolCalls.isEmpty();
    }

    public boolean hasContent() {
        return content != null && !content.isBlank();
    }
}
