package com.magicsqlai.service.tool;

/**
 * 工具层错误码（与 Runtime 错误码保持一致的子集）。
 */
public final class AiToolErrorCode {

    /** 请求或上下文非法（缺少 dataSourceId 等）。 */
    public static final String INVALID_REQUEST = "INVALID_REQUEST";
    /** 模型请求了未注册的工具。 */
    public static final String TOOL_NOT_FOUND = "TOOL_NOT_FOUND";
    /** arguments 不符合 schema。 */
    public static final String TOOL_ARGUMENT_INVALID = "TOOL_ARGUMENT_INVALID";
    /** 工具执行失败（数据库/服务错误）。 */
    public static final String TOOL_EXECUTION_FAILED = "TOOL_EXECUTION_FAILED";
    /** 目标数据库不支持该能力。 */
    public static final String TOOL_UNSUPPORTED = "TOOL_UNSUPPORTED";
    /** run 已取消。 */
    public static final String RUN_CANCELLED = "RUN_CANCELLED";

    private AiToolErrorCode() {
    }
}
