package com.magicsqlai.mcp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

/**
 * JSON-RPC 2.0 信封构造工具。
 *
 * <p>抽成静态工具而不是留在 {@link McpProtocolService} 里，是为了让
 * {@link McpExceptionHandler} 只依赖 {@code ObjectMapper}：
 * {@code @RestControllerAdvice} 会被 {@code @WebMvcTest} 切片上下文加载，
 * 而 {@code @Service} 不会——如果 advice 直接依赖 McpProtocolService，
 * 所有 WebMvcTest 都会因缺 bean 而启动失败。</p>
 */
public final class McpJsonRpc {

    public static final String VERSION = "2.0";

    private McpJsonRpc() {
    }

    public static ObjectNode success(ObjectMapper objectMapper, JsonNode id, JsonNode result) {
        ObjectNode response = objectMapper.createObjectNode();
        response.put("jsonrpc", VERSION);
        response.set("id", id);
        response.set("result", result);
        return response;
    }

    public static ObjectNode error(ObjectMapper objectMapper, JsonNode id, int code, String message) {
        ObjectNode response = objectMapper.createObjectNode();
        response.put("jsonrpc", VERSION);
        if (id == null || id.isNull()) {
            response.putNull("id");
        } else {
            response.set("id", id);
        }
        ObjectNode error = objectMapper.createObjectNode();
        error.put("code", code);
        error.put("message", message == null || message.isBlank() ? "MCP request failed" : message);
        response.set("error", error);
        return response;
    }
}
