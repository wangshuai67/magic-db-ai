package com.magicsqlai.config;

import com.magicsqlai.service.NetworkProxyConfigService;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ProxySelector;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * JDK HttpClient 的供应商 Bearer 认证回归测试。
 *
 * <p>JDK 24 之前存在 JDK-8326949：只要 HttpClient 配置了 Authenticator，
 * 用户设置的 Authorization 就可能被删除；目标返回无 WWW-Authenticate 的 401 时，
 * 还会被包装成 IOException。共享 AI 客户端必须避免这两个行为。
 */
@DisplayName("HttpClient 供应商认证兼容性")
class HttpClientConfigProxyAuthTest {

    @Test
    @DisplayName("供应商 Bearer 头完整到达目标服务")
    void preservesBearerAuthorizationHeader() throws Exception {
        AtomicReference<String> authorization = new AtomicReference<>();
        HttpServer server = startServer(200, "OK", authorization);
        try {
            HttpClient client = directClient();
            HttpRequest request = HttpRequest.newBuilder(endpoint(server))
                    .header("Authorization", "Bearer fake-key")
                    .POST(HttpRequest.BodyPublishers.ofString("{}"))
                    .build();

            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());

            assertEquals(200, response.statusCode());
            assertEquals("Bearer fake-key", authorization.get(),
                    "JDK HttpClient 不得移除业务代码设置的供应商 Bearer 头");
        } finally {
            server.stop(0);
        }
    }

    @Test
    @DisplayName("无 WWW-Authenticate 的 401 作为普通 HTTP 响应返回")
    void returnsUnauthorizedResponseWithoutAuthenticationFilterIOException() throws Exception {
        HttpServer server = startServer(401, "{\"error\":\"invalid_api_key\"}", new AtomicReference<>());
        try {
            HttpClient client = directClient();
            HttpRequest request = HttpRequest.newBuilder(endpoint(server))
                    .header("Authorization", "Bearer rejected-key")
                    .POST(HttpRequest.BodyPublishers.ofString("{}"))
                    .build();

            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());

            assertEquals(401, response.statusCode());
            assertTrue(response.body().contains("invalid_api_key"),
                    "应保留供应商原始 401 响应体，而不是抛 WWW-Authenticate I/O error");
        } finally {
            server.stop(0);
        }
    }

    @Test
    @DisplayName("共享 AI HttpClient 不配置全局 Authenticator")
    void sharedClientHasNoAuthenticator() {
        assertTrue(directClient().authenticator().isEmpty(),
                "JDK 17/21 的全局 Authenticator 会删除供应商 Authorization 头");
    }

    private static HttpClient directClient() {
        NetworkProxyConfigService proxyConfig = mock(NetworkProxyConfigService.class);
        when(proxyConfig.dynamicProxySelector()).thenReturn(ProxySelector.of(null));

        @SuppressWarnings("unchecked")
        ObjectProvider<NetworkProxyConfigService> provider = mock(ObjectProvider.class);
        when(provider.getObject()).thenReturn(proxyConfig);
        return new HttpClientConfig(provider).httpClient();
    }

    private static URI endpoint(HttpServer server) {
        return URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/chat");
    }

    private static HttpServer startServer(int status,
                                          String responseBody,
                                          AtomicReference<String> authorization) throws Exception {
        HttpServer server = HttpServer.create(
                new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        byte[] body = responseBody.getBytes(StandardCharsets.UTF_8);
        server.createContext("/chat", exchange -> {
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            exchange.getRequestBody().readAllBytes();
            exchange.sendResponseHeaders(status, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        return server;
    }
}
