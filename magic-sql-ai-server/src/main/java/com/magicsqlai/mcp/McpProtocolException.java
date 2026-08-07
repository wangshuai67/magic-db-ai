package com.magicsqlai.mcp;

/**
 * 协议错误（第一层错误）→ JSON-RPC {@code error} 字段。
 *
 * <p>只用于「这条请求本身不合法」：解析失败(-32700)、请求结构非法(-32600)、
 * 方法不存在(-32601)、参数非法(-32602)、服务端内部错误(-32603)。
 * 工具跑失败不属于这里，见 {@link McpToolExecutionException}。</p>
 */
public class McpProtocolException extends RuntimeException {

    public static final int PARSE_ERROR = -32700;
    public static final int INVALID_REQUEST = -32600;
    public static final int METHOD_NOT_FOUND = -32601;
    public static final int INVALID_PARAMS = -32602;
    public static final int INTERNAL_ERROR = -32603;

    private final int code;

    public McpProtocolException(int code, String message) {
        super(message);
        this.code = code;
    }

    public int code() {
        return code;
    }
}
