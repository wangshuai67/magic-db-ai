package com.magicsqlai.mcp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RestController;

import java.util.Locale;
import java.util.Objects;

/**
 * MCP Streamable HTTP 端点。
 *
 * <p>实现范围：单请求 / 单 JSON 响应。<b>不实现 SSE 响应流</b>——
 * 因此 {@code GET} 的 SSE 打开请求一律 405，而不是假装支持后挂住客户端。</p>
 *
 * <p>状态码语义：404 未启用 / 401 令牌错误 / 403 Origin 不允许 /
 * 405 请求 SSE 流 / 415 Content-Type 不是 JSON / 400 协议错误 /
 * 202 notification 已接受 / 200 正常响应。</p>
 */
@Slf4j
@RestController
@RequestMapping("${app.mcp.path:/api/mcp}")
@RequiredArgsConstructor
public class McpController {

    private static final String SSE_MEDIA_TYPE = "text/event-stream";
    private static final String PROTOCOL_VERSION_HEADER = "MCP-Protocol-Version";

    private final McpProtocolService protocolService;
    private final McpToolService toolService;
    private final McpProperties properties;
    private final McpOriginPolicy originPolicy;
    private final ObjectMapper objectMapper;

    /**
     * 端点信息 / SSE 探测。
     *
     * <p>单一处理器按 {@code Accept} 分流：请求 SSE → 405（带 Allow: POST），
     * 其余 → 200 信息 JSON。这样客户端能立刻知道「这个端点只收 POST」，
     * 而不是等一个永远不来的事件流。</p>
     */
    @GetMapping
    public ResponseEntity<JsonNode> info(HttpServletRequest request) {
        ResponseEntity<JsonNode> rejection = guard(request);
        if (rejection != null) {
            return rejection;
        }
        if (wantsEventStream(request.getHeader(HttpHeaders.ACCEPT))) {
            // 明确拒绝：本服务端不提供服务端主动推送的 SSE 流。
            return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED)
                    .header(HttpHeaders.ALLOW, "POST")
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(protocolService.error(null, McpProtocolException.INVALID_REQUEST,
                            "SSE response stream is not supported; POST JSON-RPC requests instead"));
        }
        ObjectNode info = objectMapper.createObjectNode();
        info.put("name", properties.getServerName());
        info.put("version", properties.getServerVersion());
        info.put("endpoint", properties.getPath());
        info.put("transport", "streamable-http");
        info.put("protocolVersion", McpProtocolVersions.LATEST);
        info.set("supportedProtocolVersions",
                objectMapper.valueToTree(McpProtocolVersions.SUPPORTED));
        info.put("writeEnabled", properties.isWriteEnabled());
        // 必须与 tools/list 的可见数量一致，否则设置页与客户端会显示两个数字。
        info.put("tools", toolService.listTools().size());
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(info);
    }

    /**
     * JSON-RPC 请求入口。
     *
     * <p>不声明 {@code produces}：声明后 Spring 会拿它跟 {@code Accept} 做匹配，
     * 而 MCP 客户端普遍发 {@code application/json, text/event-stream}，
     * 组合值容易被判成 406。Content-Type 在响应里显式写死。</p>
     *
     * <p>也不声明 {@code consumes}：那样 Content-Type 不匹配会在<b>处理器解析之前</b>
     * 抛 {@code HttpMediaTypeNotSupportedException}，此时还没确定 handler，
     * 按 {@code assignableTypes} 限定的 {@link McpExceptionHandler} 不会生效，
     * 客户端只能拿到一个空体 415。改由消息转换器在解析阶段拒绝，
     * 异常就能落进 MCP 自己的 handler，带上 JSON-RPC 错误体。</p>
     */
    @PostMapping
    public ResponseEntity<JsonNode> handle(@RequestBody(required = false) JsonNode body,
                                           HttpServletRequest request) {
        ResponseEntity<JsonNode> rejection = guard(request);
        if (rejection != null) {
            return rejection;
        }
        ResponseEntity<JsonNode> versionRejection = checkProtocolVersion(request, body);
        if (versionRejection != null) {
            return versionRejection;
        }

        if (body == null || body.isNull() || !(body.isObject() || body.isArray())) {
            // 合法 JSON 但不是 JSON-RPC 信封（如裸字符串 / 数字）也要 400。
            return jsonRpcError(HttpStatus.BAD_REQUEST, McpProtocolException.INVALID_REQUEST,
                    "Invalid Request: body must be a JSON-RPC object or array");
        }

        if (body.isArray()) {
            if (body.isEmpty()) {
                // 规范：空批量数组是非法请求，不是「没有要回的东西」。
                return jsonRpcError(HttpStatus.BAD_REQUEST, McpProtocolException.INVALID_REQUEST,
                        "Invalid Request: batch array must not be empty");
            }
            ArrayNode responses = objectMapper.createArrayNode();
            for (JsonNode item : body) {
                JsonNode response = handleOne(item);
                if (response != null) {
                    responses.add(response);
                }
            }
            if (responses.isEmpty()) {
                // 整批都是 notification：202 空响应体。
                return ResponseEntity.accepted().build();
            }
            return ok(responses);
        }

        JsonNode response = handleOne(body);
        if (response == null) {
            return ResponseEntity.accepted().build();
        }
        return ok(response);
    }

    /**
     * 其余 HTTP 方法（PUT/DELETE/PATCH/HEAD/OPTIONS）统一 405 + JSON-RPC 错误体。
     *
     * <p>必须显式声明而不能依赖框架兜底：只声明 GET/POST 时，
     * {@code HttpRequestMethodNotSupportedException} 在 handler <b>映射阶段</b>抛出，
     * {@code @RestControllerAdvice(assignableTypes = McpController.class)} 够不到它，
     * 会被全局 {@code GlobalExceptionHandler} 接走包成 HTTP 200 + {@code Result}，
     * MCP 客户端无法解析。显式映射后异常不再产生，405 由本方法直接返回。</p>
     */
    @RequestMapping(method = {RequestMethod.PUT, RequestMethod.DELETE, RequestMethod.PATCH,
            RequestMethod.HEAD, RequestMethod.OPTIONS})
    public ResponseEntity<JsonNode> methodNotAllowed(HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED)
                .header(HttpHeaders.ALLOW, "GET, POST")
                .contentType(MediaType.APPLICATION_JSON)
                .body(protocolService.error(null, McpProtocolException.INVALID_REQUEST,
                        "Method Not Allowed: " + request.getMethod()));
    }

    /** 单条消息：先校验信封结构，再交给协议层。 */
    private JsonNode handleOne(JsonNode message) {
        if (message == null || !message.isObject()) {
            return protocolService.error(null, McpProtocolException.INVALID_REQUEST,
                    "Invalid Request: each JSON-RPC message must be an object");
        }
        JsonNode method = message.get("method");
        if (method == null || !method.isTextual() || method.asText().isBlank()) {
            return protocolService.error(message.get("id"), McpProtocolException.INVALID_REQUEST,
                    "Invalid Request: method must be a non-empty string");
        }
        return protocolService.handle(message);
    }

    /** 启用状态 / 令牌 / Origin 三项通用校验，通过时返回 null。 */
    private ResponseEntity<JsonNode> guard(HttpServletRequest request) {
        if (!properties.isEnabled()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).build();
        }
        if (!authorized(request)) {
            // 不回显收到的令牌，避免日志/响应体泄漏。
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .header(HttpHeaders.WWW_AUTHENTICATE, "Bearer realm=\"mcp\"")
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(protocolService.error(null, McpProtocolException.INVALID_REQUEST,
                            "Unauthorized: missing or invalid MCP token"));
        }
        String origin = request.getHeader(HttpHeaders.ORIGIN);
        if (!originPolicy.isAllowed(origin)) {
            log.warn("MCP request rejected by origin policy: {}", origin);
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(protocolService.error(null, McpProtocolException.INVALID_REQUEST,
                            "Forbidden: origin is not allowed"));
        }
        return null;
    }

    /**
     * 校验 {@code MCP-Protocol-Version} 头。
     *
     * <p>缺失 → 按 {@link McpProtocolVersions#LEGACY_DEFAULT} 放行（规范要求）；
     * 存在但不支持 → 400，并在错误信息里列出支持的版本，方便客户端排查。
     * initialize 请求本身不带该头，跳过校验。</p>
     */
    private ResponseEntity<JsonNode> checkProtocolVersion(HttpServletRequest request, JsonNode body) {
        String header = request.getHeader(PROTOCOL_VERSION_HEADER);
        if (header == null || header.isBlank()) {
            return null;
        }
        if (McpProtocolVersions.isSupported(header.trim())) {
            return null;
        }
        if (isInitialize(body)) {
            // initialize 阶段版本还没协商完，头里的值不作为拒绝依据。
            return null;
        }
        return jsonRpcError(HttpStatus.BAD_REQUEST, McpProtocolException.INVALID_REQUEST,
                "Unsupported MCP-Protocol-Version: " + header
                        + "; supported versions: " + McpProtocolVersions.supportedForDisplay());
    }

    private boolean isInitialize(JsonNode body) {
        if (body == null) {
            return false;
        }
        if (body.isObject()) {
            JsonNode method = body.get("method");
            return method != null && "initialize".equals(method.asText());
        }
        if (body.isArray()) {
            for (JsonNode item : body) {
                if (item != null && item.isObject()) {
                    JsonNode method = item.get("method");
                    if (method != null && "initialize".equals(method.asText())) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    /**
     * Accept 是否在请求 SSE 流。
     *
     * <p>只要出现 {@code text/event-stream} 就算，包括
     * {@code application/json, text/event-stream} 这种组合值——GET 场景下
     * 客户端的意图是开流。POST 不走这个判断。</p>
     */
    private boolean wantsEventStream(String accept) {
        if (accept == null || accept.isBlank()) {
            return false;
        }
        return accept.toLowerCase(Locale.ROOT).contains(SSE_MEDIA_TYPE);
    }

    private boolean authorized(HttpServletRequest request) {
        String token = properties.getAuthToken();
        if (token == null || token.isBlank()) {
            return true;
        }
        String headerToken = request.getHeader("X-MCP-Token");
        if (Objects.equals(token, headerToken)) {
            return true;
        }
        String authorization = request.getHeader(HttpHeaders.AUTHORIZATION);
        return authorization != null && authorization.equals("Bearer " + token);
    }

    private ResponseEntity<JsonNode> ok(JsonNode body) {
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(body);
    }

    private ResponseEntity<JsonNode> jsonRpcError(HttpStatus status, int code, String message) {
        return ResponseEntity.status(status)
                .contentType(MediaType.APPLICATION_JSON)
                .body(protocolService.error(null, code, message));
    }
}
