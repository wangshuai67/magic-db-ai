package com.magicsqlai.rocketmq.config;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import jakarta.annotation.PreDestroy;
import org.apache.rocketmq.acl.common.AclClientRPCHook;
import org.apache.rocketmq.acl.common.SessionCredentials;
import org.apache.rocketmq.client.producer.DefaultMQProducer;
import org.apache.rocketmq.tools.admin.DefaultMQAdminExt;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

@Component
public class RocketMqConnectionManager {

    static final int DEFAULT_PORT = 9876;
    static final int DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
    static final int MIN_REQUEST_TIMEOUT_MS = 1_000;
    static final int MAX_REQUEST_TIMEOUT_MS = 120_000;

    private final ObjectMapper objectMapper;
    private final ConcurrentMap<Long, CachedAdmin> savedAdmins = new ConcurrentHashMap<>();

    public RocketMqConnectionManager(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public DefaultMQAdminExt getAdmin(DataSource config) {
        if (config == null || config.getId() == null) {
            throw new BusinessException("Saved RocketMQ connection requires dataSourceId");
        }
        ClientSettings settings = settings(config);
        String fingerprint = fingerprint(settings);
        return savedAdmins.compute(config.getId(), (id, current) -> {
            if (current != null && current.matches(fingerprint)) {
                return current;
            }
            shutdownQuietly(current == null ? null : current.admin());
            DefaultMQAdminExt next = newAdmin(settings);
            try {
                next.start();
                return new CachedAdmin(fingerprint, next);
            } catch (Exception e) {
                shutdownQuietly(next);
                throw new BusinessException("RocketMQ admin start failed: " + safeMessage(e));
            }
        }).admin();
    }

    public DefaultMQProducer createProducer(DataSource config) {
        ClientSettings settings = settings(config);
        DefaultMQProducer producer = newProducer(settings);
        producer.setNamesrvAddr(settings.nameServers());
        producer.setSendMsgTimeout(settings.requestTimeoutMs());
        producer.setUseTLS(settings.tls());
        return producer;
    }

    public boolean testConnection(DataSource config) {
        ClientSettings settings = settings(config);
        DefaultMQAdminExt probe = newAdmin(settings);
        try {
            probe.start();
            return probe.examineBrokerClusterInfo() != null;
        } catch (Exception e) {
            return false;
        } finally {
            shutdownQuietly(probe);
        }
    }

    public void removeConnection(Long dataSourceId) {
        if (dataSourceId == null) {
            return;
        }
        CachedAdmin removed = savedAdmins.remove(dataSourceId);
        shutdownQuietly(removed == null ? null : removed.admin());
    }

    @PreDestroy
    public void close() {
        savedAdmins.values().forEach(value -> shutdownQuietly(value.admin()));
        savedAdmins.clear();
    }

    int cachedConnectionCount() {
        return savedAdmins.size();
    }

    public ClientSettings settings(DataSource config) {
        if (config == null) {
            throw new BusinessException("RocketMQ connection config is required");
        }
        JsonNode properties = parseProperties(config.getProperties());
        String nameServers = text(properties, "nameServers", "").trim();
        if (nameServers.isBlank()) {
            nameServers = text(properties, "namesrvAddr", "").trim();
        }
        if (nameServers.isBlank()) {
            String host = config.getHost() == null ? "" : config.getHost().trim();
            if (host.isBlank()) {
                throw new BusinessException("RocketMQ host or nameServers is required");
            }
            int port = config.getPort() == null || config.getPort() <= 0 ? DEFAULT_PORT : config.getPort();
            nameServers = host + ":" + port;
        }
        String username = config.getUsername() == null ? "" : config.getUsername().trim();
        String password = config.getPassword() == null ? "" : config.getPassword();
        if (username.isBlank() != password.isBlank()) {
            throw new BusinessException("RocketMQ ACL requires both username and password");
        }
        return new ClientSettings(
                nameServers,
                properties.path("tls").asBoolean(false),
                integer(properties, "requestTimeoutMs", DEFAULT_REQUEST_TIMEOUT_MS,
                        MIN_REQUEST_TIMEOUT_MS, MAX_REQUEST_TIMEOUT_MS),
                username,
                password
        );
    }

    protected DefaultMQAdminExt newAdmin(ClientSettings settings) {
        DefaultMQAdminExt admin = settings.accessKey().isBlank()
                ? new DefaultMQAdminExt()
                : new DefaultMQAdminExt(new AclClientRPCHook(
                new SessionCredentials(settings.accessKey(), settings.secretKey())));
        admin.setNamesrvAddr(settings.nameServers());
        admin.setUseTLS(settings.tls());
        return admin;
    }

    protected DefaultMQProducer newProducer(ClientSettings settings) {
        return settings.accessKey().isBlank()
                ? new DefaultMQProducer("magic-rocketmq-producer")
                : new DefaultMQProducer("magic-rocketmq-producer",
                new AclClientRPCHook(new SessionCredentials(settings.accessKey(), settings.secretKey())));
    }

    private JsonNode parseProperties(String raw) {
        if (raw == null || raw.isBlank()) {
            return objectMapper.createObjectNode();
        }
        try {
            JsonNode value = objectMapper.readTree(raw);
            if (!value.isObject()) {
                throw new BusinessException("RocketMQ properties must be a JSON object");
            }
            return value;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("RocketMQ properties must be valid JSON", e);
        }
    }

    private int integer(JsonNode root, String name, int fallback, int min, int max) {
        JsonNode node = root.path(name);
        if (node.isMissingNode() || node.isNull()) {
            return fallback;
        }
        if (!node.canConvertToInt()) {
            throw new BusinessException("RocketMQ property " + name + " must be an integer");
        }
        int value = node.intValue();
        if (value < min || value > max) {
            throw new BusinessException("RocketMQ property " + name + " must be between " + min + " and " + max);
        }
        return value;
    }

    private String text(JsonNode root, String name, String fallback) {
        JsonNode node = root.path(name);
        return node.isMissingNode() || node.isNull() ? fallback : node.asText(fallback);
    }

    private String fingerprint(ClientSettings settings) {
        String canonical = String.join("|", settings.nameServers().trim().toLowerCase(Locale.ROOT),
                Boolean.toString(settings.tls()), Integer.toString(settings.requestTimeoutMs()),
                settings.accessKey(), settings.secretKey());
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(canonical.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable", impossible);
        }
    }

    private void shutdownQuietly(DefaultMQAdminExt admin) {
        if (admin == null) {
            return;
        }
        try {
            admin.shutdown();
        } catch (RuntimeException ignored) {
            // best-effort lifecycle cleanup
        }
    }

    private String safeMessage(Exception e) {
        return e.getClass().getSimpleName();
    }

    public record ClientSettings(String nameServers, boolean tls, int requestTimeoutMs,
                                 String accessKey, String secretKey) {
        public ClientSettings {
            Objects.requireNonNull(nameServers, "nameServers");
            Objects.requireNonNull(accessKey, "accessKey");
            Objects.requireNonNull(secretKey, "secretKey");
        }
    }

    private record CachedAdmin(String fingerprint, DefaultMQAdminExt admin) {
        private boolean matches(String candidate) {
            return Objects.equals(fingerprint, candidate);
        }
    }
}
