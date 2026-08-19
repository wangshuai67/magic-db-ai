package com.magicsqlai.rabbitmq.config;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.rabbitmq.client.Address;
import com.rabbitmq.client.Connection;
import com.rabbitmq.client.ConnectionFactory;
import jakarta.annotation.PreDestroy;
import org.springframework.stereotype.Component;

import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

@Component
public class RabbitMqConnectionManager {

    static final int DEFAULT_AMQP_PORT = 5672;
    static final int DEFAULT_AMQPS_PORT = 5671;
    static final int DEFAULT_HEARTBEAT_SECONDS = 30;
    static final int DEFAULT_CONNECTION_TIMEOUT_MS = 10_000;
    static final int DEFAULT_HANDSHAKE_TIMEOUT_MS = 10_000;
    static final long DEFAULT_NETWORK_RECOVERY_INTERVAL_MS = 5_000L;

    private static final int MIN_TIMEOUT_MS = 100;
    private static final int MAX_TIMEOUT_MS = 120_000;
    private static final int MAX_HEARTBEAT_SECONDS = 3_600;
    private static final long MAX_RECOVERY_INTERVAL_MS = 120_000L;

    private final ObjectMapper objectMapper;
    private final ConcurrentMap<Long, CachedConnection> savedConnections = new ConcurrentHashMap<>();

