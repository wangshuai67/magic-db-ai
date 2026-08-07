package com.magicsqlai.config.redis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.entity.DataSource;
import io.lettuce.core.RedisClient;
import io.lettuce.core.RedisURI;
import io.lettuce.core.api.StatefulRedisConnection;
import io.lettuce.core.api.sync.RedisCommands;
import io.lettuce.core.cluster.RedisClusterClient;
import io.lettuce.core.cluster.api.StatefulRedisClusterConnection;
import io.lettuce.core.cluster.api.sync.RedisAdvancedClusterCommands;
import io.lettuce.core.resource.ClientResources;
import io.lettuce.core.resource.DefaultClientResources;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Redis 连接管理器
 * 支持 standalone、sentinel、cluster 三种模式
 */
@Slf4j
@Component
public class RedisConnectionManager {

    private final ConcurrentHashMap<String, RedisClient> clients = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, StatefulRedisConnection<String, String>> connections = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, RedisClusterClient> clusterClients = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, StatefulRedisClusterConnection<String, String>> clusterConnections = new ConcurrentHashMap<>();
    private final ClientResources clientResources = DefaultClientResources.create();
    private final ObjectMapper objectMapper = new ObjectMapper();

    public RedisCommands<String, String> getCommands(DataSource config, int db) {
        String mode = getMode(config);
        if ("cluster".equals(mode)) {
            return getClusterCommands(config);
        }
        // 每个 (数据源, db) 用独立连接并在建连时 select 一次。不能在共享连接上按需 select：
        // select 改的是连接全局状态，会跨请求残留(先看 db3 再看 db0 时旧代码因 db==0 跳过 select，
        // 结果打在 db3 上)，并发不同库还会相互串库。独立连接从根本上消除这两个问题。
        StatefulRedisConnection<String, String> conn = getConnection(config, db);
        return conn.sync();
    }

    public RedisCommands<String, String> getCommands(Long dataSourceId) {
        String key = String.valueOf(dataSourceId);
        // Try standalone first
        StatefulRedisConnection<String, String> conn = connections.get(key);
        if (conn != null && conn.isOpen()) {
            return conn.sync();
        }
        // Try cluster
        StatefulRedisClusterConnection<String, String> clusterConn = clusterConnections.get(key);
        if (clusterConn != null && clusterConn.isOpen()) {
            return createClusterProxy(clusterConn.sync());
        }
        throw new IllegalStateException("Redis connection not found for dataSourceId: " + dataSourceId);
    }

    public void removeConnection(Long dataSourceId) {
        String key = String.valueOf(dataSourceId);

        // 连接按 "id:db" 建键，需清掉该数据源下所有 db 的连接
        String connPrefix = key + ":";
        connections.keySet().removeIf(k -> {
            if (!k.equals(key) && !k.startsWith(connPrefix)) {
                return false;
            }
            StatefulRedisConnection<String, String> c = connections.get(k);
            if (c != null) {
                try { c.close(); } catch (Exception e) {
                    log.warn("Error closing Redis connection for key: {}", k, e);
                }
            }
            return true;
        });
        RedisClient client = clients.remove(key);
        if (client != null) {
            try { client.shutdown(); } catch (Exception e) {
                log.warn("Error shutting down Redis client for dataSourceId: {}", dataSourceId, e);
            }
        }

        StatefulRedisClusterConnection<String, String> clusterConn = clusterConnections.remove(key);
        if (clusterConn != null) {
            try { clusterConn.close(); } catch (Exception e) {
                log.warn("Error closing Redis cluster connection for dataSourceId: {}", dataSourceId, e);
            }
        }
        RedisClusterClient clusterClient = clusterClients.remove(key);
        if (clusterClient != null) {
            try { clusterClient.shutdown(); } catch (Exception e) {
                log.warn("Error shutting down Redis cluster client for dataSourceId: {}", dataSourceId, e);
            }
        }

        log.info("Closed Redis connection for dataSourceId: {}", dataSourceId);
    }

