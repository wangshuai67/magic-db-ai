package com.magicsqlai.service;

import com.magicsqlai.dto.agent.AiChatRequest;
import com.magicsqlai.dto.agent.AiChatResponse;
import com.magicsqlai.vo.TokenUsageVO;

import java.util.function.Consumer;

/**
 * 大模型网关抽象，屏蔽供应商 SDK 差异。
 */
public interface LlmGatewayService {

    /**
     * Agent 能力入口：多轮 messages + tools + tool calls。
     *
     * <p>旧的 systemPrompt/userPrompt 方法全部保留，实现类应把它们适配到本方法，
     * 以保证专项 AI endpoint 的返回内容和异常语义不变。</p>
     *
     * <p>默认实现抛出异常，便于旧的测试替身在不支持 Agent 能力时明确失败，
     * 而不是静默返回空响应。</p>
     */
    default AiChatResponse chat(AiChatRequest request) {
        throw new UnsupportedOperationException("当前 LLM 网关未实现 Agent chat 能力");
    }

    String chat(String systemPrompt, String userPrompt);

    String chat(String systemPrompt, String userPrompt, String provider);

    /**
     * 聊天请求（返回内容和 Token 用量）。
     */
    ChatResult chatWithUsage(String systemPrompt, String userPrompt, String provider);

    /**
     * 聊天请求（返回内容和 Token 用量），支持自定义 maxTokens。
     */
    default ChatResult chatWithUsage(String systemPrompt, String userPrompt, String provider, Integer maxTokens) {
        return chatWithUsage(systemPrompt, userPrompt, provider, maxTokens, null);
    }

    ChatResult chatWithUsage(String systemPrompt, String userPrompt, String provider, Integer maxTokens, Double temperature);

    /**
     * 流式聊天请求。每个 token 片段通过 onToken 回调，全部完成后调用 onComplete。
     */
    default void chatStream(String systemPrompt, String userPrompt, String provider,
                            Consumer<String> onToken, Runnable onComplete, Consumer<Throwable> onError) {
        chatStream(systemPrompt, userPrompt, provider, null, onToken, onComplete, onError);
    }

    void chatStream(String systemPrompt, String userPrompt, String provider, Double temperature,
                    Consumer<String> onToken, Runnable onComplete, Consumer<Throwable> onError);

    String[] listProviders();

    String defaultProvider();

    /**
     * 聊天结果（含 Token 用量）
     */
    record ChatResult(String content, TokenUsageVO usage) {}
}