    public RabbitMqConnectionManager(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public Connection getConnection(DataSource config) {
        if (config == null || config.getId() == null) {
            throw new BusinessException("Saved RabbitMQ connection requires dataSourceId");
        }
        ConnectionSettings settings = settings(config);
        String fingerprint = fingerprint(settings);
        CachedConnection cached = savedConnections.compute(config.getId(), (id, current) -> {
            if (current != null && current.matches(fingerprint) && isUsable(current.connection())) {
                return current;
            }
            closeQuietly(current == null ? null : current.connection());
            return new CachedConnection(fingerprint, open(settings));
        });
        return cached.connection();
    }

    public boolean testConnection(DataSource config) {
        return probe(config).connected();
    }

    public ProbeResult probe(DataSource config) {
        ConnectionSettings settings = settings(config);
        Connection connection = null;
        try {
            connection = newConnection(settings);
            return new ProbeResult(true, serverProperties(connection.getServerProperties()), "success");
        } catch (Exception e) {
            return new ProbeResult(false, Map.of(), "RabbitMQ connection failed");
        } finally {
            closeQuietly(connection);
        }
    }

    public void removeConnection(Long dataSourceId) {
        if (dataSourceId == null) {
            return;
        }
        CachedConnection removed = savedConnections.remove(dataSourceId);
        closeQuietly(removed == null ? null : removed.connection());
    }

    @PreDestroy
    public void close() {
        savedConnections.values().forEach(value -> closeQuietly(value.connection()));
        savedConnections.clear();
    }

    int cachedConnectionCount() {
        return savedConnections.size();
    }

    ConnectionSettings settings(DataSource config) {
        if (config == null) {
            throw new BusinessException("RabbitMQ connection config is required");
        }
        JsonNode properties = parseProperties(config.getProperties());
        boolean tlsSkipVerify = bool(properties, "tlsSkipVerify", false);
        boolean tlsEnabled = bool(properties, "tlsEnabled", false) || tlsSkipVerify;
        int defaultPort = validPort(config.getPort())
                ? config.getPort()
                : (tlsEnabled ? DEFAULT_AMQPS_PORT : DEFAULT_AMQP_PORT);
        List<Endpoint> addresses = addresses(properties, config.getHost(), defaultPort);
        String virtualHost = text(properties, "virtualHost",
                config.getDatabaseName() == null ? "/" : config.getDatabaseName()).trim();
        if (virtualHost.isBlank()) {
            throw new BusinessException("RabbitMQ virtualHost must not be blank");
        }

        String username = config.getUsername() == null ? "" : config.getUsername().trim();
        String password = config.getPassword() == null ? "" : config.getPassword();
        if (username.isBlank() || password.isBlank()) {
            throw new BusinessException("RabbitMQ username and password are required");
        }

        int requestedHeartbeat = integer(properties, "requestedHeartbeat", DEFAULT_HEARTBEAT_SECONDS,
                0, MAX_HEARTBEAT_SECONDS);
        int connectionTimeoutMs = integer(properties, "connectionTimeoutMs", DEFAULT_CONNECTION_TIMEOUT_MS,
                MIN_TIMEOUT_MS, MAX_TIMEOUT_MS);
        int handshakeTimeoutMs = integer(properties, "handshakeTimeoutMs", DEFAULT_HANDSHAKE_TIMEOUT_MS,
                MIN_TIMEOUT_MS, MAX_TIMEOUT_MS);
        boolean automaticRecovery = bool(properties, "automaticRecovery", true);
        boolean topologyRecovery = bool(properties, "topologyRecovery", true);
        if (topologyRecovery && !automaticRecovery) {
            topologyRecovery = false;
        }
        long networkRecoveryIntervalMs = longInteger(properties, "networkRecoveryIntervalMs",
                DEFAULT_NETWORK_RECOVERY_INTERVAL_MS, 100L, MAX_RECOVERY_INTERVAL_MS);
        String tlsProtocol = text(properties, "tlsProtocol", "TLS").trim();
        if (tlsEnabled && tlsProtocol.isBlank()) {
            throw new BusinessException("RabbitMQ tlsProtocol must not be blank when TLS is enabled");
        }

        return new ConnectionSettings(addresses, virtualHost, username, password, requestedHeartbeat,
                connectionTimeoutMs, handshakeTimeoutMs, automaticRecovery, topologyRecovery,
                networkRecoveryIntervalMs, tlsEnabled, tlsSkipVerify, tlsProtocol);
    }

    protected Connection newConnection(ConnectionSettings settings) throws Exception {
        ConnectionFactory factory = new ConnectionFactory();
        factory.setUsername(settings.username());
        factory.setPassword(settings.password());
        factory.setVirtualHost(settings.virtualHost());
        factory.setRequestedHeartbeat(settings.requestedHeartbeat());
        factory.setConnectionTimeout(settings.connectionTimeoutMs());
        factory.setHandshakeTimeout(settings.handshakeTimeoutMs());
        factory.setAutomaticRecoveryEnabled(settings.automaticRecovery());
        factory.setTopologyRecoveryEnabled(settings.topologyRecovery());
        factory.setNetworkRecoveryInterval(settings.networkRecoveryIntervalMs());
        if (settings.tlsEnabled()) {
            if (settings.tlsSkipVerify()) {
                factory.useSslProtocol(insecureTlsContext(settings.tlsProtocol()));
            } else {
                factory.useSslProtocol(settings.tlsProtocol());
                factory.enableHostnameVerification();
            }
        }
        List<Address> addresses = settings.addresses().stream()
                .map(endpoint -> new Address(endpoint.host(), endpoint.port()))
                .toList();
        return factory.newConnection(addresses, "magic-db-ai-rabbitmq");
    }

    private Connection open(ConnectionSettings settings) {
        try {
            return newConnection(settings);
        } catch (Exception e) {
            throw new BusinessException("RabbitMQ connection failed");
        }
    }

    private JsonNode parseProperties(String raw) {
        if (raw == null || raw.isBlank()) {
            return objectMapper.createObjectNode();
        }
        try {
            JsonNode value = objectMapper.readTree(raw);
            if (!value.isObject()) {
                throw new BusinessException("RabbitMQ properties must be a JSON object");
            }
            return value;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("RabbitMQ properties must be valid JSON");
        }
    }

    private List<Endpoint> addresses(JsonNode properties, String host, int defaultPort) {
        String raw = text(properties, "addresses", host == null ? "" : host).trim();
        if (raw.isBlank()) {
            throw new BusinessException("RabbitMQ host or addresses is required");
        }
        List<Endpoint> result = new ArrayList<>();
        for (String item : raw.split(",")) {
            String value = item.trim();
            if (!value.isEmpty()) {
                result.add(endpoint(value, defaultPort));
            }
        }
        if (result.isEmpty()) {
            throw new BusinessException("RabbitMQ addresses must contain at least one host");
        }
        return List.copyOf(result);
    }

    private Endpoint endpoint(String value, int defaultPort) {
        String host;
        int port = defaultPort;
        if (value.startsWith("[")) {
            int close = value.indexOf(']');
            if (close <= 1) {
                throw new BusinessException("RabbitMQ address is invalid");
            }
            host = value.substring(1, close).trim();
            if (close + 1 < value.length()) {
                if (value.charAt(close + 1) != ':') {
                    throw new BusinessException("RabbitMQ address is invalid");
                }
                port = parsePort(value.substring(close + 2));
            }
        } else {
            int firstColon = value.indexOf(':');
            int lastColon = value.lastIndexOf(':');
            if (firstColon > 0 && firstColon == lastColon) {
                host = value.substring(0, firstColon).trim();
                port = parsePort(value.substring(firstColon + 1));
            } else {
                host = value.trim();
            }
        }
        if (host.isBlank() || host.chars().anyMatch(Character::isWhitespace)) {
            throw new BusinessException("RabbitMQ address host is invalid");
        }
        return new Endpoint(host.toLowerCase(Locale.ROOT), port);
    }

    private int parsePort(String raw) {
        try {
            int port = Integer.parseInt(raw.trim());
            if (!validPort(port)) {
                throw new NumberFormatException("out of range");
            }
            return port;
        } catch (NumberFormatException e) {
            throw new BusinessException("RabbitMQ address port must be between 1 and 65535");
        }
    }

    private boolean validPort(Integer port) {
        return port != null && port >= 1 && port <= 65_535;
    }

    private String text(JsonNode root, String name, String fallback) {
        JsonNode node = root.path(name);
        if (node.isMissingNode() || node.isNull()) {
            return fallback;
        }
        if (!node.isTextual()) {
            throw new BusinessException("RabbitMQ property " + name + " must be a string");
        }
        return node.textValue();
    }

    private boolean bool(JsonNode root, String name, boolean fallback) {
        JsonNode node = root.path(name);
        if (node.isMissingNode() || node.isNull()) {
            return fallback;
        }
        if (!node.isBoolean()) {
            throw new BusinessException("RabbitMQ property " + name + " must be a boolean");
        }
        return node.booleanValue();
    }

    private int integer(JsonNode root, String name, int fallback, int min, int max) {
        JsonNode node = root.path(name);
        if (node.isMissingNode() || node.isNull()) {
            return fallback;
        }
        if (!node.canConvertToInt()) {
            throw new BusinessException("RabbitMQ property " + name + " must be an integer");
        }
        int value = node.intValue();
        if (value < min || value > max) {
            throw new BusinessException("RabbitMQ property " + name + " must be between " + min + " and " + max);
        }
        return value;
    }

    private long longInteger(JsonNode root, String name, long fallback, long min, long max) {
        JsonNode node = root.path(name);
        if (node.isMissingNode() || node.isNull()) {
            return fallback;
        }
        if (!node.isIntegralNumber() || !node.canConvertToLong()) {
            throw new BusinessException("RabbitMQ property " + name + " must be an integer");
        }
        long value = node.longValue();
        if (value < min || value > max) {
            throw new BusinessException("RabbitMQ property " + name + " must be between " + min + " and " + max);
        }
        return value;
    }

    private Map<String, String> serverProperties(Map<String, Object> raw) {
        if (raw == null || raw.isEmpty()) {
            return Map.of();
        }
        Map<String, String> result = new LinkedHashMap<>();
        copyServerProperty(raw, result, "product");
        copyServerProperty(raw, result, "version");
        copyServerProperty(raw, result, "platform");
        copyServerProperty(raw, result, "cluster_name");
        copyServerProperty(raw, result, "information");
        return Map.copyOf(result);
    }

    private void copyServerProperty(Map<String, Object> source, Map<String, String> target, String name) {
        Object value = source.get(name);
        if (value != null) {
            target.put(name, String.valueOf(value));
        }
    }

    private String fingerprint(ConnectionSettings settings) {
        String canonical = String.join("|",
                settings.normalizedAddresses(), settings.virtualHost(), settings.username(), settings.password(),
                Integer.toString(settings.requestedHeartbeat()), Integer.toString(settings.connectionTimeoutMs()),
                Integer.toString(settings.handshakeTimeoutMs()), Boolean.toString(settings.automaticRecovery()),
                Boolean.toString(settings.topologyRecovery()), Long.toString(settings.networkRecoveryIntervalMs()),
                Boolean.toString(settings.tlsEnabled()), Boolean.toString(settings.tlsSkipVerify()), settings.tlsProtocol());
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(canonical.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable", impossible);
        }
    }

    private SSLContext insecureTlsContext(String protocol) throws Exception {
        TrustManager[] trustAll = {new X509TrustManager() {
            @Override
            public X509Certificate[] getAcceptedIssuers() {
                return new X509Certificate[0];
            }

            @Override
            public void checkClientTrusted(X509Certificate[] chain, String authType) {
                // Explicit tlsSkipVerify=true disables certificate validation.
            }

            @Override
            public void checkServerTrusted(X509Certificate[] chain, String authType) {
                // Explicit tlsSkipVerify=true disables certificate validation.
            }
        }};
        SSLContext context = SSLContext.getInstance(protocol);
        context.init(null, trustAll, new SecureRandom());
        return context;
    }

    private boolean isUsable(Connection connection) {
        return connection != null && connection.isOpen();
    }

    private void closeQuietly(Connection connection) {
        if (connection == null) {
            return;
        }
        try {
            connection.close();
        } catch (Exception ignored) {
            try {
                connection.abort();
            } catch (RuntimeException ignoredAgain) {
                // Best-effort lifecycle cleanup.
            }
        }
    }

    public record Endpoint(String host, int port) {
        public Endpoint {
            Objects.requireNonNull(host, "host");
        }
    }

    public record ConnectionSettings(List<Endpoint> addresses,
                                     String virtualHost,
                                     String username,
                                     String password,
                                     int requestedHeartbeat,
                                     int connectionTimeoutMs,
                                     int handshakeTimeoutMs,
                                     boolean automaticRecovery,
                                     boolean topologyRecovery,
                                     long networkRecoveryIntervalMs,
                                     boolean tlsEnabled,
                                     boolean tlsSkipVerify,
                                     String tlsProtocol) {
        public ConnectionSettings {
            addresses = List.copyOf(addresses);
            Objects.requireNonNull(virtualHost, "virtualHost");
            Objects.requireNonNull(username, "username");
            Objects.requireNonNull(password, "password");
            Objects.requireNonNull(tlsProtocol, "tlsProtocol");
        }

        public String normalizedAddresses() {
            return addresses.stream().map(endpoint -> endpoint.host() + ":" + endpoint.port())
                    .reduce((left, right) -> left + "," + right).orElse("");
        }
    }

    public record ProbeResult(boolean connected, Map<String, String> serverProperties, String message) {
        public ProbeResult {
            serverProperties = serverProperties == null ? Map.of() : Map.copyOf(serverProperties);
            Objects.requireNonNull(message, "message");
        }
    }

    private record CachedConnection(String fingerprint, Connection connection) {
        private boolean matches(String candidate) {
            return Objects.equals(fingerprint, candidate);
        }
    }
}
