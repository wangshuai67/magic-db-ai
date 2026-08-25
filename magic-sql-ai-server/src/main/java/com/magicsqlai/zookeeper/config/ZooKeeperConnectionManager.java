package com.magicsqlai.zookeeper.config;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import jakarta.annotation.PreDestroy;
import org.apache.curator.RetryPolicy;
import org.apache.curator.framework.CuratorFramework;
import org.apache.curator.framework.CuratorFrameworkFactory;
import org.apache.curator.framework.imps.CuratorFrameworkState;
import org.apache.curator.retry.ExponentialBackoffRetry;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.TimeUnit;

@Component
public class ZooKeeperConnectionManager {

    static final int DEFAULT_PORT = 2181;
    static final int DEFAULT_SESSION_TIMEOUT_MS = 30_000;
    static final int DEFAULT_CONNECTION_TIMEOUT_MS = 10_000;
    static final int MIN_TIMEOUT_MS = 1_000;
    static final int MAX_TIMEOUT_MS = 120_000;

    private static final String ROOT_NAMESPACE = "/";
    private static final String TLS_NOT_SUPPORTED = "ZooKeeper Phase 1 does not support TLS properties";

    private final ObjectMapper objectMapper;
    private final ConcurrentMap<Long, CachedConnection> savedClients = new ConcurrentHashMap<>();

