package com.magicsqlai.mcp;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.util.List;
import java.util.Locale;

/**
 * Origin 白名单校验。
 *
 * <p>规范要求本地 MCP 服务端校验 {@code Origin} 以防 DNS rebinding。
 * 关键点是<b>解析 host 后精确比较</b>，不能用
 * {@code origin.contains("localhost")}——那样 {@code http://localhost.evil.com}
 * 会被放行。</p>
 *
 * <p>放行策略（本项目以稳定性优先，默认宽松）：</p>
 * <ul>
 *   <li>开关关闭 → 全部放行；</li>
 *   <li>无 {@code Origin} 头 → 放行（Claude Code / Codex CLI 等非浏览器客户端不发该头）；</li>
 *   <li>{@code Origin: null} → 按 {@code allow-null-origin} 放行（Electron {@code file://} 页面发的是字面量 null）；</li>
 *   <li>host 精确等于 localhost / 127.0.0.1 / ::1 → 按 {@code allow-localhost-origins} 放行（不限端口，Vite 端口会变）；</li>
 *   <li>其余按 {@code allowed-origins} 精确匹配。</li>
 * </ul>
 */
@Component
@RequiredArgsConstructor
public class McpOriginPolicy {

    private static final List<String> LOOPBACK_HOSTS = List.of("localhost", "127.0.0.1", "::1", "[::1]");

    private final McpProperties properties;

    /**
     * @param originHeader 原始 {@code Origin} 头，缺失时传 null
     * @return true 表示放行
     */
    public boolean isAllowed(String originHeader) {
        if (!properties.isOriginCheckEnabled()) {
            return true;
        }
        if (originHeader == null || originHeader.isBlank()) {
            // 非浏览器客户端不发 Origin，拒绝会直接打死 Claude Code / Codex CLI。
            return true;
        }
        String origin = originHeader.trim();
        if ("null".equalsIgnoreCase(origin)) {
            return properties.isAllowNullOrigin();
        }
        String host = hostOf(origin);
        if (host == null) {
            // 解析不出 host 的畸形 Origin 一律拒绝，避免绕过。
            return false;
        }
        if (properties.isAllowLocalhostOrigins() && LOOPBACK_HOSTS.contains(host)) {
            return true;
        }
        List<String> allowed = properties.getAllowedOrigins();
        if (allowed == null || allowed.isEmpty()) {
            return false;
        }
        for (String candidate : allowed) {
            if (candidate != null && candidate.trim().equalsIgnoreCase(origin)) {
                return true;
            }
        }
        return false;
    }

    /** 解析 Origin 的 host，小写返回；无法解析或缺失 host 返回 null。 */
    private String hostOf(String origin) {
        try {
            URI uri = URI.create(origin);
            String host = uri.getHost();
            if (host == null || host.isBlank()) {
                return null;
            }
            return host.toLowerCase(Locale.ROOT);
        } catch (RuntimeException e) {
            return null;
        }
    }
}
