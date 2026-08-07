package com.magicsqlai.mcp;

/**
 * 工具执行错误（第二层错误）。
 *
 * <p>与协议错误的区别：协议错误走 JSON-RPC {@code error} 字段，
 * 工具执行错误必须走 {@code result.isError = true}，否则 MCP 客户端
 * 会把「这条 SQL 执行失败」当成「这个服务端坏了」而中断会话。</p>
 *
 * <p>{@link #code()} 使用稳定的 {@code MCP_*} 前缀，客户端与自动化
 * 测试据此判定，不依赖中文文案。</p>
 */
public class McpToolExecutionException extends RuntimeException {

    /** 写入工具被总开关关闭。 */
    public static final String WRITE_DISABLED = "MCP_WRITE_DISABLED";
    /** 后端服务不可用。 */
    public static final String BACKEND_UNAVAILABLE = "MCP_BACKEND_UNAVAILABLE";
    /** 数据源不存在。 */
    public static final String CONNECTION_NOT_FOUND = "MCP_CONNECTION_NOT_FOUND";
    /** 数据源处于只读模式。 */
    public static final String CONNECTION_READ_ONLY = "MCP_CONNECTION_READ_ONLY";
    /** 参数不合法（语义层，不是 JSON Schema 层）。 */
    public static final String INVALID_ARGUMENT = "MCP_INVALID_ARGUMENT";
    /** 查询超时。 */
    public static final String QUERY_TIMEOUT = "MCP_QUERY_TIMEOUT";
    /** 结果超出上限。 */
    public static final String RESULT_TOO_LARGE = "MCP_RESULT_TOO_LARGE";
    /** 目标数据库类型不支持该工具。 */
    public static final String UNSUPPORTED_DATABASE = "MCP_UNSUPPORTED_DATABASE";
    /** 其他执行失败。 */
    public static final String TOOL_EXECUTION_FAILED = "MCP_TOOL_EXECUTION_FAILED";

    private final String code;

    public McpToolExecutionException(String code, String message) {
        super(message);
        this.code = code;
    }

    public McpToolExecutionException(String code, String message, Throwable cause) {
        super(message, cause);
        this.code = code;
    }

    public String code() {
        return code;
    }

    /** 返回给客户端的文本：{@code [MCP_XXX] 说明}。 */
    public String toClientText() {
        String message = getMessage();
        return "[" + code + "] " + (message == null || message.isBlank() ? "工具执行失败" : message);
    }
}
