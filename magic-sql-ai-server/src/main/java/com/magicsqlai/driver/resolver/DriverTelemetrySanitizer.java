package com.magicsqlai.driver.resolver;

import java.net.URI;
import java.util.regex.Pattern;

public final class DriverTelemetrySanitizer {

    private static final Pattern URL_USERINFO = Pattern.compile("(?i)(https?://)[^/@\\s]+@");
    private static final Pattern AUTHORIZATION = Pattern.compile(
            "(?i)\\b(Authorization|Proxy-Authorization)\\s*([=:])\\s*(?:Basic|Bearer)?\\s*[^\\s,;]+");
    private static final Pattern BEARER = Pattern.compile("(?i)\\bBearer\\s+[^\\s,;]+");
    private static final Pattern BASIC = Pattern.compile("(?i)\\bBasic\\s+[A-Za-z0-9+/=]+");
    private static final Pattern SECRET_VALUE = Pattern.compile(
            "(?i)\\b(token|password|passwd|pwd|secret|client[_-]?secret|api[_-]?key|access[_-]?token)"
                    + "\\s*([=:])\\s*[^\\s,;&]+");
    private static final Pattern URL_QUERY = Pattern.compile("(?i)(https?://[^\\s?#]+)[?#][^\\s]*");
    private static final Pattern WINDOWS_PATH = Pattern.compile("(?i)(?:file:/+)?[a-z]:[\\\\/][^\\s,;]+");
    private static final Pattern UNIX_PATH = Pattern.compile(
            "(?<![A-Za-z0-9:])/(?:home|users|tmp|var|opt|private|mnt|workspace|root)/[^\\s,;]+");

    private DriverTelemetrySanitizer() {
    }

    public static String safeOrigin(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        if ("repository-v1-cache".equals(raw)) {
            return raw;
        }
        try {
            URI uri = URI.create(raw);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || host == null || host.isBlank()) {
                return "unknown";
            }
            String authorityHost = host.contains(":") ? "[" + host + "]" : host;
            return scheme.toLowerCase() + "://" + authorityHost.toLowerCase()
                    + (uri.getPort() > 0 ? ":" + uri.getPort() : "");
        } catch (RuntimeException ignored) {
            return "unknown";
        }
    }

    public static String safeMessage(String message) {
        if (message == null || message.isBlank()) {
            return message;
        }
        String safe = URL_USERINFO.matcher(message).replaceAll("$1***@");
        safe = URL_QUERY.matcher(safe).replaceAll("$1");
        safe = AUTHORIZATION.matcher(safe).replaceAll("$1$2***");
        safe = BEARER.matcher(safe).replaceAll("Bearer ***");
        safe = BASIC.matcher(safe).replaceAll("Basic ***");
        safe = SECRET_VALUE.matcher(safe).replaceAll("$1$2***");
        safe = WINDOWS_PATH.matcher(safe).replaceAll("[local-path]");
        return UNIX_PATH.matcher(safe).replaceAll("[local-path]");
    }
}
