package com.magicsqlai.config.mongo;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.mongodb.ConnectionString;
import com.mongodb.MongoClientSettings;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

/**
 * MongoDB 连接管理器
 * 独立于 JDBC 连接池，管理 MongoClient 实例生命周期
 */
@Slf4j
@Component
public class MongoConnectionManager {

    private final ConcurrentHashMap<String, MongoClient> clients = new ConcurrentHashMap<>();
    private final ObjectMapper objectMapper = new ObjectMapper();

    public MongoClient getClient(DataSource config) {
        String key = buildKey(config);
        MongoClient client = clients.get(key);
        if (client != null) {
            return client;
        }
        synchronized (this) {
            client = clients.get(key);
            if (client != null) {
                return client;
            }
            client = createClient(config);
            clients.put(key, client);
            return client;
        }
    }

    public MongoClient getClient(Long dataSourceId) {
        String key = String.valueOf(dataSourceId);
        MongoClient client = clients.get(key);
        if (client == null) {
            throw new IllegalStateException("MongoDB connection not found for dataSourceId: " + dataSourceId);
        }
        return client;
    }

    public void removeClient(Long dataSourceId) {
        String key = String.valueOf(dataSourceId);
        MongoClient client = clients.remove(key);
        if (client != null) {
            try {
                client.close();
                log.info("Closed MongoClient for dataSourceId: {}", dataSourceId);
            } catch (Exception e) {
                log.warn("Error closing MongoClient for dataSourceId: {}", dataSourceId, e);
            }
        }
    }

    public boolean testConnection(DataSource config) {
        try (MongoClient testClient = createClient(config)) {
            testClient.listDatabaseNames().first();
            return true;
        } catch (Exception e) {
            log.warn("MongoDB test connection failed: {}", e.getMessage());
            return false;
        }
    }

    private MongoClient createClient(DataSource config) {
        String host = config.getHost() != null ? config.getHost() : "localhost";
        int port = config.getPort() != null ? config.getPort() : 27017;
        String database = config.getDatabaseName() != null ? config.getDatabaseName() : "";
        String username = config.getUsername();
        String password = config.getPassword();

        String authDatabase = resolveAuthDatabase(config);

        StringBuilder uri = new StringBuilder("mongodb://");
        if (username != null && !username.isBlank() && password != null && !password.isBlank()) {
            uri.append(username).append(":").append(password).append("@");
        }
        uri.append(host).append(":").append(port);
        if (database != null && !database.isBlank()) {
            uri.append("/").append(database);
        } else {
            uri.append("/");
        }
        uri.append("?authSource=").append(authDatabase);

        MongoClientSettings settings = MongoClientSettings.builder()
                .applyConnectionString(new ConnectionString(uri.toString()))
                .applyToConnectionPoolSettings(builder ->
                    builder.maxSize(10)
                           .minSize(1)
                           .maxConnectionLifeTime(30, TimeUnit.MINUTES)
                )
                .applyToSocketSettings(builder ->
                    builder.connectTimeout(5000, TimeUnit.MILLISECONDS)
                           .readTimeout(30000, TimeUnit.MILLISECONDS)
                )
                .build();

        return MongoClients.create(settings);
    }

    String resolveAuthDatabase(DataSource config) {
        try {
            if (config.getProperties() != null && !config.getProperties().isBlank()) {
                JsonNode props = objectMapper.readTree(config.getProperties());
                if (props.has("authDatabase")) {
                    return props.get("authDatabase").asText("admin");
                }
                if (props.has("authenticationDatabase")) {
                    return props.get("authenticationDatabase").asText("admin");
                }
            }
        } catch (Exception ignored) {
            // Preserve the historical fail-safe default for malformed optional properties.
        }
        return "admin";
    }

    private String buildKey(DataSource config) {
        return String.valueOf(config.getId());
    }
}
