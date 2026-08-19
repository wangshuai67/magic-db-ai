package com.magicsqlai.config;

import jakarta.servlet.http.HttpServletResponse;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.util.ContentCachingResponseWrapper;

import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

class RequestLoggingFilterTest {

    @Test
    void jsonBodyRedactsNestedSensitiveValuesWithoutDroppingSafeFields() {
        String input = "{\"providerName\":\"demo\",\"apiKey\":\"sensitive-value\","
                + "\"nested\":{\"databasePassword\":\"db-value\",\"access_token\":\"token-value\"}}";

        String sanitized = RequestLoggingFilter.sanitizeForLog(input);

        assertTrue(sanitized.contains("\"providerName\":\"demo\""));
        assertFalse(sanitized.contains("sensitive-value"));
        assertFalse(sanitized.contains("db-value"));
        assertFalse(sanitized.contains("token-value"));
        assertEquals(3, countOccurrences(sanitized, "***REDACTED***"));
    }

    @Test
    void jsonArrayAndResponsePayloadAreRedactedRecursively() {
        String sanitized = RequestLoggingFilter.sanitizeForLog(
                "[{\"id\":1,\"clientSecret\":\"client-value\"},{\"refreshToken\":\"refresh-value\"}]");

        assertFalse(sanitized.contains("client-value"));
        assertFalse(sanitized.contains("refresh-value"));
        assertTrue(sanitized.contains("\"id\":1"));
    }

    @Test
    void queryStringRedactsEncodedAndPlainSensitiveParameters() {
        String sanitized = RequestLoggingFilter.sanitizeQueryString(
                "page=1&password=db-value&access%5Ftoken=token-value&name=test");

        assertEquals("page=1&password=***REDACTED***&access%5Ftoken=***REDACTED***&name=test", sanitized);
    }

    @Test
    void malformedJsonAndFormContentUseFallbackRedaction() {
        String sanitized = RequestLoggingFilter.sanitizeForLog(
                "apiKey=key-value&password=pwd-value&safe=value");

        assertFalse(sanitized.contains("key-value"));
        assertFalse(sanitized.contains("pwd-value"));
        assertTrue(sanitized.contains("safe=value"));
    }

    @Test
    void routineSourceRequestBodyIsNeverLogged() {
        assertTrue(RequestLoggingFilter.shouldSuppressRequestBody("/api/metadata/routine-source", "PUT"));
        assertTrue(RequestLoggingFilter.shouldSuppressRequestBody("/api/metadata/routine-source/preview", "POST"));
        assertFalse(RequestLoggingFilter.shouldSuppressRequestBody("/api/metadata/routine-source", "GET"));
        assertFalse(RequestLoggingFilter.shouldSuppressRequestBody("/api/metadata/objects", "POST"));
        assertTrue(RequestLoggingFilter.shouldSuppressResponseBody("/api/metadata/routine-source"));
        assertTrue(RequestLoggingFilter.shouldSuppressResponseBody("/api/metadata/routine-source/preview"));
        assertFalse(RequestLoggingFilter.shouldSuppressResponseBody("/api/metadata/objects"));
    }

    @Test
    void connectionBackupBodiesAreNeverLogged() {
        assertTrue(RequestLoggingFilter.shouldSuppressRequestBody("/api/datasource/backup/export", "POST"));
        assertTrue(RequestLoggingFilter.shouldSuppressRequestBody("/api/datasource/backup/inspect", "POST"));
        assertTrue(RequestLoggingFilter.shouldSuppressRequestBody("/api/datasource/backup/restore", "POST"));
        assertTrue(RequestLoggingFilter.shouldSuppressResponseBody("/api/datasource/backup/export"));
        assertTrue(RequestLoggingFilter.shouldSuppressResponseBody("/api/datasource/backup/inspect"));
        assertTrue(RequestLoggingFilter.shouldSuppressResponseBody("/api/datasource/backup/restore"));
        assertFalse(RequestLoggingFilter.shouldSuppressResponseBody("/api/datasource/list"));
        assertFalse(RequestLoggingFilter.shouldSuppressRequestBody("/api/datasource/list", "POST"));
    }

