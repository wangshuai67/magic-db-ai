package com.magicsqlai.dto.agent;

import java.util.Map;

/**
 * 协议无关的工具定义。Gateway 负责把它翻译成 provider 协议（P0 为 OpenAI tools）。
 *
 * @param name             工具名，全局唯一，例如 {@code metadata.tables}
 * @param description      给模型看的说明
 * @param inputSchema      JSON Schema（object 形态）
 * @param readOnly         是否只读，P0 全部为 true
 * @param parallelSafe     是否可与其他工具并行执行
 * @param defaultTimeoutMs 单次执行超时
 * @param maxResultChars   送给模型的结果字符上限
 */
public record AiToolDefinition(
        String name,
        String description,
        Map<String, Object> inputSchema,
        boolean readOnly,
        boolean parallelSafe,
        long defaultTimeoutMs,
        int maxResultChars
) {

    public static final long DEFAULT_TIMEOUT_MS = 30_000L;
    public static final int DEFAULT_MAX_RESULT_CHARS = 12_000;

    public static AiToolDefinition readOnly(String name,
                                           String description,
                                           Map<String, Object> inputSchema,
                                           boolean parallelSafe) {
        return new AiToolDefinition(name, description, inputSchema, true, parallelSafe,
                DEFAULT_TIMEOUT_MS, DEFAULT_MAX_RESULT_CHARS);
    }
}
