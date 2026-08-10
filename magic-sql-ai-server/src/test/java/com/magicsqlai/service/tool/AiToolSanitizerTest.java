package com.magicsqlai.service.tool;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 脱敏收口测试。工具异常信息是唯一会被回传给模型和前端的原始文本，
 * 所以密码 / API Key / token / 连接串都必须在这里被拦掉。
 */
class AiToolSanitizerTest {

    @Test
    void shouldMaskJdbcUrlWithInlineCredentials() {
        String out = AiToolSanitizer.sanitize(
                "Communications link failure jdbc:mysql://192.0.2.1:3306/sales?user=root&password=Sup3rS3cret");

        assertFalse(out.contains("Sup3rS3cret"), out);
        assertFalse(out.contains("jdbc:mysql"), out);
        assertTrue(out.contains("***"), out);
        assertTrue(out.startsWith("Communications link failure"), out);
    }

    @Test
    void shouldMaskMongoConnectionString() {
        String out = AiToolSanitizer.sanitize("auth failed mongodb+srv://admin:p%40ss@cluster0.mongodb.net/db");

        assertFalse(out.contains("p%40ss"), out);
        assertFalse(out.contains("mongodb"), out);
    }

    @Test
    void shouldMaskCredentialKeyValuePairs() {
        String out = AiToolSanitizer.sanitize("config: password=hunter2, apiKey=sk-abc123, secret: 'zzz', pwd=\"q1\"");

        assertFalse(out.contains("hunter2"), out);
        assertFalse(out.contains("sk-abc123"), out);
        assertFalse(out.contains("zzz"), out);
        assertFalse(out.contains("q1"), out);
    }

    @Test
    void shouldMaskBearerTokenValueNotJustTheKeyword() {
        // 回归：CREDENTIAL_KV 若先执行，只会把值组匹配成 "Bearer" 一个词，真正的 token 会漏出去
        String out = AiToolSanitizer.sanitize("HTTP 401 Authorization: Bearer tok_abc.def-123 rejected");

        assertFalse(out.contains("tok_abc.def-123"), out);
        assertTrue(out.contains("***"), out);
        assertTrue(out.contains("rejected"), out);
    }

    @Test
    void shouldMaskApiKeyWithUnderscoreKvForm() {
        // 回归：api_key=sk-xxx 下划线 KV 形式也必须命中 CREDENTIAL_KV
        String out = AiToolSanitizer.sanitize("LLM 401 invalid api_key=sk-xxx123 for tenant");

        assertFalse(out.contains("sk-xxx123"), out);
        assertTrue(out.contains("***"), out);
        assertTrue(out.contains("tenant"), out);
    }

    @Test
    void shouldMaskMixedApiKeyKvAndBearerInSameMessage() {
        // 混合场景：同一条消息里既有 api_key=sk-xxx 又有 Authorization: Bearer sk-xxx，两者都不能漏
        String out = AiToolSanitizer.sanitize(
                "provider error api_key=sk-xxx123, sent Authorization: Bearer sk-yyy456 upstream");

        assertFalse(out.contains("sk-xxx123"), out);
        assertFalse(out.contains("sk-yyy456"), out);
        assertTrue(out.contains("***"), out);
        assertTrue(out.contains("upstream"), out);
    }

    @Test
    void shouldMaskBasicAuthCredentials() {
        String out = AiToolSanitizer.sanitize("proxy denied Authorization: Basic YWRtaW46cGFzcw== upstream");

        assertFalse(out.contains("YWRtaW46cGFzcw=="), out);
        assertTrue(out.contains("upstream"), out);
    }

    @Test
    void shouldMaskOauthClientPrivateKeyAndPassphraseFieldsIncludingJsonKeys() {
        String out = AiToolSanitizer.sanitizeText(
                "{\"access_token\":\"at-123\",\"refresh_token\":\"rt-456\","
                        + "\"client_secret\":\"cs-789\",\"private_key\":\"pk-abc\","
                        + "\"passphrase\":\"open-sesame\"}", 2_000);

        assertFalse(out.contains("at-123"), out);
        assertFalse(out.contains("rt-456"), out);
        assertFalse(out.contains("cs-789"), out);
        assertFalse(out.contains("pk-abc"), out);
        assertFalse(out.contains("open-sesame"), out);
        assertTrue(out.contains("access_token=***"), out);
    }

    @Test
    void shouldMaskUrlUserinfoButKeepUsefulHostAndPath() {
        String out = AiToolSanitizer.sanitizeText(
                "request https://alice:p%40ss@api.example.com/v1/orders failed", 500);

        assertFalse(out.contains("alice"), out);
        assertFalse(out.contains("p%40ss"), out);
        assertTrue(out.contains("https://***:***@api.example.com/v1/orders"), out);
        assertTrue(out.endsWith("failed"), out);
    }

    @Test
    void shouldMaskPemPrivateKeyBlock() {
        String out = AiToolSanitizer.sanitizeText(
                "load -----BEGIN PRIVATE KEY-----\nABCDEF123456\n-----END PRIVATE KEY----- failed", 500);

        assertFalse(out.contains("ABCDEF123456"), out);
        assertFalse(out.contains("BEGIN PRIVATE KEY"), out);
        assertEquals("load *** failed", out);
    }

    @Test
    void shouldRecognizeSensitiveStructuredNamesWithoutHurtingOrdinaryNames() {
        assertTrue(AiToolSanitizer.isSensitiveName("oauth_access_token"));
        assertTrue(AiToolSanitizer.isSensitiveName("refreshTokenValue"));
        assertTrue(AiToolSanitizer.isSensitiveName("client_secret"));
        assertTrue(AiToolSanitizer.isSensitiveName("sshPrivateKey"));
        assertTrue(AiToolSanitizer.isSensitiveName("keyPassphrase"));
        assertFalse(AiToolSanitizer.isSensitiveName("access_count"));
        assertFalse(AiToolSanitizer.isSensitiveName("private_notes"));
        assertFalse(AiToolSanitizer.isSensitiveName("passenger_name"));
    }

    @Test
    void shouldKeepCredentialWordsWhenTheyAreOrdinaryTextNotKeyValuePairs() {
        String text = "access token refresh completed; private key index missing; client secret policy unchanged";

        assertEquals(text, AiToolSanitizer.sanitizeText(text, 500));
    }

    @Test
    void shouldKeepUsefulDiagnosticsIntact() {
        String out = AiToolSanitizer.sanitize("Unknown column 'order_no' in 'field list'");

        assertEquals("Unknown column 'order_no' in 'field list'", out);
    }

    @Test
    void shouldCollapseWhitespaceAndTruncateLongMessages() {
        String out = AiToolSanitizer.sanitize("line1\n\tline2   line3 " + "x".repeat(1_000));

        assertTrue(out.startsWith("line1 line2 line3 "), out);
        assertTrue(out.endsWith("..."), out);
        assertTrue(out.length() <= 503, "长度=" + out.length());
    }

    @Test
    void shouldFallBackWhenMessageIsNullOrBlank() {
        assertEquals("执行失败", AiToolSanitizer.sanitize(null));
        assertEquals("执行失败", AiToolSanitizer.sanitize("   "));
        // 整条消息就是一个连接串时，脱敏后只剩掩码，仍需返回可读文案
        assertEquals("***", AiToolSanitizer.sanitize("jdbc:mysql://h:3306/d?password=p"));
    }
}
