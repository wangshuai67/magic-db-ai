package com.magicsqlai.vector.config;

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
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Qdrant REST API 的 HTTP 客户端封装（裸 REST，不引官方 SDK）。
 * 连接参数复用通用数据源模型：host / port(默认 6333) / apiKey（存 password 字段）/
 * properties JSON 的 ssl 决定 http/https。apiKey 只出现在请求头，绝不落日志。
 */
@Component
public class QdrantConnectionManager {

    static final int DEFAULT_PORT = 6333;
    /** 连接超时 5s，连不上快速失败 */
    static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(5);
    /** 查询超时口径与 Pulsar（同为 native HTTP 产品）一致：默认 10s，properties.requestTimeoutMs 可覆盖 */
    static final int DEFAULT_QUERY_TIMEOUT_MS = 10_000;
    static final int MIN_TIMEOUT_MS = 1_000;
    static final int MAX_TIMEOUT_MS = 120_000;

    private final ObjectMapper objectMapper;
    private final Map<Long, HttpClient> savedClients = new ConcurrentHashMap<>();

    public QdrantConnectionManager(ObjectMapper objectMapper) {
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
        URI uri = resolve(settings.baseUri(), safePath(path));
        HttpRequest.Builder builder = HttpRequest.newBuilder(uri)
                .timeout(settings.timeout())
                .header("Accept", "application/json");
        apiKeyHeader(config).ifPresent(value -> builder.header("api-key", value));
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
            throw new BusinessException("Qdrant 连接配置不能为空");
        }
        JsonNode properties = properties(config);
        URI baseUri = baseUri(config, properties);
        return new Settings(baseUri,
                Duration.ofMillis(integer(properties, "requestTimeoutMs", DEFAULT_QUERY_TIMEOUT_MS,
                        MIN_TIMEOUT_MS, MAX_TIMEOUT_MS)));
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

    /**
     * Qdrant 鉴权即 api-key 头；password 为空表示无鉴权（本地默认部署）。
     */
    static Optional<String> apiKeyHeader(DataSource config) {
        String apiKey = config.getPassword();
        if (apiKey == null || apiKey.isBlank()) {
            return Optional.empty();
        }
        return Optional.of(apiKey);
    }

    static String safePath(String rawPath) {
        if (rawPath == null || rawPath.isBlank()) {
            throw new BusinessException("Qdrant 请求路径不能为空");
        }
        String trimmed = rawPath.trim();
        if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.contains("://")) {
            throw new BusinessException("Qdrant 请求路径必须是相对 base URL 的绝对路径（以 / 开头）");
        }
        return trimmed;
    }

    private JsonNode properties(DataSource config) {
        String raw = config.getProperties();
        if (raw == null || raw.isBlank()) {
            return objectMapper.createObjectNode();
        }
        try {
            JsonNode value = objectMapper.readTree(raw);
            if (!value.isObject()) {
                throw new BusinessException("Qdrant properties 必须是 JSON 对象");
            }
            return value;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            throw new BusinessException("Qdrant properties 必须是合法 JSON", e);
        }
    }

    private URI baseUri(DataSource config, JsonNode properties) {
        String host = config.getHost() == null ? "" : config.getHost().trim();
        if (host.isBlank()) {
            throw new BusinessException("Qdrant host 不能为空");
        }
        int port = config.getPort() == null || config.getPort() <= 0 ? DEFAULT_PORT : config.getPort();
        boolean ssl = properties.path("ssl").asBoolean(false);
        try {
            return new URI((ssl ? "https" : "http") + "://" + host + ":" + port);
        } catch (URISyntaxException e) {
            throw new BusinessException("Qdrant 连接地址无效: " + host, e);
        }
    }

    private int integer(JsonNode properties, String key, int fallback, int min, int max) {
        JsonNode node = properties.path(key);
        if (node.isMissingNode() || node.isNull()) {
            return fallback;
        }
        if (!node.canConvertToInt() || node.intValue() < min || node.intValue() > max) {
            throw new BusinessException("Qdrant property " + key + " 必须在 " + min + " 到 " + max + " 之间");
        }
        return node.intValue();
    }

    private URI resolve(URI baseUri, String path) {
        String rawPath = path;
        String query = null;
        int queryIndex = rawPath.indexOf('?');
        if (queryIndex >= 0) {
            query = rawPath.substring(queryIndex + 1);
            rawPath = rawPath.substring(0, queryIndex);
        }
        try {
            return new URI(baseUri.getScheme(), null, baseUri.getHost(), baseUri.getPort(),
                    rawPath, query, null);
        } catch (URISyntaxException e) {
            throw new BusinessException("Qdrant 请求 URL 无效: " + path, e);
        }
    }

    public record Settings(URI baseUri, Duration timeout) { }
}
