package com.magicsqlai.service.tool;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * 工具错误信息脱敏。
 *
 * <p>禁止把密码、API Key、Bearer token 或完整连接串通过工具结果回传模型或前端；
 * 底层驱动异常经常把整条 JDBC URL 带进 message，所以统一在此处收口。
 */
public final class AiToolSanitizer {

    private static final Pattern JDBC_URL = Pattern.compile("jdbc:[a-zA-Z0-9+:]*//?[^\\s'\"),;]*");
    private static final Pattern MONGO_URL = Pattern.compile("mongodb(\\+srv)?://[^\\s'\"),;]*");
    /** 保留 scheme/host，仅遮蔽标准 URL userinfo 中的用户名和口令。 */
    private static final Pattern URL_USERINFO = Pattern.compile(
            "(?i)\\b([a-z][a-z0-9+.-]*://)([^\\s/@:]+):([^\\s/@]+)@");
    private static final Pattern PEM_PRIVATE_KEY = Pattern.compile(
            "(?is)-----BEGIN(?: [A-Z0-9]+)? PRIVATE KEY-----.*?-----END(?: [A-Z0-9]+)? PRIVATE KEY-----");
    private static final Pattern CREDENTIAL_KV = Pattern.compile(
            "(?i)([\"']?)(\\b(?:password|passwd|pwd|passphrase|secret|client[-_]?secret|api[-_]?key|"
                    + "access[-_]?token|refresh[-_]?token|token|private[-_]?key|authorization)\\b)\\1"
                    + "\\s*[=:]\\s*(\"[^\"]*\"|'[^']*'|[^\\s,;&)]*)");
    /**
     * HTTP 认证方案 + 凭据。必须在 {@link #CREDENTIAL_KV} 之前执行：
     * 否则 {@code Authorization: Bearer xxx} 会被前者把值组匹配成 "Bearer" 一个词，真正的 token 反而漏出去。
     */
    private static final Pattern AUTH_SCHEME = Pattern.compile(
            "(?i)\\b(bearer|basic)\\s+[A-Za-z0-9._\\-+/=]+");
    private static final Pattern NAKED_API_KEY = Pattern.compile("(?i)\\bsk-[a-z0-9_-]{8,}\\b");
    private static final Pattern SENSITIVE_NAME_SEPARATOR = Pattern.compile("[^a-z0-9]");
    private static final String MASK = "***";
    private static final int MAX_MESSAGE_CHARS = 500;

    private AiToolSanitizer() {
    }

    /**
     * 脱敏并截断异常信息。
     *
     * @param message 原始信息，可为 null
     * @return 可安全回传的信息，null/空时返回兜底文案
     */
    public static String sanitize(String message) {
        String result = sanitizeText(message, MAX_MESSAGE_CHARS);
        return result == null || result.isBlank() ? "执行失败" : result;
    }

    /** 对 prompt、summary 与结构化值脱敏，并按调用方场景独立限长。 */
    public static String sanitizeText(String text, int maxChars) {
        if (text == null || text.isBlank()) {
            return text;
        }
        String result = PEM_PRIVATE_KEY.matcher(text).replaceAll(MASK);
        result = JDBC_URL.matcher(result).replaceAll(MASK);
        result = MONGO_URL.matcher(result).replaceAll(MASK);
        result = URL_USERINFO.matcher(result).replaceAll("$1***:***@");
        result = AUTH_SCHEME.matcher(result).replaceAll("$1 " + MASK);
        result = CREDENTIAL_KV.matcher(result).replaceAll("$2=" + MASK);
        result = NAKED_API_KEY.matcher(result).replaceAll(MASK);
        result = result.replaceAll("\\s+", " ").trim();
        int limit = Math.max(1, maxChars);
        return result.length() > limit ? result.substring(0, limit) + "..." : result;
    }

    /**
     * 识别密码、token、API Key 等列名的别名和组合名，例如 user_password、apiKeyValue。
     */
    public static boolean isSensitiveName(String name) {
        if (name == null || name.isBlank()) {
            return false;
        }
        String normalized = SENSITIVE_NAME_SEPARATOR.matcher(name.toLowerCase(Locale.ROOT)).replaceAll("");
        return normalized.contains("password")
                || normalized.contains("passwd")
                || normalized.contains("pwd")
                || normalized.contains("passphrase")
                || normalized.contains("secret")
                || normalized.contains("apikey")
                || normalized.contains("token")
                || normalized.contains("authorization")
                || normalized.contains("credential")
                || normalized.contains("privatekey");
    }
}
