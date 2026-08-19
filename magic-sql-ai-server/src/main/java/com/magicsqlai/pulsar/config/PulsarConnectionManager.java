package com.magicsqlai.pulsar.config;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import jakarta.annotation.PreDestroy;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.URISyntaxException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Provides bounded, non-redirecting HTTP requests for the Pulsar Admin API.
 * Credentials remain solely on the resolved datasource and are never logged.
 */
@Component
public class PulsarConnectionManager {

    static final int DEFAULT_PORT = 8080;
    static final int DEFAULT_TIMEOUT_MS = 10_000;
    static final int MIN_TIMEOUT_MS = 1_000;
    static final int MAX_TIMEOUT_MS = 120_000;
    static final int DEFAULT_RESPONSE_LIMIT = 10 * 1024 * 1024;
    static final int MAX_RESPONSE_LIMIT = 10 * 1024 * 1024;

    private final ObjectMapper objectMapper;
    private final Map<Long, HttpClient> savedClients = new ConcurrentHashMap<>();

    public PulsarConnectionManager(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public HttpClient client(DataSource config) {
        if (config == null || config.getId() == null) {
            return newClient();
        }
        return savedClients.computeIfAbsent(config.getId(), ignored -> newClient());
    }

    public HttpRequest request(DataSource config, String method, String path, String body) {
        Settings settings = settings(config);
        URI uri = resolve(settings.adminUrl(), safePath(path));
        HttpRequest.Builder builder = HttpRequest.newBuilder(uri)
                .timeout(settings.timeout())
                .header("Accept", "application/json");
        authorization(config, settings.authMode()).ifPresent(value -> builder.header("Authorization", value));
        if (body == null) {
            builder.method(method, HttpRequest.BodyPublishers.noBody());
        } else {
            builder.header("Content-Type", "application/json")
                    .method(method, HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8));
        }
        return builder.build();
    }

    public Settings settings(DataSource config) {
        if (config == null) {
            throw new BusinessException("Pulsar connection config is required");
        }
        JsonNode properties = properties(config);
        URI adminUrl = adminUrl(config, properties);
        AuthMode authMode = authMode(properties);
        validateCredentials(config, authMode);
        return new Settings(adminUrl, authMode,
                Duration.ofMillis(integer(properties, "requestTimeoutMs", DEFAULT_TIMEOUT_MS,
                        MIN_TIMEOUT_MS, MAX_TIMEOUT_MS)),
                integer(properties, "responseLimit", DEFAULT_RESPONSE_LIMIT, 1, MAX_RESPONSE_LIMIT));
    }

    public void removeConnection(Long dataSourceId) {
        if (dataSourceId != null) {
            savedClients.remove(dataSourceId);
        }
    }

    @PreDestroy
    public void close() {
        savedClients.clear();
    }

    int cachedConnectionCount() {
        return savedClients.size();
    }

