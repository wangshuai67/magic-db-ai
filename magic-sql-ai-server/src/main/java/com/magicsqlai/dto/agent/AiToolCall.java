package com.magicsqlai.dto.agent;

/**
 * 模型发起的一次工具调用。
 *
 * <p>{@code arguments} 保留 provider 返回的原始 JSON 字符串，
 * 由 Tool Registry 在执行前严格解析和校验，Gateway 层不做语义解释。</p>
 *
 * @param id        工具调用 ID（同一 tool message 需回填同一 ID）
 * @param name      工具名，例如 {@code metadata.tables}
 * @param arguments 原始 JSON 字符串参数
 */
public record AiToolCall(
        String id,
        String name,
        String arguments
) {
}