    public boolean testConnection(DataSource config) {
        try {
            String mode = getMode(config);
            if ("cluster".equals(mode)) {
                RedisClusterClient testClient = createClusterClient(config);
                try (StatefulRedisClusterConnection<String, String> conn = testClient.connect()) {
                    conn.sync().ping();
                    return true;
                } finally {
                    testClient.shutdown();
                }
            } else {
                RedisClient testClient = createStandaloneOrSentinelClient(config);
                try (StatefulRedisConnection<String, String> conn = testClient.connect()) {
                    conn.sync().ping();
                    return true;
                } finally {
                    testClient.shutdown();
                }
            }
        } catch (Exception e) {
            log.warn("Redis test connection failed: {}", e.getMessage());
            return false;
        }
    }

    /* ========= Internal ========= */

    private StatefulRedisConnection<String, String> getConnection(DataSource config, int db) {
        String key = buildKey(config) + ":" + db;
        StatefulRedisConnection<String, String> conn = connections.get(key);
        if (conn != null && conn.isOpen()) {
            return conn;
        }
        synchronized (this) {
            conn = connections.get(key);
            if (conn != null && conn.isOpen()) {
                return conn;
            }
            if (conn != null) {
                try { conn.close(); } catch (Exception ignored) {}
                connections.remove(key);
            }
            RedisClient client = getOrCreateClient(config);
            conn = client.connect();
            if (db != 0) {
                conn.sync().select(db);
            }
            connections.put(key, conn);
            return conn;
        }
    }

    private RedisCommands<String, String> getClusterCommands(DataSource config) {
        String key = buildKey(config);
        StatefulRedisClusterConnection<String, String> conn = clusterConnections.get(key);
        if (conn != null && conn.isOpen()) {
            return createClusterProxy(conn.sync());
        }
        synchronized (this) {
            conn = clusterConnections.get(key);
            if (conn != null && conn.isOpen()) {
                return createClusterProxy(conn.sync());
            }
            if (conn != null) {
                try { conn.close(); } catch (Exception ignored) {}
                clusterConnections.remove(key);
            }
            RedisClusterClient client = getOrCreateClusterClient(config);
            conn = client.connect();
            clusterConnections.put(key, conn);
            return createClusterProxy(conn.sync());
        }
    }

    private RedisClient getOrCreateClient(DataSource config) {
        String key = buildKey(config);
        RedisClient client = clients.get(key);
        if (client != null) {
            return client;
        }
        client = createStandaloneOrSentinelClient(config);
        clients.put(key, client);
        return client;
    }

    private RedisClusterClient getOrCreateClusterClient(DataSource config) {
        String key = buildKey(config);
        RedisClusterClient client = clusterClients.get(key);
        if (client != null) {
            return client;
        }
        client = createClusterClient(config);
        clusterClients.put(key, client);
        return client;
    }

    private RedisClient createStandaloneOrSentinelClient(DataSource config) {
        String mode = getMode(config);
        String password = config.getPassword();
        Duration timeout = Duration.ofSeconds(5);

        if ("sentinel".equals(mode)) {
            return createSentinelClient(config, password, timeout);
        }
        return createStandaloneClient(config, password, timeout);
    }

    private RedisClient createStandaloneClient(DataSource config, String password, Duration timeout) {
        String host = config.getHost() != null ? config.getHost() : "localhost";
        int port = config.getPort() != null ? config.getPort() : 6379;

        RedisURI.Builder builder = RedisURI.builder()
                .withHost(host).withPort(port).withTimeout(timeout);
        if (password != null && !password.isBlank()) {
            builder.withPassword(password.toCharArray());
        }
        return RedisClient.create(clientResources, builder.build());
    }

    private RedisClient createSentinelClient(DataSource config, String password, Duration timeout) {
        String masterName = "mymaster";
        List<String> sentinelNodes = new ArrayList<>();
        try {
            if (config.getProperties() != null && !config.getProperties().isBlank()) {
                JsonNode props = objectMapper.readTree(config.getProperties());
                if (props.has("sentinelMaster")) {
                    masterName = props.get("sentinelMaster").asText("mymaster");
                }
                if (props.has("sentinelNodes")) {
                    String nodes = props.get("sentinelNodes").asText();
                    for (String n : nodes.split(",")) {
                        String trimmed = n.trim();
                        if (!trimmed.isEmpty()) sentinelNodes.add(trimmed);
                    }
                }
            }
        } catch (Exception e) {
            log.warn("Failed to parse sentinel config, using defaults", e);
        }

        if (sentinelNodes.isEmpty()) {
            String host = config.getHost() != null ? config.getHost() : "localhost";
            int port = config.getPort() != null ? config.getPort() : 26379;
            sentinelNodes.add(host + ":" + port);
        }

        RedisURI.Builder builder = RedisURI.builder()
                .withSentinelMasterId(masterName)
                .withTimeout(timeout);
        if (password != null && !password.isBlank()) {
            builder.withPassword(password.toCharArray());
        }
        for (String node : sentinelNodes) {
            String[] parts = node.split(":");
            String h = parts[0];
            int p = parts.length > 1 ? Integer.parseInt(parts[1]) : 26379;
            builder.withSentinel(h, p);
        }
        return RedisClient.create(clientResources, builder.build());
    }