    public ZooKeeperConnectionManager(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public CuratorFramework getConnection(DataSource config) {
        if (config == null || config.getId() == null) {
            throw new BusinessException("Saved ZooKeeper connection requires dataSourceId");
        }
        ClientSettings settings = settings(config);
        String fingerprint = fingerprint(settings);
        CachedConnection cached = savedClients.compute(config.getId(), (id, current) -> {
            if (current != null && current.matches(fingerprint) && isUsable(current.client())) {
                return current;
            }
            closeQuietly(current == null ? null : current.client());
            return new CachedConnection(fingerprint, startClient(settings));
        });
        return cached.client();
    }

    public boolean testConnection(DataSource config) {
        ClientSettings settings = settings(config);
        try (CuratorFramework client = startClient(settings)) {
            return client.checkExists().forPath(ROOT_NAMESPACE) != null;
        } catch (BusinessException e) {
            // startClient 的超时/中断异常本身已带可读原因，直接透传
            throw e;
        } catch (Exception e) {
            // 不能把异常吞成 false：测试连接失败必须把根因带回响应
            throw new BusinessException("ZooKeeper connection test failed: " + rootCauseMessage(e), e);
        }
    }

    private static String rootCauseMessage(Throwable error) {
        Throwable root = error;
        while (root.getCause() != null && root.getCause() != root) {
            root = root.getCause();
        }
        String message = root.getMessage();
        return message == null || message.isBlank() ? root.getClass().getSimpleName() : message;
    }

    public void removeConnection(Long dataSourceId) {
        if (dataSourceId == null) {
            return;
        }
        CachedConnection removed = savedClients.remove(dataSourceId);
        closeQuietly(removed == null ? null : removed.client());
    }

    @PreDestroy
    public void close() {
        savedClients.values().forEach(value -> closeQuietly(value.client()));
        savedClients.clear();
    }

    int cachedConnectionCount() {
        return savedClients.size();
    }

    ClientSettings settings(DataSource config) {
        if (config == null) {
            throw new BusinessException("ZooKeeper connection config is required");
        }
        JsonNode properties = parseProperties(config.getProperties());
        rejectTls(properties);

        String connectString = text(properties, "connectString", "").trim();
        if (connectString.isBlank()) {
            String host = config.getHost() == null ? "" : config.getHost().trim();
            if (host.isBlank()) {
                throw new BusinessException("ZooKeeper host or connectString is required");
            }
            int port = config.getPort() == null || config.getPort() <= 0 ? DEFAULT_PORT : config.getPort();
            connectString = host + ":" + port;
        }

        int sessionTimeoutMs = timeout(properties, "sessionTimeoutMs", DEFAULT_SESSION_TIMEOUT_MS);
        int connectionTimeoutMs = timeout(properties, "connectionTimeoutMs", DEFAULT_CONNECTION_TIMEOUT_MS);
        int retryBaseSleepMs = timeout(properties, "retryBaseSleepMs", 1_000);
        int retryCount = integer(properties, "retryCount", 3, 0, 20);
        String username = config.getUsername() == null ? "" : config.getUsername().trim();
        String password = config.getPassword() == null ? "" : config.getPassword();
        if (username.isBlank() != password.isBlank()) {
            throw new BusinessException("ZooKeeper digest authentication requires both username and password");
        }
        String digestAuthorization = username.isBlank() ? "" : username + ":" + password;
        return new ClientSettings(connectString, sessionTimeoutMs, connectionTimeoutMs,
                retryBaseSleepMs, retryCount, digestAuthorization);
    }

    protected CuratorFramework newClient(ClientSettings settings) {
        RetryPolicy retryPolicy = new ExponentialBackoffRetry(settings.retryBaseSleepMs(), settings.retryCount());
        CuratorFrameworkFactory.Builder builder = CuratorFrameworkFactory.builder()
                .connectString(settings.connectString())
                .sessionTimeoutMs(settings.sessionTimeoutMs())
                .connectionTimeoutMs(settings.connectionTimeoutMs())
                .retryPolicy(retryPolicy);
        if (!settings.digestAuthorization().isBlank()) {
            builder.authorization("digest", settings.digestAuthorization().getBytes(StandardCharsets.UTF_8));
        }
        return builder.build();
    }

    private CuratorFramework startClient(ClientSettings settings) {
        CuratorFramework client = newClient(settings);
        client.start();
        try {
            if (!client.blockUntilConnected(settings.connectionTimeoutMs(), TimeUnit.MILLISECONDS)) {
                closeQuietly(client);
                throw new BusinessException("ZooKeeper connection timed out after "
                        + settings.connectionTimeoutMs() + " ms");
            }
            return client;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            closeQuietly(client);
            throw new BusinessException("Interrupted while connecting to ZooKeeper", e);
        } catch (RuntimeException e) {
            closeQuietly(client);
            throw e;
        }
    }

    private boolean isUsable(CuratorFramework client) {
        return client != null && client.getState() == CuratorFrameworkState.STARTED
                && client.getZookeeperClient().isConnected();
    }

    private JsonNode parseProperties(String raw) {
        if (raw == null || raw.isBlank()) {
            return objectMapper.createObjectNode();
        }
        try {
            JsonNode value = objectMapper.readTree(raw);
            if (!value.isObject()) {
                throw new BusinessException("ZooKeeper properties must be a JSON object");
            }
            return value;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("ZooKeeper properties must be valid JSON", e);
        }
    }

    private void rejectTls(JsonNode properties) {
        Iterator<Map.Entry<String, JsonNode>> fields = properties.fields();
        while (fields.hasNext()) {
            Map.Entry<String, JsonNode> field = fields.next();
            String key = field.getKey().replaceAll("[^A-Za-z0-9]", "").toLowerCase(Locale.ROOT);
            if ((key.contains("tls") || key.contains("ssl") || key.contains("truststore")
                    || key.contains("keystore") || key.contains("secureclient"))
                    && isConfigured(field.getValue())) {
                throw new BusinessException(TLS_NOT_SUPPORTED + ": " + field.getKey());
            }
        }
    }

    private boolean isConfigured(JsonNode value) {
        return value != null && !value.isNull()
                && !(value.isBoolean() && !value.booleanValue())
                && !(value.isTextual() && value.textValue().isBlank());
    }

    private int timeout(JsonNode root, String name, int fallback) {
        return integer(root, name, fallback, MIN_TIMEOUT_MS, MAX_TIMEOUT_MS);
    }

    private int integer(JsonNode root, String name, int fallback, int min, int max) {
        JsonNode node = root.path(name);
        if (node.isMissingNode() || node.isNull()) {
            return fallback;
        }
        if (!node.canConvertToInt()) {
            throw new BusinessException("ZooKeeper property " + name + " must be an integer");
        }
        int value = node.intValue();
        if (value < min || value > max) {
            throw new BusinessException("ZooKeeper property " + name + " must be between " + min + " and " + max);
        }
        return value;
    }

    private String text(JsonNode root, String name, String fallback) {
        JsonNode node = root.path(name);
        return node.isMissingNode() || node.isNull() ? fallback : node.asText(fallback);
    }

    private String fingerprint(ClientSettings settings) {
        String canonical = String.join("|",
                settings.connectString().trim().toLowerCase(Locale.ROOT),
                Integer.toString(settings.sessionTimeoutMs()),
                Integer.toString(settings.connectionTimeoutMs()),
                Integer.toString(settings.retryBaseSleepMs()),
                Integer.toString(settings.retryCount()),
                settings.digestAuthorization());
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(canonical.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable", impossible);
        }
    }

    private void closeQuietly(CuratorFramework client) {
        if (client == null) {
            return;
        }
        try {
            client.close();
        } catch (RuntimeException ignored) {
            // best-effort lifecycle cleanup
        }
    }

    public record ClientSettings(String connectString,
                                 int sessionTimeoutMs,
                                 int connectionTimeoutMs,
                                 int retryBaseSleepMs,
                                 int retryCount,
                                 String digestAuthorization) {
        public ClientSettings {
            Objects.requireNonNull(connectString, "connectString");
            Objects.requireNonNull(digestAuthorization, "digestAuthorization");
        }
    }

    private record CachedConnection(String fingerprint, CuratorFramework client) {
        private boolean matches(String candidate) {
            return Objects.equals(fingerprint, candidate);
        }
    }

}
