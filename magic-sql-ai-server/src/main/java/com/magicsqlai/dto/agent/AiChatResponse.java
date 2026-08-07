package com.magicsqlai.dto.agent;

import com.magicsqlai.vo.TokenUsageVO;

/**
 * Agent 能力的模型响应。
 *
 * <p>必须能表达：纯文本、纯工具调用、文本 + 工具调用三种形态；
 * usage 缺失时为 null，调用方不得假设非空。</p>
 *
 * @param message      assistant 消息（content 与 toolCalls 至少其一，均缺失由 Runtime 判定为空响应）
 * @param usage        token 用量，可为 null
 * @param finishReason provider 返回的结束原因，例如 stop / tool_calls / length
 * @param provider     实际使用的 provider key
 * @param model        实际使用的模型
 */
public record AiChatResponse(
        AiChatMessage message,
        TokenUsageVO usage,
        String finishReason,
        String provider,
        String model
) {

    public static final String FINISH_TOOL_CALLS = "tool_calls";

    public boolean hasToolCalls() {
        return message != null && message.hasToolCalls();
    }

    public boolean hasContent() {
        return message != null && message.hasContent();
    }

    /**
     * 既无文本也无工具调用，Runtime 应据此报 EMPTY_MODEL_RESPONSE。
     */
    public boolean isEmpty() {
        return !hasToolCalls() && !hasContent();
    }
}
