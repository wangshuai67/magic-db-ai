package com.magicsqlai.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.dto.NetworkProxyConfigDTO;
import com.magicsqlai.dto.SystemProxyInfo;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.NetworkProxyConfigService;
import com.magicsqlai.service.SystemProxyService;
import com.magicsqlai.service.UserSettingService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.net.Authenticator;
import java.net.InetSocketAddress;
import java.net.PasswordAuthentication;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.SocketAddress;
import java.net.URI;
import java.util.List;

/**
 * 网络代理配置服务实现
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class NetworkProxyConfigServiceImpl implements NetworkProxyConfigService {

    private static final String SETTING_KEY = "network.proxy";

    /**
     * SOCKS5 生效告警。{@code java.net.http.HttpClient} 会静默忽略 {@code Proxy.Type.SOCKS}：
     * 实测 SOCKS 端口 0 连接、目标端口 1 连接，即配置看着生效实际直连出网。
     * 后端出网（AI 调用等）因此不支持 SOCKS5，必须显式告知而不是让它默默漏出去。
     */
    static final String SOCKS_WARNING =
        "后端出网不支持 SOCKS5：JDK HttpClient 会忽略 SOCKS 代理并直连，请改用 HTTP 代理。";

    private final UserSettingService userSettingService;
    private final SystemProxyService systemProxyService;
    private final ObjectMapper objectMapper;
    private final DataSourcePasswordCrypto passwordCrypto;

    /**
     * 已解析的 selector 缓存，saveProxyConfig 时失效。
     * 避免每次 HTTP 请求都读 H2 / 派生 reg query 子进程。
     */
    private volatile ProxySelector resolvedSelector;

    @Override
    public NetworkProxyConfigDTO getProxyConfig() {
        try {
            String json = userSettingService.get(SETTING_KEY);
            if (json == null || json.isBlank()) {
                // 默认使用系统代理
                return new NetworkProxyConfigDTO(NetworkProxyConfigDTO.ProxyMode.SYSTEM, null);
            }
            NetworkProxyConfigDTO config = objectMapper.readValue(json, NetworkProxyConfigDTO.class);
            if (config == null || config.getMode() == null) {
                log.warn("Stored proxy config or mode is null, using default SYSTEM mode");
                return new NetworkProxyConfigDTO(NetworkProxyConfigDTO.ProxyMode.SYSTEM, null);
            }
            // 存量明文密码由 decryptIfPresent 透传（isEncrypted 判前缀），无需迁移脚本
            NetworkProxyConfigDTO.ManualProxyConfig manual = config.getManual();
            if (manual != null && manual.getPassword() != null && !manual.getPassword().isEmpty()) {
                manual.setPassword(passwordCrypto.decryptIfPresent(manual.getPassword()));
            }
            return config;
        } catch (Exception e) {
            log.error("Failed to read proxy config, using default SYSTEM mode", e);
            return new NetworkProxyConfigDTO(NetworkProxyConfigDTO.ProxyMode.SYSTEM, null);
        }
    }

    @Override
    public NetworkProxyConfigDTO getProxyConfigForApi() {
        NetworkProxyConfigDTO config = getProxyConfig();
        NetworkProxyConfigDTO.ManualProxyConfig manual = config.getManual();
        if (manual != null && manual.getPassword() != null && !manual.getPassword().isEmpty()) {
            manual.setPassword(PASSWORD_MASK);
        }
        return config;
    }

    @Override
    public void saveProxyConfig(NetworkProxyConfigDTO config) {
        if (config == null) {
            throw new IllegalArgumentException("代理配置不能为空");
        }
        try {
            String json = objectMapper.writeValueAsString(toStorable(config));
            userSettingService.save(SETTING_KEY, json);
            // 让下一次请求重新解析，使改动立即生效而无需重启
            resolvedSelector = null;
            log.info("Proxy config saved: mode={}, proxy selector invalidated", config.getMode());
        } catch (Exception e) {
            log.error("Failed to save proxy config", e);
            throw new RuntimeException("保存代理配置失败: " + e.getMessage());
        }
    }

    /**
     * SOCKS 类型返回生效告警，其余返回 null。
     */
    private static String socksWarning(String type) {
        return type != null && type.toUpperCase().startsWith("SOCKS") ? SOCKS_WARNING : null;
    }

    /**
     * 落库前处理密码：解析掩码/空值为"沿用已存密码"，并加密后再写入。
     * <p>返回新对象而不改动入参——入参可能被控制器回传给前端，不能留下密文。
     */
    private NetworkProxyConfigDTO toStorable(NetworkProxyConfigDTO incoming) {
        NetworkProxyConfigDTO.ManualProxyConfig manual = incoming.getManual();
        if (manual == null) {
            return new NetworkProxyConfigDTO(incoming.getMode(), null);
        }

        // 掩码是"不修改密码"的唯一显式信号：GET 返回掩码，前端原样回传即沿用已存密码，
        // 所以只改 host/port 不会把密码抹掉。空串则表示用户主动清空，按"无密码"处理。
        String password = manual.getPassword();
        if (PASSWORD_MASK.equals(password)) {
            password = storedPassword();
        }
        String toStore = (password == null || password.isEmpty())
            ? password
            : passwordCrypto.encryptIfPresent(password);

        return new NetworkProxyConfigDTO(
            incoming.getMode(),
            new NetworkProxyConfigDTO.ManualProxyConfig(
                manual.getType(), manual.getHost(), manual.getPort(), manual.getUsername(), toStore)
        );
    }

    /**
     * 读取当前已存的明文密码（不存在时返回 null）。
     */
    private String storedPassword() {
        NetworkProxyConfigDTO current = getProxyConfig();
        NetworkProxyConfigDTO.ManualProxyConfig manual = current == null ? null : current.getManual();
        return manual == null ? null : manual.getPassword();
    }

    @Override
    public Authenticator proxyAuthenticator() {
        return new Authenticator() {
            @Override
            protected PasswordAuthentication getPasswordAuthentication() {
                // 只回应代理挑战；目标服务器的 401 一律返回 null，交回上层处理
                if (getRequestorType() != RequestorType.PROXY) {
                    return null;
                }
                NetworkProxyConfigDTO config = getProxyConfig();
                if (config == null || config.getMode() != NetworkProxyConfigDTO.ProxyMode.MANUAL) {
                    // SYSTEM 模式下注册表/环境变量里没有凭据可用
                    return null;
                }
                NetworkProxyConfigDTO.ManualProxyConfig manual = config.getManual();
                if (manual == null || manual.getUsername() == null || manual.getUsername().isEmpty()) {
                    return null;
                }
                // 校验挑战方确实是我们配置的那个代理，避免凭据发往第三方
                if (!matchesConfiguredProxy(manual)) {
                    log.warn("Proxy auth challenge from {}:{} does not match configured proxy {}:{}, withholding credentials",
                        getRequestingHost(), getRequestingPort(), manual.getHost(), manual.getPort());
                    return null;
                }
                String password = manual.getPassword() == null ? "" : manual.getPassword();
                return new PasswordAuthentication(manual.getUsername(), password.toCharArray());
            }

            private boolean matchesConfiguredProxy(NetworkProxyConfigDTO.ManualProxyConfig manual) {
                return manual.getHost() != null
                    && manual.getPort() != null
                    && manual.getHost().equalsIgnoreCase(getRequestingHost())
                    && manual.getPort() == getRequestingPort();
            }
        };
    }

    @Override
    public ProxySelector buildProxySelector() {
        NetworkProxyConfigDTO config = getProxyConfig();
        if (config == null || config.getMode() == null) {
            log.warn("Proxy config or mode is null, falling back to SYSTEM");
            config = new NetworkProxyConfigDTO(NetworkProxyConfigDTO.ProxyMode.SYSTEM, null);
        }

        switch (config.getMode()) {
            case DIRECT:
                log.info("Using DIRECT mode (no proxy)");
                return ProxySelector.of(null);

            case MANUAL:
                NetworkProxyConfigDTO.ManualProxyConfig manual = config.getManual();
                if (manual == null || manual.getHost() == null || manual.getPort() == null) {
                    log.warn("MANUAL mode enabled but config incomplete, falling back to DIRECT");
                    return ProxySelector.of(null);
                }

                Proxy.Type proxyType = "SOCKS5".equalsIgnoreCase(manual.getType())
                    ? Proxy.Type.SOCKS
                    : Proxy.Type.HTTP;

                InetSocketAddress addr = new InetSocketAddress(manual.getHost(), manual.getPort());
                Proxy proxy = new Proxy(proxyType, addr);

                log.info("Using MANUAL proxy: {}://{}:{}", manual.getType(), manual.getHost(), manual.getPort());

                return new ProxySelector() {
                    @Override
                    public List<Proxy> select(URI uri) {
                        return List.of(proxy);
                    }

                    @Override
                    public void connectFailed(URI uri, SocketAddress sa, java.io.IOException ioe) {
                        log.warn("Proxy connection failed for {}: {}", uri, ioe.getMessage());
                    }
                };

            case SYSTEM:
            default:
                SystemProxyInfo sysProxy = systemProxyService.detectSystemProxy();
                if (sysProxy != null && sysProxy.isDetected()) {
                    Proxy.Type type = sysProxy.getType() != null && sysProxy.getType().startsWith("SOCKS")
                        ? Proxy.Type.SOCKS
                        : Proxy.Type.HTTP;
                    InetSocketAddress address = new InetSocketAddress(sysProxy.getHost(), sysProxy.getPort());
                    Proxy systemProxy = new Proxy(type, address);

                    log.info("Using SYSTEM proxy: {}://{}:{} (source: {})",
                        sysProxy.getType(), sysProxy.getHost(), sysProxy.getPort(), sysProxy.getSource());

                    return new ProxySelector() {
                        @Override
                        public List<Proxy> select(URI uri) {
                            return List.of(systemProxy);
                        }

                        @Override
                        public void connectFailed(URI uri, SocketAddress sa, java.io.IOException ioe) {
                            log.warn("System proxy connection failed for {}: {}", uri, ioe.getMessage());
                        }
                    };
                } else {
                    log.info("SYSTEM mode enabled but no system proxy detected, using DIRECT");
                    return ProxySelector.of(null);
                }
        }
    }

    @Override
    public ProxySelector dynamicProxySelector() {
        return new ProxySelector() {
            @Override
            public List<Proxy> select(URI uri) {
                return currentSelector().select(uri);
            }

            @Override
            public void connectFailed(URI uri, SocketAddress sa, java.io.IOException ioe) {
                currentSelector().connectFailed(uri, sa, ioe);
            }
        };
    }

    /**
     * 返回缓存的 selector，未缓存时解析一次。
     */
    ProxySelector currentSelector() {
        ProxySelector cached = resolvedSelector;
        if (cached == null) {
            synchronized (this) {
                cached = resolvedSelector;
                if (cached == null) {
                    cached = buildProxySelector();
                    resolvedSelector = cached;
                }
            }
        }
        return cached;
    }

    @Override
    public SystemProxyInfo getEffectiveProxy() {
        NetworkProxyConfigDTO config = getProxyConfig();
        if (config == null || config.getMode() == null) {
            log.warn("Proxy config or mode is null, falling back to SYSTEM");
            config = new NetworkProxyConfigDTO(NetworkProxyConfigDTO.ProxyMode.SYSTEM, null);
        }

        switch (config.getMode()) {
            case DIRECT:
                return new SystemProxyInfo(false, null, null, null, "direct", null);

            case MANUAL:
                NetworkProxyConfigDTO.ManualProxyConfig manual = config.getManual();
                if (manual == null || manual.getHost() == null || manual.getPort() == null) {
                    return new SystemProxyInfo(false, null, null, null, "manual_incomplete", null);
                }
                return new SystemProxyInfo(
                    true,
                    manual.getHost(),
                    manual.getPort(),
                    manual.getType(),
                    "manual",
                    String.format("%s://%s:%d", manual.getType(), manual.getHost(), manual.getPort()),
                    manual.getUsername() != null && !manual.getUsername().isEmpty(),
                    socksWarning(manual.getType())
                );

            case SYSTEM:
            default:
                SystemProxyInfo sysProxy = systemProxyService.detectSystemProxy();
                if (sysProxy == null) {
                    return new SystemProxyInfo(false, null, null, null, "not_detected", null);
                }
                // 复制而非改字段：detectSystemProxy 的返回值可能被其它调用方共享
                return new SystemProxyInfo(
                    sysProxy.isDetected(),
                    sysProxy.getHost(),
                    sysProxy.getPort(),
                    sysProxy.getType(),
                    sysProxy.getSource(),
                    sysProxy.getRaw(),
                    false,   // 系统代理凭据不在注册表/环境变量里，后端拿不到
                    sysProxy.isDetected() ? socksWarning(sysProxy.getType()) : null
                );
        }
    }
}
