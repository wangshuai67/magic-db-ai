package com.magicsqlai.dto.agent;

/**
 * Agent run 错误码（开发指导 §7.5）。
 *
 * <p>前端按错误码决定文案与重试策略，不解析错误消息内容。
 */
public enum AiAgentErrorCode {

    /** 请求参数不合法 */
    INVALID_REQUEST,
    /** 提供商鉴权失败（API Key 缺失或无效） */
    PROVIDER_AUTH,
    /** 提供商限流 */
    PROVIDER_RATE_LIMIT,
    /** 提供商超时或网络不可达 */
    PROVIDER_TIMEOUT,
    /** 上下文超长 */
    CONTEXT_LENGTH,
    /** 工具不存在 */
    TOOL_NOT_FOUND,
    /** 工具参数不合法 */
    TOOL_ARGUMENT_INVALID,
    /** 工具执行超时 */
    TOOL_TIMEOUT,
    /** 工具执行失败 */
    TOOL_EXECUTION_FAILED,
    /** 检测到工具调用死循环 */
    TOOL_LOOP_DETECTED,
    /** 超过最大轮次 */
    MAX_TURNS_EXCEEDED,
    /** run 超时 */
    RUN_TIMEOUT,
    /** run 已取消 */
    RUN_CANCELLED,
    /** 未分类内部错误 */
    INTERNAL_ERROR;

    public String code() {
        return name();
    }
}
