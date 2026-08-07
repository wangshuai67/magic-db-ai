package com.magicsqlai.config.interceptor;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.entity.AuditLog;
import com.magicsqlai.service.AuditLogService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import java.time.LocalDateTime;
import java.util.Map;
import java.util.Set;

@Slf4j
@Component
@RequiredArgsConstructor
public class AuditLogInterceptor implements HandlerInterceptor {

    private static final String START_TIME_ATTR = "AUDIT_START_TIME";
    private static final Set<String> EXCLUDE_PATHS = Set.of(
            "/api/audit/query", "/api/audit/count", "/api/audit/delete",
            "/api/ai/metrics", "/api/system/logs", "/api/settings"
    );

    private final AuditLogService auditLogService;
    private final ObjectMapper objectMapper;

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        request.setAttribute(START_TIME_ATTR, System.currentTimeMillis());
        return true;
    }

    @Override
    public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler, Exception ex) {
        String path = request.getRequestURI();
        if (EXCLUDE_PATHS.contains(path) || !path.startsWith("/api/")) {
            return;
        }

        Long start = (Long) request.getAttribute(START_TIME_ATTR);
        long elapsed = start != null ? System.currentTimeMillis() - start : 0;

        try {
            AuditLog audit = new AuditLog();
            audit.setUserId(0L);
            audit.setUsername("anonymous");
            audit.setOperation(resolveOperation(request.getMethod(), path));
            audit.setResourceType(resolveResourceType(path));
            audit.setResourceId(path);
            audit.setStatus(ex == null && response.getStatus() < 400 ? "SUCCESS" : "FAILURE");
            audit.setErrorMsg(ex != null ? ex.getMessage() : null);
            audit.setDurationMs((int) elapsed);
            audit.setClientIp(getClientIp(request));
            audit.setUserAgent(request.getHeader("User-Agent"));
            audit.setCreateTime(LocalDateTime.now());

            // 提取参数摘要
            try {
                Map<String, String[]> paramMap = request.getParameterMap();
                if (!paramMap.isEmpty()) {
                    audit.setDetail(objectMapper.writeValueAsString(
                            paramMap.keySet().stream().limit(10).toList()));
                }
            } catch (Exception ignored) {}

            auditLogService.save(audit);
        } catch (Exception e) {
            log.warn("Audit log write failed: {}", e.getMessage());
        }
    }

    private String resolveOperation(String httpMethod, String path) {
        String lower = path.toLowerCase();
        if (lower.contains("/delete") || lower.contains("/drop") || lower.contains("/remove")) return "DELETE";
        if (lower.contains("/create") || lower.contains("/save") || lower.contains("/add") || lower.contains("/insert")) return "CREATE";
        if (lower.contains("/update") || lower.contains("/edit") || lower.contains("/modify")) return "UPDATE";
        if (lower.contains("/execute") || lower.contains("/run") || lower.contains("/perform")) return "EXECUTE";
        if (lower.contains("/export") || lower.contains("/download")) return "EXPORT";
        if (lower.contains("/import") || lower.contains("/upload")) return "IMPORT";
        if ("GET".equals(httpMethod)) return "QUERY";
        return "ACTION";
    }

    private String resolveResourceType(String path) {
        String lower = path.toLowerCase();
        if (lower.contains("/datasource") || lower.contains("/connection")) return "DATASOURCE";
        if (lower.contains("/database")) return "DATABASE";
        if (lower.contains("/table") || lower.contains("/metadata")) return "TABLE";
        if (lower.contains("/sql") || lower.contains("/query") || lower.contains("/executor")) return "SQL";
        if (lower.contains("/setting") || lower.contains("/config")) return "SETTING";
        if (lower.contains("/tool") || lower.contains("/sync") || lower.contains("/compare") || lower.contains("/transfer")) return "TOOL";
        if (lower.contains("/ai") || lower.contains("/provider")) return "AI";
        if (lower.contains("/user") || lower.contains("/account")) return "USER";
        return "SYSTEM";
    }

    private String getClientIp(HttpServletRequest request) {
        String ip = request.getHeader("X-Forwarded-For");
        if (ip == null || ip.isBlank()) ip = request.getHeader("X-Real-IP");
        if (ip == null || ip.isBlank()) ip = request.getRemoteAddr();
        return ip.split(",")[0].trim();
    }
}
