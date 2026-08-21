package com.magicsqlai.pulsar.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.net.http.HttpRequest;
import java.time.Duration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class PulsarConnectionManagerTest {

    private final PulsarConnectionManager manager = new PulsarConnectionManager(new ObjectMapper());

    @Test
    void requestEncodesEveryUserControlledPathSegmentAndUsesBearerPassword() {
        DataSource config = config("https://pulsar.example/base/", "{\"authMode\":\"BEARER\"}");
        config.setPassword("token-value");

        HttpRequest request = manager.request(config, "GET",
                "/admin/v2/persistent/acme/ns one/orders/a%2Fb%3Fposition/subscription/sub%2Frole #1/position/1", null);

        assertEquals(URI.create("https://pulsar.example/base/admin/v2/persistent/acme/ns%20one/orders/a%252Fb%253Fposition/subscription/sub%252Frole%20%231/position/1"),
                request.uri());
        assertEquals("Bearer token-value", request.headers().firstValue("Authorization").orElseThrow());
        assertEquals("application/json", request.headers().firstValue("Accept").orElseThrow());
        assertEquals(Duration.ofMillis(10_000), request.timeout().orElseThrow());
    }

    @Test
    void requestRejectsTraversalSegmentsBeforeBuildingUrl() {
        DataSource config = config("https://pulsar.example", "{}");

        BusinessException error = assertThrows(BusinessException.class,
                () -> manager.request(config, "GET", "/admin/v2/persistent/acme/ns/../topic", null));

        assertTrue(error.getMessage().contains("traversal"));
    }

    @Test
    void settingsRequireAbsoluteHttpAdminUrlAndRejectUnrecognizedAuthMode() {
        DataSource relative = config("/admin", "{}");
        assertThrows(BusinessException.class, () -> manager.settings(relative));

        DataSource invalidAuth = config("https://pulsar.example", "{\"authMode\":\"OAUTH\"}");
        assertThrows(BusinessException.class, () -> manager.settings(invalidAuth));
    }

    @Test
    void basicAuthUsesUsernameAndPasswordAndNoAuthSendsNoAuthorization() {
        DataSource basic = config("https://pulsar.example", "{\"authMode\":\"BASIC\"}");
        basic.setUsername("user");
        basic.setPassword("pass");
        assertEquals("Basic dXNlcjpwYXNz", manager.request(basic, "GET", "/admin/v2/clusters", null)
                .headers().firstValue("Authorization").orElseThrow());

        DataSource none = config("https://pulsar.example", "{\"authMode\":\"NONE\"}");
        assertFalse(manager.request(none, "GET", "/admin/v2/clusters", null)
                .headers().firstValue("Authorization").isPresent());
    }

    @Test
    void settingsBoundResponseAndTimeouts() {
        DataSource config = config("https://pulsar.example", "{\"responseLimit\":1000,\"requestTimeoutMs\":2500}");

        PulsarConnectionManager.Settings settings = manager.settings(config);

        assertEquals(1000, settings.responseLimit());
        assertEquals(Duration.ofMillis(2500), settings.timeout());
    }

    private DataSource config(String url, String properties) {
        DataSource config = new DataSource();
        config.setUrl(url);
        config.setProperties(properties);
        return config;
    }
}
