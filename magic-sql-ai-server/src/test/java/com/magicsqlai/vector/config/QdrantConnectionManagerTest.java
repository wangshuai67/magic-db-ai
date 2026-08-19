package com.magicsqlai.vector.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import org.junit.jupiter.api.Test;

import java.net.http.HttpRequest;

import static org.junit.jupiter.api.Assertions.*;

/**
 * QdrantConnectionManager 纯单元测试：鉴权头构造、base URL 拼装、超时与路径校验。
 * 不发起真实网络请求。
 */
class QdrantConnectionManagerTest {

    private final QdrantConnectionManager manager = new QdrantConnectionManager(new ObjectMapper());

    private DataSource config(String host, Integer port, String password, String properties) {
        DataSource config = new DataSource();
        config.setDbType("QDRANT");
        config.setHost(host);
        config.setPort(port);
        config.setPassword(password);
        config.setProperties(properties);
        return config;
    }

    @Test
    void apiKeyHeaderComesFromPasswordField() {
        HttpRequest withKey = manager.request(config("127.0.0.1", 6333, "secret-key", null),
                "GET", "/collections", null);
        assertEquals("secret-key", withKey.headers().firstValue("api-key").orElse(null));

        HttpRequest withoutKey = manager.request(config("127.0.0.1", 6333, null, null),
                "GET", "/collections", null);
        assertTrue(withoutKey.headers().firstValue("api-key").isEmpty());

        HttpRequest blankKey = manager.request(config("127.0.0.1", 6333, "  ", null),
                "GET", "/collections", null);
        assertTrue(blankKey.headers().firstValue("api-key").isEmpty());
    }

    @Test
    void baseUrlUsesDefaultPort6333AndHttpScheme() {
        HttpRequest request = manager.request(config("qdrant.local", null, null, null),
                "GET", "/collections", null);
        assertEquals("http://qdrant.local:6333/collections", request.uri().toString());
    }

    @Test
    void sslPropertySwitchesToHttps() {
        HttpRequest request = manager.request(
                config("cloud.qdrant.io", 6333, null, "{\"ssl\":true}"),
                "GET", "/collections", null);
        assertEquals("https://cloud.qdrant.io:6333/collections", request.uri().toString());
    }

    @Test
    void queryTimeoutFollowsPulsarConventionAndIsConfigurable() {
        assertEquals(10_000,
                manager.settings(config("h", 6333, null, null)).timeout().toMillis());
        assertEquals(5_000,
                manager.settings(config("h", 6333, null, "{\"requestTimeoutMs\":5000}")).timeout().toMillis());
        assertThrows(BusinessException.class, () -> manager.settings(
                config("h", 6333, null, "{\"requestTimeoutMs\":999999}")));
    }

    @Test
    void pathMustBeRelativeToBaseUrl() {
        assertThrows(BusinessException.class, () ->
                manager.request(config("h", 6333, null, null), "GET", "collections", null));
        assertThrows(BusinessException.class, () ->
                manager.request(config("h", 6333, null, null), "GET", "http://evil/x", null));
    }

    @Test
    void missingHostIsRejected() {
        assertThrows(BusinessException.class, () ->
                manager.request(config(" ", 6333, null, null), "GET", "/collections", null));
    }
}