    private RedisClusterClient createClusterClient(DataSource config) {
        String host = config.getHost() != null ? config.getHost() : "localhost";
        int port = config.getPort() != null ? config.getPort() : 6379;
        String password = config.getPassword();
        Duration timeout = Duration.ofSeconds(5);
        List<String> clusterNodes = new ArrayList<>();

        try {
            if (config.getProperties() != null && !config.getProperties().isBlank()) {
                JsonNode props = objectMapper.readTree(config.getProperties());
                if (props.has("clusterNodes")) {
                    String nodes = props.get("clusterNodes").asText();
                    for (String n : nodes.split(",")) {
                        String trimmed = n.trim();
                        if (!trimmed.isEmpty()) clusterNodes.add(trimmed);
                    }
                }
            }
        } catch (Exception e) {
            log.warn("Failed to parse cluster config, using defaults", e);
        }

        if (clusterNodes.isEmpty()) {
            clusterNodes.add(host + ":" + port);
        }

        List<RedisURI> uris = new ArrayList<>();
        for (String node : clusterNodes) {
            String[] parts = node.split(":");
            String h = parts[0];
            int p = parts.length > 1 ? Integer.parseInt(parts[1]) : 6379;
            RedisURI.Builder builder = RedisURI.builder().withHost(h).withPort(p).withTimeout(timeout);
            if (password != null && !password.isBlank()) {
                builder.withPassword(password.toCharArray());
            }
            uris.add(builder.build());
        }
        return RedisClusterClient.create(clientResources, uris);
    }

    @SuppressWarnings("unchecked")
    private RedisCommands<String, String> createClusterProxy(RedisAdvancedClusterCommands<String, String> delegate) {
        return (RedisCommands<String, String>) Proxy.newProxyInstance(
                RedisCommands.class.getClassLoader(),
                new Class<?>[]{RedisCommands.class},
                new ClusterInvocationHandler(delegate)
        );
    }

    private String getMode(DataSource config) {
        try {
            if (config.getProperties() != null && !config.getProperties().isBlank()) {
                JsonNode props = objectMapper.readTree(config.getProperties());
                if (props.has("mode")) {
                    return props.get("mode").asText("standalone").toLowerCase();
                }
            }
        } catch (Exception ignored) {}
        return "standalone";
    }

    private String buildKey(DataSource config) {
        return String.valueOf(config.getId());
    }

    /**
     * 动态代理处理器：将 RedisCommands 接口调用委托给 RedisAdvancedClusterCommands。
     * 这样 RedisServiceImpl 无需感知 cluster 模式即可使用集群连接。
     */
    private static class ClusterInvocationHandler implements InvocationHandler {
        private final RedisAdvancedClusterCommands<String, String> delegate;

        ClusterInvocationHandler(RedisAdvancedClusterCommands<String, String> delegate) {
            this.delegate = delegate;
        }

        @Override
        public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
            try {
                Method delegateMethod = delegate.getClass().getMethod(method.getName(), method.getParameterTypes());
                return delegateMethod.invoke(delegate, args);
            } catch (NoSuchMethodException e) {
                throw new UnsupportedOperationException(
                        "Redis Cluster 不支持该命令: " + method.getName() +
                        "。Cluster 模式不支持 select、keys 等部分命令，请使用 scan 替代 keys。", e);
            } catch (InvocationTargetException e) {
                throw e.getCause() != null ? e.getCause() : e;
            }
        }
    }
}
