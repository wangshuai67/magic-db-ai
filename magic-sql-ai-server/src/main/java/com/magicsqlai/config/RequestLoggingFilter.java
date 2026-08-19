package com.magicsqlai.config;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.util.ContentCachingRequestWrapper;
import org.springframework.web.util.ContentCachingResponseWrapper;

import java.io.IOException;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Component
@Order(2)  // Run after TraceIdFilter so the trace id is already available in MDC.
public class RequestLoggingFilter implements Filter {

    private static final Logger log = LoggerFactory.getLogger("REQUEST");
    // Bound request and response logs to avoid oversized log entries.
    private static final int MAX_BODY_LOG = 2000;
    private static final String REDACTED = "***REDACTED***";
    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();
    private static final Set<String> SENSITIVE_KEY_SUFFIXES = Set.of(
            "password", "passwd", "pwd", "apikey", "token", "secret",
            "authorization", "credential", "passphrase"
    );
    private static final Pattern FLAT_SENSITIVE_VALUE = Pattern.compile(
            "(?i)(\\\"?(?:password|passwd|pwd|passphrase|api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|client[_-]?secret|authorization|credential)\\\"?\\s*[:=]\\s*)"
                    + "(\\\"[^\\\"]*\\\"|'[^']*'|[^,&\\s}]+)"
    );

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {

        HttpServletRequest request = (HttpServletRequest) req;
        HttpServletResponse response = (HttpServletResponse) res;

        String path = request.getRequestURI();
        String method = request.getMethod();
        String normalizedPath = path;
        String contextPath = request.getContextPath();
        if (contextPath != null && !contextPath.isEmpty() && normalizedPath.startsWith(contextPath)) {
            normalizedPath = normalizedPath.substring(contextPath.length());
        }
        while (normalizedPath.length() > 1 && normalizedPath.endsWith("/")) {
            normalizedPath = normalizedPath.substring(0, normalizedPath.length() - 1);
        }

        // Do not wrap SSE responses because buffering would break streaming output.
        boolean isSse = path.contains("/stream")
                || "/api/kafka/consume".equals(normalizedPath)
                || ("POST".equalsIgnoreCase(method) && "/api/ai/agent/runs".equals(normalizedPath));

        ContentCachingRequestWrapper wrappedReq = new ContentCachingRequestWrapper(request);
        ContentCachingResponseWrapper wrappedRes = isSse ? null
                : new ContentCachingResponseWrapper(response);

        long start = System.currentTimeMillis();
        try {
            chain.doFilter(wrappedReq, isSse ? response : wrappedRes);
        } finally {
            long ms = System.currentTimeMillis() - start;

            String sanitizedQuery = sanitizeQueryString(request.getQueryString());
            String query = sanitizedQuery.isEmpty() ? "" : "?" + sanitizedQuery;
            String reqBody = shouldSuppressRequestBody(path, method)
                    ? "{\"body\":\"***REDACTED***\"}"
                    : truncateForLog(sanitizeForLog(
                            new String(wrappedReq.getContentAsByteArray(), StandardCharsets.UTF_8).trim()));

            String resBody = "";
            int status = response.getStatus();
            if (!isSse && wrappedRes != null) {
                byte[] bytes = wrappedRes.getContentAsByteArray();
                resBody = shouldSuppressResponseBody(path)
                        ? "{\"body\":\"***REDACTED***\"}"
                        : truncateForLog(sanitizeForLog(
                                new String(bytes, StandardCharsets.UTF_8)));
                wrappedRes.copyBodyToResponse();
                status = wrappedRes.getStatus();
            }

            String traceId = MDC.get("traceId");
            String traceIdPart = (traceId != null && !traceId.isEmpty()) ? " | traceId=" + traceId : "";

            if (reqBody.isEmpty()) {
                log.info(">>> {} {}{} | {}ms | status={}{}", method, path, query, ms, status, traceIdPart);
            } else {
                log.info(">>> {} {}{} | {}ms | status={} | req={}{}", method, path, query, ms, status, reqBody, traceIdPart);
            }
            if (!resBody.isEmpty()) {
                log.debug("<<< {} {} | res={}{}", method, path, resBody, traceIdPart);
            }
        }
    }

    static boolean shouldSuppressRequestBody(String path, String method) {
        return shouldSuppressResponseBody(path)
                && method != null
                && !"GET".equalsIgnoreCase(method);
    }

    static boolean shouldSuppressResponseBody(String path) {
        return path != null && (path.startsWith("/api/metadata/routine-source")
                || path.startsWith("/api/datasource/backup"));
    }

    static String sanitizeForLog(String content) {
        if (content == null || content.isBlank()) {
            return "";
        }
        String trimmed = content.trim();
        try {
            JsonNode root = OBJECT_MAPPER.readTree(trimmed);
            if (root != null) {
                redactJson(root);
                return OBJECT_MAPPER.writeValueAsString(root);
            }
        } catch (Exception ignored) {
            // Non-JSON bodies use conservative key/value redaction below.
        }
        Matcher matcher = FLAT_SENSITIVE_VALUE.matcher(trimmed);
        return matcher.replaceAll("$1\"" + REDACTED + "\"");
    }

    static String sanitizeQueryString(String queryString) {
        if (queryString == null || queryString.isBlank()) {
            return "";
        }
        return Stream.of(queryString.split("&", -1))
                .map(part -> {
                    int separator = part.indexOf('=');
                    String rawKey = separator >= 0 ? part.substring(0, separator) : part;
                    String decodedKey;
                    try {
                        decodedKey = URLDecoder.decode(rawKey, StandardCharsets.UTF_8);
                    } catch (IllegalArgumentException ignored) {
                        decodedKey = rawKey;
                    }
                    if (!isSensitiveKey(decodedKey)) {
                        return part;
                    }
                    return rawKey + "=" + REDACTED;
                })
                .collect(Collectors.joining("&"));
    }

    static String truncateForLog(String content) {
        if (content == null || content.isEmpty()) {
            return "";
        }
        return content.length() > MAX_BODY_LOG
                ? content.substring(0, MAX_BODY_LOG) + "...[truncated]"
                : content;
    }

    private static void redactJson(JsonNode node) {
        if (node instanceof ObjectNode objectNode) {
            Iterator<Map.Entry<String, JsonNode>> fields = objectNode.fields();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> field = fields.next();
                if (isSensitiveKey(field.getKey())) {
                    objectNode.put(field.getKey(), REDACTED);
                } else {
                    redactJson(field.getValue());
                }
            }
        } else if (node.isArray()) {
            node.forEach(RequestLoggingFilter::redactJson);
        }
    }

    private static boolean isSensitiveKey(String key) {
        if (key == null) {
            return false;
        }
        String normalized = key.toLowerCase().replaceAll("[^a-z0-9]", "");
        return SENSITIVE_KEY_SUFFIXES.stream().anyMatch(normalized::endsWith);
    }
}