    @Test
    void passphraseValuesAreRedactedInJsonAndFlatContent() {
        String json = RequestLoggingFilter.sanitizeForLog(
                "{\"passphrase\":\"backup-secret\",\"sshPassphrase\":\"key-secret\",\"name\":\"orders\"}");
        assertFalse(json.contains("backup-secret"));
        assertFalse(json.contains("key-secret"));
        assertTrue(json.contains("\"name\":\"orders\""));

        String flat = RequestLoggingFilter.sanitizeForLog("passphrase=p1&safe=value");
        assertFalse(flat.contains("p1"));
        assertTrue(flat.contains("safe=value"));

        String query = RequestLoggingFilter.sanitizeQueryString("passphrase=q1&name=test");
        assertEquals("passphrase=***REDACTED***&name=test", query);
    }

    @Test
    void requestAndResponseBodiesAreBounded() {
        String sanitized = RequestLoggingFilter.truncateForLog("x".repeat(2500));

        assertEquals(2014, sanitized.length());
        assertTrue(sanitized.endsWith("...[truncated]"));
    }

    @Test
    void agentRunPostKeepsResponseUnwrappedForAsyncSseWrites() throws Exception {
        assertStreamingResponse("POST", "/api/ai/agent/runs", "");
    }

    @Test
    void agentRunPostNormalizesContextPathAndTrailingSlash() throws Exception {
        assertStreamingResponse("POST", "/magicdb/api/ai/agent/runs/", "/magicdb");
    }

    @Test
    void ordinaryPostStillCachesAndCopiesResponseBody() throws Exception {
        assertCachedResponse("POST", "/api/ai/generate");
    }

    @Test
    void agentDeleteAndCapabilitiesStillUseNormalJsonResponseHandling() throws Exception {
        assertCachedResponse("DELETE", "/api/ai/agent/runs/run-123");
        assertCachedResponse("GET", "/api/ai/agent/capabilities");
    }

    @Test
    void legacyStreamEndpointKeepsResponseUnwrapped() throws Exception {
        assertStreamingResponse("POST", "/api/ai/chat/stream", "");
    }

    @Test
    void kafkaConsumeKeepsResponseUnwrappedForRealtimeSseWrites() throws Exception {
        assertStreamingResponse("GET", "/api/kafka/consume", "");
    }

    @Test
    void kafkaConsumeNormalizesContextPathAndTrailingSlash() throws Exception {
        assertStreamingResponse("GET", "/magicdb/api/kafka/consume/", "/magicdb");
    }

    private static void assertStreamingResponse(String method, String requestUri, String contextPath) throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest(method, requestUri);
        request.setContextPath(contextPath);
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicReference<HttpServletResponse> chainResponse = new AtomicReference<>();

        new RequestLoggingFilter().doFilter(request, response,
                (chainRequest, passedResponse) -> chainResponse.set((HttpServletResponse) passedResponse));

        assertSame(response, chainResponse.get());
        chainResponse.get().getOutputStream().write("data: event\n\n".getBytes(StandardCharsets.UTF_8));
        chainResponse.get().flushBuffer();
        assertEquals("data: event\n\n", response.getContentAsString(StandardCharsets.UTF_8));
    }

    private static void assertCachedResponse(String method, String requestUri) throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest(method, requestUri);
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicReference<HttpServletResponse> chainResponse = new AtomicReference<>();

        new RequestLoggingFilter().doFilter(request, response, (chainRequest, passedResponse) -> {
            HttpServletResponse cachedResponse = (HttpServletResponse) passedResponse;
            chainResponse.set(cachedResponse);
            assertInstanceOf(ContentCachingResponseWrapper.class, cachedResponse);
            cachedResponse.getOutputStream().write("{\"ok\":true}".getBytes(StandardCharsets.UTF_8));
            assertEquals(0, response.getContentAsByteArray().length);
        });

        assertInstanceOf(ContentCachingResponseWrapper.class, chainResponse.get());
        assertEquals("{\"ok\":true}", response.getContentAsString(StandardCharsets.UTF_8));
    }

    private static int countOccurrences(String text, String token) {
        int count = 0;
        int from = 0;
        while ((from = text.indexOf(token, from)) >= 0) {
            count++;
            from += token.length();
        }
        return count;
    }
}
