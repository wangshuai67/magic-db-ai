package com.magicsqlai.service.tool;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * 把 AI 供应商返回的 HTTP 错误翻译成可执行的说明。
 *
 * <p>存在的理由是一次真实误诊：DeepSeek 的 401 不带 {@code WWW-Authenticate} 头，
 * 当 {@code HttpClient} 注册了 {@link java.net.Authenticator} 时（JDK-8326949），
 * JDK 会在读响应体之前就抛 {@code IOException}，Spring 再包成
 * {@code "I/O error on POST request ... WWW-Authenticate header missing"}——
 * 一个配置问题被伪装成网络问题，供应商写在响应体里的真正原因从未被读取。
 * Authenticator 已移除，但只透 {@code e.getMessage()} 仍然读不出原因，故集中在此翻译。
 */
public final class ProviderErrorDescriber {

    /** ObjectMapper 线程安全，错误体解析复用一个实例即可。 */
    private static final ObjectMapper MAPPER = new ObjectMapper();

    /** 错误体可能很长（网关 HTML），截断后再进日志与 UI。 */
    private static final int MAX_MESSAGE_LENGTH = 300;

    private ProviderErrorDescriber() {
    }

    /**
     * 状态码给出"该改什么"，响应体里的 message 给出供应商原话，两者都保留。
     *
     * @param status       供应商响应状态码
     * @param responseBody 供应商响应体，可为 null
     * @return 面向用户的失败说明，不含密钥等敏感信息
     */
    public static String describe(int status, String responseBody) {
        String hint = switch (status) {
            case 401 -> "API Key 无效或已失效（401），请在设置页重新填写";
            case 403 -> "API Key 无权访问该模型（403），请检查账号权限或实名认证";
            case 404 -> "接口或模型不存在（404），请检查 Base URL 与模型名";
            case 429 -> "触发限流或余额不足（429），请检查账户余额与调用频率";
            default -> status >= 500
                    ? "供应商服务异常（HTTP " + status + "），可稍后重试"
                    : "HTTP " + status;
        };
        String providerMessage = extractProviderMessage(responseBody);
        return providerMessage == null ? hint : hint + "；供应商返回：" + providerMessage;
    }

    /**
     * 取 OpenAI 兼容错误体里的 {@code error.message}（缺失时退回截断原文）。
     */
    private static String extractProviderMessage(String responseBody) {
        if (responseBody == null || responseBody.isBlank()) {
            return null;
        }
        // 错误体可能夹带 provider 回显的请求头，与调用路径同口径脱敏
        String sanitized = AiToolSanitizer.sanitize(responseBody);
        try {
            JsonNode root = MAPPER.readTree(sanitized);
            JsonNode error = root.get("error");
            JsonNode message = error != null ? error.get("message") : root.get("message");
            if (message != null && message.isTextual() && !message.asText().isBlank()) {
                return truncate(message.asText());
            }
        } catch (Exception ignored) {
            // 非 JSON 错误体（网关 HTML 等）直接截断原文
        }
        return truncate(sanitized);
    }

    private static String truncate(String text) {
        String oneLine = text.replaceAll("\\s+", " ").trim();
        return oneLine.length() <= MAX_MESSAGE_LENGTH
                ? oneLine
                : oneLine.substring(0, MAX_MESSAGE_LENGTH) + "…";
    }
}
