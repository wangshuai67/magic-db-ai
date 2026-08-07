package com.magicsqlai.config;

import com.magicsqlai.service.NetworkProxyConfigService;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.net.http.HttpClient;
import java.time.Duration;

@Configuration
public class HttpClientConfig {

    /**
     * 用 ObjectProvider 延迟取用，避免 @Configuration 与 Service 之间的初始化顺序耦合。
     * （项目未配置 lombok.config，字段上的 @Lazy 不会被复制到 @RequiredArgsConstructor
     * 生成的构造参数上，因此不能依赖它。）
     */
    private final ObjectProvider<NetworkProxyConfigService> networkProxyConfigProvider;

    public HttpClientConfig(ObjectProvider<NetworkProxyConfigService> networkProxyConfigProvider) {
        this.networkProxyConfigProvider = networkProxyConfigProvider;
    }

    /**
     * HttpClient 是单例，构建时即固化 ProxySelector；因此注入动态视图，
     * 使用户在设置页修改代理后立即生效，无需重启进程。
     *
     * <p>这里不能配置 {@link java.net.Authenticator}。JDK 24 之前存在 JDK-8326949：
     * 只要 HttpClient 带 Authenticator，用户设置的 {@code Authorization: Bearer ...}
     * 就可能被移除，导致 DeepSeek 等供应商返回 401；无 {@code WWW-Authenticate} 的响应
     * 还会被进一步包装成误导性的 I/O error。代理认证应改用能区分目标认证与代理认证的客户端实现。
     */
    @Bean
    public HttpClient httpClient() {
        return HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(30))
                .proxy(networkProxyConfigProvider.getObject().dynamicProxySelector())
                .build();
    }
}
