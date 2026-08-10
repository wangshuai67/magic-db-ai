package com.magicsqlai.config;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestTemplate;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * RestTemplate 必须与流式调用共用同一套代理配置。
 *
 * <p>改动前 RestTemplate 用默认的 HttpURLConnection 工厂，完全不过代理：同一个 AI 供应商，
 * 流式请求走代理、非流式请求直连。这里用一个计数用的假代理证明请求真的落在代理上。
 */
@DisplayName("RestTemplate 代理接线")
class RestClientConfigProxyTest {

    @Test
    @DisplayName("RestTemplate 的请求确实经过 HttpClient 上配置的代理")
    void restTemplateGoesThroughProxy() throws Exception {
        AtomicInteger proxyHits = new AtomicInteger();
        try (ServerSocket proxy = startCountingProxy(proxyHits)) {
            HttpClient httpClient = HttpClient.newBuilder()
                    .proxy(fixedProxy(proxy.getLocalPort()))
                    .build();
            RestTemplate restTemplate = new RestClientConfig()
                    .restTemplate(new RestTemplateBuilder(), properties(5), httpClient);

            String body = restTemplate.getForObject("http://target.invalid/ping", String.class);

            assertEquals("OK-VIA-PROXY", body == null ? null : body.trim());
            assertEquals(1, proxyHits.get(), "请求必须落在代理上，而不是直连目标");
        }
    }

    @Test
    @DisplayName("底层工厂是 JdkClientHttpRequestFactory，而非不过代理的默认实现")
    void usesJdkClientFactory() {
        RestTemplate restTemplate = new RestClientConfig()
                .restTemplate(new RestTemplateBuilder(), properties(5), HttpClient.newHttpClient());

        assertInstanceOf(JdkClientHttpRequestFactory.class, restTemplate.getRequestFactory());
    }

    @Test
    @DisplayName("读超时仍取 AI 模型配置的秒数")
    void readTimeoutComesFromAiProperties() throws Exception {
        AtomicInteger hits = new AtomicInteger();
        try (ServerSocket proxy = startCountingProxy(hits)) {
            HttpClient httpClient = HttpClient.newBuilder()
                    .proxy(fixedProxy(proxy.getLocalPort()))
                    .build();
            RestTemplate restTemplate = new RestClientConfig()
                    .restTemplate(new RestTemplateBuilder(), properties(7), httpClient);

            JdkClientHttpRequestFactory factory =
                    assertInstanceOf(JdkClientHttpRequestFactory.class, restTemplate.getRequestFactory());
            // 无 getter，用反射确认注入值——写成 30s 或漏配都应被这条挡住
            Object readTimeout = org.springframework.test.util.ReflectionTestUtils
                    .getField(factory, "readTimeout");
            assertEquals(Duration.ofSeconds(7), readTimeout);
        }
    }

    private static AiModelProperties properties(int timeoutSeconds) {
        AiModelProperties properties = new AiModelProperties();
        properties.setTimeoutSeconds(timeoutSeconds);
        return properties;
    }

    private static ProxySelector fixedProxy(int port) {
        Proxy proxy = new Proxy(Proxy.Type.HTTP,
                new InetSocketAddress(InetAddress.getLoopbackAddress(), port));
        return new ProxySelector() {
            @Override
            public List<Proxy> select(URI uri) {
                return List.of(proxy);
            }

            @Override
            public void connectFailed(URI uri, SocketAddress sa, IOException ioe) {
                // 测试内无需处理
            }
        };
    }

    /**
     * 假代理：任何请求都回 200，只负责计数——证明连接落在这里而不是目标主机。
     * 目标用 .invalid 顶级域，直连必然失败，因此计数为 1 就等于"确实过了代理"。
     */
    private static ServerSocket startCountingProxy(AtomicInteger hits) throws Exception {
        ServerSocket server = new ServerSocket(0, 0, InetAddress.getLoopbackAddress());
        CountDownLatch ready = new CountDownLatch(1);
        Thread thread = new Thread(() -> {
            ready.countDown();
            while (!server.isClosed()) {
                try (Socket client = server.accept()) {
                    hits.incrementAndGet();
                    drainHeaders(client);
                    byte[] payload = "OK-VIA-PROXY\n".getBytes(StandardCharsets.US_ASCII);
                    OutputStream out = client.getOutputStream();
                    out.write(("HTTP/1.1 200 OK\r\nContent-Length: " + payload.length
                            + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
                    out.write(payload);
                    out.flush();
                } catch (IOException e) {
                    return;
                }
            }
        }, "counting-proxy");
        thread.setDaemon(true);
        thread.start();
        assertTrue(ready.await(5, TimeUnit.SECONDS), "假代理未能启动");
        return server;
    }

    private static void drainHeaders(Socket client) throws IOException {
        var in = new java.io.BufferedReader(new java.io.InputStreamReader(
                client.getInputStream(), StandardCharsets.US_ASCII));
        String line;
        while ((line = in.readLine()) != null && !line.isEmpty()) {
            // 丢弃请求头
        }
    }
}