    static String safePath(String rawPath) {
        if (rawPath == null || rawPath.isBlank()) {
            throw new BusinessException("Pulsar request path is required");
        }
        String trimmed = rawPath.trim();
        if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.contains("://")) {
            throw new BusinessException("Pulsar request path must be relative to the admin URL");
        }
        String query = "";
        int queryIndex = trimmed.indexOf('?');
        if (queryIndex >= 0) {
            query = trimmed.substring(queryIndex);
            trimmed = trimmed.substring(0, queryIndex);
        }
        for (String segment : trimmed.split("/")) {
            if ("..".equals(segment) || ".".equals(segment)) {
                throw new BusinessException("Pulsar request path must not contain traversal segments");
            }
        }
        return trimmed + query;
    }

    private HttpClient newClient() {
        return HttpClient.newBuilder()
                .followRedirects(HttpClient.Redirect.NEVER)
                .connectTimeout(Duration.ofMillis(DEFAULT_TIMEOUT_MS))
                .build();
    }

    private JsonNode properties(DataSource config) {
        String raw = config.getProperties();
        if (raw == null || raw.isBlank()) {
            return objectMapper.createObjectNode();
        }
        try {
            JsonNode value = objectMapper.readTree(raw);
            if (!value.isObject()) {
                throw new BusinessException("Pulsar properties must be a JSON object");
            }
            return value;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("Pulsar properties must be valid JSON", e);
        }
    }

    private URI adminUrl(DataSource config, JsonNode properties) {
        String configured = text(properties, "adminUrl", config.getUrl());
        if (configured == null || configured.isBlank()) {
            String host = config.getHost() == null ? "" : config.getHost().trim();
            if (host.isBlank()) {
                throw new BusinessException("Pulsar adminUrl or host is required");
            }
            int port = config.getPort() == null || config.getPort() <= 0 ? DEFAULT_PORT : config.getPort();
            configured = "http://" + host + ":" + port;
        }
        try {
            URI uri = new URI(configured.trim());
            if (!uri.isAbsolute() || uri.getHost() == null
                    || !("http".equalsIgnoreCase(uri.getScheme()) || "https".equalsIgnoreCase(uri.getScheme()))
                    || uri.getRawQuery() != null || uri.getRawFragment() != null) {
                throw new BusinessException("Pulsar adminUrl must be an absolute HTTP(S) URL without query or fragment");
            }
            String normalizedPath = uri.getRawPath() == null ? "" : uri.getRawPath().replaceAll("/+$", "");
            return new URI(uri.getScheme(), uri.getRawUserInfo(), uri.getHost(), uri.getPort(),
                    normalizedPath, null, null);
        } catch (BusinessException e) {
            throw e;
        } catch (URISyntaxException e) {
            throw new BusinessException("Pulsar adminUrl is invalid", e);
        }
    }

    private AuthMode authMode(JsonNode properties) {
        String raw = text(properties, "authMode", "");
        if (raw == null || raw.isBlank()) {
            return AuthMode.NONE;
        }
        try {
            return AuthMode.valueOf(raw.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException e) {
            throw new BusinessException("Pulsar authMode must be NONE, BASIC, or BEARER");
        }
    }

    private void validateCredentials(DataSource config, AuthMode authMode) {
        String username = config.getUsername() == null ? "" : config.getUsername();
        String password = config.getPassword() == null ? "" : config.getPassword();
        if (authMode == AuthMode.BEARER && password.isBlank()) {
            throw new BusinessException("Pulsar Bearer authentication requires datasource password token");
        }
        if (authMode == AuthMode.BASIC && (username.isBlank() || password.isBlank())) {
            throw new BusinessException("Pulsar Basic authentication requires datasource username and password");
        }
    }

    private java.util.Optional<String> authorization(DataSource config, AuthMode authMode) {
        return switch (authMode) {
            case NONE -> java.util.Optional.empty();
            case BEARER -> java.util.Optional.of("Bearer " + config.getPassword());
            case BASIC -> java.util.Optional.of("Basic " + Base64.getEncoder().encodeToString(
                    (config.getUsername() + ":" + config.getPassword()).getBytes(StandardCharsets.UTF_8)));
        };
    }

    private int integer(JsonNode properties, String key, int fallback, int min, int max) {
        JsonNode node = properties.path(key);
        if (node.isMissingNode() || node.isNull()) {
            return fallback;
        }
        if (!node.canConvertToInt() || node.intValue() < min || node.intValue() > max) {
            throw new BusinessException("Pulsar property " + key + " must be between " + min + " and " + max);
        }
        return node.intValue();
    }

    private String text(JsonNode properties, String key, String fallback) {
        JsonNode node = properties.path(key);
        return node.isMissingNode() || node.isNull() ? fallback : node.asText(fallback);
    }

    private URI resolve(URI adminUrl, String path) {
        try {
            return new URI(adminUrl.getScheme(), adminUrl.getRawUserInfo(), adminUrl.getHost(), adminUrl.getPort(),
                    adminUrl.getRawPath() + path.substring(0, path.indexOf('?') >= 0 ? path.indexOf('?') : path.length()),
                    path.contains("?") ? path.substring(path.indexOf('?') + 1) : null, null);
        } catch (URISyntaxException e) {
            throw new BusinessException("Pulsar request URL is invalid", e);
        }
    }

    enum AuthMode { NONE, BASIC, BEARER }

    public record Settings(URI adminUrl, AuthMode authMode, Duration timeout, int responseLimit) { }
}
