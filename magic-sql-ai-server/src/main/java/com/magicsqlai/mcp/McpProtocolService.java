package com.magicsqlai.mcp;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.sql.SQLException;
import java.util.concurrent.TimeoutException;

/**
 * JSON-RPC 2.0 方法分发。
 *
 * <p>三层错误模型：</p>
 * <ol>
 *   <li>协议错误 → JSON-RPC {@code error}（-32700/-32600/-32601/-32602）；</li>
 *   <li>工具执行错误 → {@code result.isError = true} + {@code [MCP_*]} 文本；</li>
 *   <li>传输错误 → 由 {@link McpController} 用 HTTP 状态码表达。</li>
 * </ol>
 *
 * <p>旧实现把工具执行失败统一塞进 {@code error.code = -32000}，客户端会
 * 认为服务端故障并中断会话；本类把它降级成正常 result 里的错误标记。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class McpProtocolService {

    private final McpToolService toolService;
    private final McpProperties properties;
    private final ObjectMapper objectMapper;

    /**
     * 处理单条 JSON-RPC 消息。
     *
     * @return 需要回包时返回响应对象；notification（无 id）返回 null
     */
    public JsonNode handle(JsonNode request) {
        JsonNode id = request == null ? null : request.get("id");
        boolean isNotification = id == null || id.isNull();
        String method = request == null ? null : text(request.get("method"));

        // notification 永不回包，包括未知的 notifications/*，否则客户端会
        // 收到「对通知的响应」而报协议错误。
        if (isNotification && method != null && method.startsWith("notifications/")) {
            handleNotification(method);
            return null;
        }

        try {
            if (method == null || method.isBlank()) {
                throw new McpProtocolException(-32600, "Invalid Request: method is required");
            }
            if (method.startsWith("notifications/")) {
                // 少数客户端给通知带了 id（不合规但确实存在）。回空 result 比
                // 回 -32601 更稳：不影响握手继续。
                handleNotification(method);
                return isNotification ? null : success(id, objectMapper.createObjectNode());
            }
            JsonNode result = switch (method) {
                case "initialize" -> initializeResult(request.get("params"));
                case "ping" -> objectMapper.createObjectNode();
                case "tools/list" -> toolsListResult();
                case "tools/call" -> toolsCallResult(request.get("params"));
                default -> throw new McpProtocolException(-32601, "Method not found: " + method);
            };
            if (isNotification) {
                return null;
            }
            return success(id, result == null ? objectMapper.createObjectNode() : result);
        } catch (McpProtocolException e) {
            if (isNotification) {
                return null;
            }
            return error(id, e.code(), e.getMessage());
        } catch (IllegalArgumentException e) {
            if (isNotification) {
                return null;
            }
            return error(id, -32602, e.getMessage());
        } catch (Exception e) {
            log.warn("MCP internal error on method {}: {}", method, e.toString());
            if (isNotification) {
                return null;
            }
            return error(id, -32603, "Internal error: " + rootMessage(e));
        }
    }

    private void handleNotification(String method) {
        if (log.isDebugEnabled()) {
            log.debug("MCP notification received: {}", method);
        }
    }

    private JsonNode initializeResult(JsonNode params) {
        String requested = params != null ? text(params.get("protocolVersion")) : null;
        ObjectNode result = objectMapper.createObjectNode();
        // 只回显真实支持的版本；不支持的请求版本降级到 LATEST 而不是原样回显。
        result.put("protocolVersion", McpProtocolVersions.negotiate(requested));

        ObjectNode capabilities = objectMapper.createObjectNode();
        ObjectNode tools = objectMapper.createObjectNode();
        tools.put("listChanged", false);
        capabilities.set("tools", tools);
        // 不声明 resources / prompts：没有实现，声明了客户端就会去调 resources/list。
        result.set("capabilities", capabilities);

        ObjectNode serverInfo = objectMapper.createObjectNode();
        serverInfo.put("name", properties.getServerName());
        serverInfo.put("version", properties.getServerVersion());
        result.set("serverInfo", serverInfo);
        return result;
    }

    private JsonNode toolsListResult() {
        ObjectNode result = objectMapper.createObjectNode();
        ArrayNode tools = objectMapper.createArrayNode();
        for (McpToolDefinition definition : toolService.listTools()) {
            ObjectNode tool = objectMapper.createObjectNode();
            tool.put("name", definition.name());
            tool.put("description", definition.description());
            tool.set("inputSchema", definition.inputSchema());
            tool.set("annotations", annotations(definition));
            tools.add(tool);
        }
        result.set("tools", tools);
        return result;
    }

    /** 由注册时声明的 access 推导 annotations，避免两处各写一遍导致不一致。 */
    private ObjectNode annotations(McpToolDefinition definition) {
        ObjectNode annotations = objectMapper.createObjectNode();
        annotations.put("title", definition.name());
        annotations.put("readOnlyHint", !definition.isWrite());
        annotations.put("destructiveHint", definition.isWrite());
        return annotations;
    }

    private JsonNode toolsCallResult(JsonNode params) throws Exception {
        if (params == null || !params.isObject()) {
            throw new IllegalArgumentException("tools/call params must be an object");
        }
        String name = text(params.get("name"));
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("tools/call requires tool name");
        }
        JsonNode arguments = params.get("arguments");
        if (arguments != null && !arguments.isNull() && !arguments.isObject()) {
            throw new IllegalArgumentException("tools/call arguments must be an object");
        }

        JsonNode data;
        try {
            data = toolService.callTool(name, arguments);
        } catch (IllegalArgumentException e) {
            // 未知工具名与参数不合法属于协议层，交给上层映射为 -32602。
            throw e;
        } catch (McpToolExecutionException e) {
            return toolError(e.toClientText());
        } catch (Exception e) {
            return toolError(classify(name, e).toClientText());
        }

        ObjectNode result = objectMapper.createObjectNode();
        result.put("isError", false);
        result.set("structuredContent", structuredContent(data));
        result.set("content", textContent(toPrettyJson(data)));
        return result;
    }

    /**
     * 工具执行失败的结果。
     *
     * <p>只带 {@code content}，不带 {@code structuredContent}——没有声明
     * outputSchema 时给结构化错误体，会让做校验的客户端二次报错。</p>
     */
    private ObjectNode toolError(String message) {
        ObjectNode result = objectMapper.createObjectNode();
        result.put("isError", true);
        result.set("content", textContent(message));
        return result;
    }

    private ArrayNode textContent(String value) {
        ArrayNode content = objectMapper.createArrayNode();
        ObjectNode text = objectMapper.createObjectNode();
        text.put("type", "text");
        text.put("text", value);
        content.add(text);
        return content;
    }

    /** 把底层异常归类到稳定的 MCP_* 错误码。 */
    private McpToolExecutionException classify(String toolName, Exception e) {
        String message = rootMessage(e);
        if (e instanceof TimeoutException || containsIgnoreCase(message, "timeout")
                || containsIgnoreCase(message, "timed out")) {
            return new McpToolExecutionException(McpToolExecutionException.QUERY_TIMEOUT,
                    "工具 " + toolName + " 执行超时: " + message, e);
        }
        if (e instanceof SQLException) {
            return new McpToolExecutionException(McpToolExecutionException.TOOL_EXECUTION_FAILED,
                    "工具 " + toolName + " 数据库执行失败: " + message, e);
        }
        if (containsIgnoreCase(message, "数据源不存在") || containsIgnoreCase(message, "not found")) {
            return new McpToolExecutionException(McpToolExecutionException.CONNECTION_NOT_FOUND,
                    "工具 " + toolName + " 找不到目标数据源: " + message, e);
        }
        if (containsIgnoreCase(message, "只读") || containsIgnoreCase(message, "read-only")
                || containsIgnoreCase(message, "read only")) {
            return new McpToolExecutionException(McpToolExecutionException.CONNECTION_READ_ONLY,
                    "工具 " + toolName + " 被只读策略拒绝: " + message, e);
        }
        return new McpToolExecutionException(McpToolExecutionException.TOOL_EXECUTION_FAILED,
                "工具 " + toolName + " 执行失败: " + message, e);
    }

    private boolean containsIgnoreCase(String haystack, String needle) {
        return haystack != null && haystack.toLowerCase().contains(needle.toLowerCase());
    }

    private ObjectNode structuredContent(JsonNode data) {
        if (data != null && data.isObject()) {
            return (ObjectNode) data;
        }
        ObjectNode wrapper = objectMapper.createObjectNode();
        if (data == null) {
            wrapper.putNull("result");
        } else {
            wrapper.set("result", data);
        }
        return wrapper;
    }

    private ObjectNode success(JsonNode id, JsonNode result) {
        return McpJsonRpc.success(objectMapper, id, result);
    }

    /** 构造 JSON-RPC 错误响应；供本类与 {@link McpController} 共用。 */
    public ObjectNode error(JsonNode id, int code, String message) {
        return McpJsonRpc.error(objectMapper, id, code, message);
    }

    private String text(JsonNode node) {
        return node == null || node.isNull() ? null : node.asText();
    }

    private String toPrettyJson(JsonNode node) throws JsonProcessingException {
        return objectMapper.writerWithDefaultPrettyPrinter().writeValueAsString(node);
    }

    private String rootMessage(Throwable throwable) {
        Throwable current = throwable;
        while (current.getCause() != null) {
            current = current.getCause();
        }
        return current.getMessage() == null ? throwable.getClass().getSimpleName() : current.getMessage();
    }
}
