package com.magicsqlai.vector.config;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import jakarta.annotation.PreDestroy;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.URISyntaxException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** 向量数据库共用的 JDK HTTP 客户端、超时、地址与鉴权封装。 */
@Component
public class VectorConnectionManager {

    static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(5);
    static final int DEFAULT_QUERY_TIMEOUT_MS = 10_000;
    static final int MIN_TIMEOUT_MS = 1_000;
    static final int MAX_TIMEOUT_MS = 120_000;

    private final ObjectMapper objectMapper;
    private final Map<Long, HttpClient> savedClients = new ConcurrentHashMap<>();

    public VectorConnectionManager(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public HttpClient client(DataSource config) {
        if (config == null || config.getId() == null) {
            return newClient();
        }
        return savedClients.computeIfAbsent(config.getId(), ignored -> newClient());
    }

    public HttpRequest request(DataSource config, DbTypeEnum dbType, String method, String path, String body) {
        Settings settings = settings(config, dbType);
        URI uri = resolve(settings.baseUri(), safePath(path, dbType));
        HttpRequest.Builder builder = HttpRequest.newBuilder(uri)
                .timeout(settings.timeout())
                .header("Accept", "application/json");
        applyAuthentication(builder, config, dbType);
        if (body == null) {
            builder.method(method, HttpRequest.BodyPublishers.noBody());
        } else {
            builder.header("Content-Type", "application/json")
                    .method(method, HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8));
        }
        return builder.build();
    }

    public Settings settings(DataSource config, DbTypeEnum dbType) {
        if (config == null) {
            throw new BusinessException(label(dbType) + " 连接配置不能为空");
        }
        requireVectorType(dbType);
        JsonNode properties = properties(config, dbType);
        URI baseUri = baseUri(config, dbType, properties);
        return new Settings(baseUri,
                Duration.ofMillis(integer(properties, "requestTimeoutMs", DEFAULT_QUERY_TIMEOUT_MS,
                        MIN_TIMEOUT_MS, MAX_TIMEOUT_MS, dbType)));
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

    private HttpClient newClient() {
        return HttpClient.newBuilder()
                .followRedirects(HttpClient.Redirect.NEVER)
                .connectTimeout(CONNECT_TIMEOUT)
                .build();
    }

    static void applyAuthentication(HttpRequest.Builder builder, DataSource config, DbTypeEnum dbType) {
        String username = config.getUsername() == null ? "" : config.getUsername().trim();
        String password = config.getPassword() == null ? "" : config.getPassword();
        switch (dbType) {
            case QDRANT -> {
                if (!password.isBlank()) builder.header("api-key", password);
            }
            case MILVUS -> {
                if (!username.isBlank()) builder.header("Authorization", "Bearer " + username + ":" + password);
            }
            case WEAVIATE -> {
                if (!password.isBlank()) builder.header("Authorization", "Bearer " + password);
            }
            case CHROMA -> {
                if (!password.isBlank()) builder.header("X-Chroma-Token", password);
            }
            default -> throw new IllegalArgumentException("不是向量数据库类型: " + dbType);
        }
    }

    static String safePath(String rawPath, DbTypeEnum dbType) {
        if (rawPath == null || rawPath.isBlank()) {
            throw new BusinessException(label(dbType) + " 请求路径不能为空");
        }
        String trimmed = rawPath.trim();
        if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.contains("://")) {
            throw new BusinessException(label(dbType) + " 请求路径必须是相对 base URL 的绝对路径（以 / 开头）");
        }
        return trimmed;
    }

    private JsonNode properties(DataSource config, DbTypeEnum dbType) {
        String raw = config.getProperties();
        if (raw == null || raw.isBlank()) {
            return objectMapper.createObjectNode();
        }
        try {
            JsonNode value = objectMapper.readTree(raw);
            if (!value.isObject()) {
                throw new BusinessException(label(dbType) + " properties 必须是 JSON 对象");
            }
            return value;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException(label(dbType) + " properties 必须是合法 JSON", e);
        }
    }

    private URI baseUri(DataSource config, DbTypeEnum dbType, JsonNode properties) {
        String host = config.getHost() == null ? "" : config.getHost().trim();
        if (host.isBlank()) {
            throw new BusinessException(label(dbType) + " host 不能为空");
        }
        int port = config.getPort() == null || config.getPort() <= 0 ? defaultPort(dbType) : config.getPort();
        boolean ssl = properties.path("ssl").asBoolean(false);
        try {
            return new URI((ssl ? "https" : "http") + "://" + host + ":" + port);
        } catch (URISyntaxException e) {
            throw new BusinessException(label(dbType) + " 连接地址无效: " + host, e);
        }
    }

    private int integer(JsonNode properties, String key, int fallback, int min, int max, DbTypeEnum dbType) {
        JsonNode node = properties.path(key);
        if (node.isMissingNode() || node.isNull()) {
            return fallback;
        }
        if (!node.canConvertToInt() || node.intValue() < min || node.intValue() > max) {
            throw new BusinessException(label(dbType) + " property " + key + " 必须在 " + min + " 到 " + max + " 之间");
        }
        return node.intValue();
    }

    private URI resolve(URI baseUri, String path) {
        try {
            return baseUri.resolve(path);
        } catch (IllegalArgumentException e) {
            throw new BusinessException("向量数据库请求 URL 无效: " + path, e);
        }
    }

    private static int defaultPort(DbTypeEnum dbType) {
        return switch (dbType) {
            case QDRANT -> 6333;
            case MILVUS -> 19530;
            case WEAVIATE -> 8080;
            case CHROMA -> 8000;
            default -> throw new IllegalArgumentException("不是向量数据库类型: " + dbType);
        };
    }

    private static void requireVectorType(DbTypeEnum dbType) {
        defaultPort(dbType);
    }

    private static String label(DbTypeEnum dbType) {
        return dbType == null ? "向量数据库" : dbType.getDisplayName();
    }

    public record Settings(URI baseUri, Duration timeout) { }
}
