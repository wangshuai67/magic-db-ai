package com.magicsqlai.service.tool;

import java.util.Map;

/**
 * 工具执行结果（协议无关）。
 *
 * <p>成功与失败都是「正常返回」，不用异常表达业务失败：Runtime 需要把结构化错误回传模型，
 * 让模型解释阻塞原因，而不是直接终止 run。
 *
 * @param ok            是否成功
 * @param data          结构化数据（成功时非空）
 * @param summary       给模型的一句话摘要
 * @param truncated     结果是否被裁剪
 * @param originalChars 序列化后原始字符数
 * @param returnedChars 实际返回字符数
 * @param errorCode     失败时的错误码，见 {@link AiToolErrorCode}
 * @param errorMessage  失败时的可读原因（已脱敏）
 */
public record AiToolResult(
        boolean ok,
        Map<String, Object> data,
        String summary,
        boolean truncated,
        int originalChars,
        int returnedChars,
        String errorCode,
        String errorMessage
) {

    /**
     * 成功结果。字符数由 {@link AiToolRegistry} 序列化时回填。
     */
    public static AiToolResult ok(Map<String, Object> data, String summary) {
        return new AiToolResult(true, data, summary, false, 0, 0, null, null);
    }

    /**
     * 失败结果。
     */
    public static AiToolResult error(String errorCode, String errorMessage) {
        return new AiToolResult(false, null, null, false, 0, 0, errorCode, errorMessage);
    }

    /**
     * 回填裁剪信息。
     */
    public AiToolResult withTruncation(boolean truncatedFlag, int original, int returned) {
        return new AiToolResult(ok, data, summary, truncatedFlag, original, returned, errorCode, errorMessage);
    }
}
