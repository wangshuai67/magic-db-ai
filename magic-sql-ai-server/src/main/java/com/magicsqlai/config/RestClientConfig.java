package com.magicsqlai.config;

import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestTemplate;

import java.net.http.HttpClient;
import java.time.Duration;

@Configuration
public class RestClientConfig {

    /**
     * 复用 {@link HttpClientConfig} 的单例 HttpClient 作为底层实现，
     * 让 RestTemplate 与流式调用走同一套动态代理路由配置。
     *
     * <p>不能给该 JDK HttpClient 挂全局 Authenticator：JDK 24 之前会移除供应商请求的
     * {@code Authorization: Bearer ...}。DIRECT、SYSTEM 和无认证 MANUAL 代理仍由动态
     * ProxySelector 统一处理；认证代理需迁移到能隔离代理凭据的客户端实现。
     *
     * <p>改动前 RestTemplate 用的是默认 {@code SimpleClientHttpRequestFactory}（HttpURLConnection），
     * 完全不过代理——同一个 AI 供应商，流式请求走代理、非流式请求直连，行为不一致。
     *
     * <p>超时口径：读超时仍取 {@code app.ai.model.timeout-seconds}（默认 60s）；
     * 连接超时改由 HttpClient 统一持有（30s，原为与读超时相同的 60s）。
     * 收紧连接超时是有意的：连不上代理时更快失败，不必等满一分钟。
     */
    @Bean
    public RestTemplate restTemplate(RestTemplateBuilder builder,
                                     AiModelProperties aiModelProperties,
                                     HttpClient httpClient) {
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(httpClient);
        factory.setReadTimeout(Duration.ofSeconds(aiModelProperties.getTimeoutSeconds()));
        return builder
                .requestFactory(() -> factory)
                .build();
    }
}
