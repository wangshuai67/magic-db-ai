package com.magicsqlai.driver.resolver;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class DriverTelemetrySanitizerTest {

    @Test
    void removesRepositoryAndProxyCredentialsFromPersistedTelemetry() {
        String message = "Authorization: Basic dXNlcjpwYXNz Proxy-Authorization=Bearer proxy-token "
                + "secret=plain client_secret=oauth password=pwd "
                + "https://user:test-fixture@repo.example.invalid/maven?token=query";

        String safe = DriverTelemetrySanitizer.safeMessage(message);

        assertFalse(safe.contains("dXNlcjpwYXNz"));
        assertFalse(safe.contains("proxy-token"));
        assertFalse(safe.contains("plain"));
        assertFalse(safe.contains("oauth"));
        assertFalse(safe.contains("user:test-fixture"));
        assertFalse(safe.contains("token=query"));
        assertTrue(safe.contains("Authorization:***"));
        assertTrue(safe.contains("Proxy-Authorization=***"));
    }

    @Test
    void preservesOnlyTheStableLocalCacheSourceIdentifier() {
        assertEquals("repository-v1-cache", DriverTelemetrySanitizer.safeOrigin("repository-v1-cache"));
        assertEquals("unknown", DriverTelemetrySanitizer.safeOrigin("C:/test-fixture/private.jar"));
        assertEquals("https://repo.example.invalid:8443",
                DriverTelemetrySanitizer.safeOrigin("https://user:secret@repo.example.invalid:8443/path?token=x"));
    }
}
