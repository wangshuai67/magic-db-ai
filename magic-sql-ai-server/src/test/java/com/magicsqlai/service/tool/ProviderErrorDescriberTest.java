package com.magicsqlai.service.tool;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 覆盖供应商错误翻译：状态码提示 + 供应商原话，两者都要出现。
 */
class ProviderErrorDescriberTest {

    @Test
    void unauthorizedNamesTheApiKeyAndKeepsProviderMessage() {
        String detail = ProviderErrorDescriber.describe(401, """
                {"error":{"message":"Authentication Fails, Your api key: **** is invalid","type":"authentication_error"}}
                """);

        // 状态码提示告诉用户该改什么
        assertThat(detail).contains("API Key 无效或已失效（401）");
        // 供应商原话保留，便于区分"key 写错"与"key 被禁用"
        assertThat(detail).contains("Authentication Fails");
    }

    @Test
    void rateLimitMentionsBalance() {
        String detail = ProviderErrorDescriber.describe(429, """
                {"error":{"message":"Insufficient Balance"}}
                """);

        assertThat(detail).contains("429");
        assertThat(detail).contains("余额");
        assertThat(detail).contains("Insufficient Balance");
    }

    @Test
    void notFoundPointsAtBaseUrlAndModelName() {
        String detail = ProviderErrorDescriber.describe(404, """
                {"error":{"message":"Model Not Exist"}}
                """);

        assertThat(detail).contains("404");
        assertThat(detail).contains("模型名");
        assertThat(detail).contains("Model Not Exist");
    }

    @Test
    void serverErrorSuggestsRetry() {
        String detail = ProviderErrorDescriber.describe(503, "");

        assertThat(detail).contains("HTTP 503");
        assertThat(detail).contains("重试");
    }

    @Test
    void blankBodyFallsBackToStatusHintOnly() {
        assertThat(ProviderErrorDescriber.describe(401, null))
                .isEqualTo("API Key 无效或已失效（401），请在设置页重新填写");
    }

    @Test
    void nonJsonBodyIsKeptAsTruncatedText() {
        String detail = ProviderErrorDescriber.describe(502, "<html><body>Bad Gateway</body></html>");

        assertThat(detail).contains("Bad Gateway");
    }

    @Test
    void flatMessageFieldIsAlsoRecognized() {
        // 部分兼容网关不套 error 对象，直接给顶层 message
        String detail = ProviderErrorDescriber.describe(401, "{\"message\":\"token expired\"}");

        assertThat(detail).contains("token expired");
    }

    @Test
    void longBodyIsTruncatedAndCollapsedToOneLine() {
        String detail = ProviderErrorDescriber.describe(400, "x".repeat(500) + "\n\nnoise");

        assertThat(detail).endsWith("…");
        assertThat(detail).doesNotContain("\n");
        assertThat(detail.length()).isLessThan(360);
    }

    @Test
    void apiKeyInBodyIsSanitized() {
        String detail = ProviderErrorDescriber.describe(401,
                "{\"error\":{\"message\":\"bad key\"},\"headers\":{\"Authorization\":\"Bearer sk-secret-value\"}}");

        assertThat(detail).doesNotContain("sk-secret-value");
    }

    @Test
    void unmappedClientErrorStillReportsStatus() {
        assertThat(ProviderErrorDescriber.describe(418, null)).isEqualTo("HTTP 418");
    }
}
