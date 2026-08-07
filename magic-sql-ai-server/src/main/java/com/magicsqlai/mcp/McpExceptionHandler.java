package com.magicsqlai.mcp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/**
 * 仅作用于 {@link McpController} 的异常处理。
 *
 * <p>必要性：全局 {@code GlobalExceptionHandler} 把所有异常包成
 * {@code Result} 并返回 HTTP 200。MCP 客户端拿到 200 + 非 JSON-RPC 体
 * 会解析失败并中断会话，所以这里要抢在全局处理器之前，
 * 把异常翻译成「正确的 HTTP 状态码 + JSON-RPC error 体」。</p>
 *
 * <p>{@code @Order(HIGHEST_PRECEDENCE)}：{@code assignableTypes} 已限定只处理
 * McpController，加序号是为了确定性——同类型异常不会被全局处理器抢先。</p>
 *
 * <p>只依赖 {@code ObjectMapper}，不依赖 {@link McpProtocolService}：
 * {@code @WebMvcTest} 切片会加载所有 {@code @ControllerAdvice} 但不加载
 * {@code @Service}，若在此注入 Service，全项目的 WebMvcTest 都会因缺 bean 启动失败。</p>
 */
@Slf4j
@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(assignableTypes = McpController.class)
@RequiredArgsConstructor
public class McpExceptionHandler {

    private final ObjectMapper objectMapper;

    /** 请求体不是合法 JSON → -32700 Parse error + 400。 */
    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<JsonNode> handleUnreadable(HttpMessageNotReadableException e) {
        log.warn("MCP request body unreadable: {}", e.getMostSpecificCause().getMessage());
        return body(HttpStatus.BAD_REQUEST, McpProtocolException.PARSE_ERROR,
                "Parse error: request body is not valid JSON");
    }

    /** Content-Type 不是 application/json → 415。 */
    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    public ResponseEntity<JsonNode> handleUnsupportedMediaType(HttpMediaTypeNotSupportedException e) {
        return body(HttpStatus.UNSUPPORTED_MEDIA_TYPE, McpProtocolException.INVALID_REQUEST,
                "Unsupported Media Type: use Content-Type: application/json");
    }

    /** DELETE / PUT 等未实现的方法 → 405，并告知可用方法。 */
    @ExceptionHandler(HttpRequestMethodNotSupportedException.class)
    public ResponseEntity<JsonNode> handleMethodNotSupported(HttpRequestMethodNotSupportedException e) {
        return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED)
                .header(HttpHeaders.ALLOW, "GET, POST")
                .contentType(MediaType.APPLICATION_JSON)
                .body(McpJsonRpc.error(objectMapper, null, McpProtocolException.INVALID_REQUEST,
                        "Method Not Allowed: " + e.getMethod()));
    }

    /** 兜底：任何未预期异常 → -32603 + 500，不泄漏堆栈到响应体。 */
    @ExceptionHandler(Exception.class)
    public ResponseEntity<JsonNode> handleUnexpected(Exception e) {
        log.error("MCP request failed unexpectedly: {}", e.toString(), e);
        return body(HttpStatus.INTERNAL_SERVER_ERROR, McpProtocolException.INTERNAL_ERROR,
                "Internal error while handling MCP request");
    }

    private ResponseEntity<JsonNode> body(HttpStatus status, int code, String message) {
        return ResponseEntity.status(status)
                .contentType(MediaType.APPLICATION_JSON)
                .body(McpJsonRpc.error(objectMapper, null, code, message));
    }
}
